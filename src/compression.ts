/**
 * 基于 `@jyostudio/io` 的 GZip 压缩与解压工具。
 *
 * 浏览器的字典初始化需要把已经解压的字典字节重新封装为 gzip 数据；
 * 这里统一使用 JyoStudio IO 包内的 `GZipStream` 与 `MemoryStream`，不再依赖 fflate。
 */
import CompressionMode from "@jyostudio/io/dist/compression-mode.js";
import GZipStream from "@jyostudio/io/dist/gzip-stream.js";
import MemoryStream from "@jyostudio/io/dist/memory-stream.js";
import overload from "@jyostudio/overload";

/** 压缩级别类型：与 `@jyostudio/io` 的 GZipStream 选项保持一致。 */
export type GZipLevel = "none" | "fastest" | "optimal" | "smallestSize";

export interface GZipOptions {
  /** 压缩级别，默认使用 JyoStudio IO 的 `optimal`。 */
  level?: GZipLevel;
}

/**
 * 使用 JyoStudio IO 的 `GZipStream` 将原始字节压缩为 GZip 数据。
 *
 * @param data 待压缩的原始字节。
 * @param options 压缩选项；`level` 为 GZip 压缩级别。
 * @returns 标准 GZip 格式的压缩字节。
 * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
 */
function compressBytes(data: Uint8Array, options: GZipOptions = {}): Uint8Array {
  const target = new MemoryStream();
  const gzip = new GZipStream(target, CompressionMode.compress, true, {
    ...(options.level ? { level: options.level } : {}),
  });
  try {
    gzip.write(data, 0, data.length);
  } finally {
    gzip.close();
  }
  return Uint8Array.from(target.toArray());
}

/**
 * 使用 JyoStudio IO 的 `GZipStream` 将 GZip 数据解压为原始字节。
 *
 * @param data GZip 格式的压缩字节。
 * @returns 解压后的原始字节。
 * @throws 当底层 `GZipStream` 在解压过程中抛出错误时向上传播。
 */
function decompressBytes(data: Uint8Array): Uint8Array {
  const source = new MemoryStream(data);
  const gzip = new GZipStream(source, CompressionMode.decompress, true);
  const chunks: Uint8Array[] = [];
  const buffer = new Uint8Array(64 * 1024);
  let total = 0;
  try {
    for (;;) {
      const read = gzip.read(buffer, 0, buffer.length);
      if (read <= 0) break;
      chunks.push(buffer.slice(0, read));
      total += read;
    }
  } finally {
    gzip.close();
  }
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

/** GZip 压缩函数的重载定义。 */
export interface CompressGZip {
  /**
   * 压缩 UTF-8 文本。
   *
   * @param data 要压缩的文本，会先按 UTF-8 编码为字节。
   * @returns 标准 GZip 格式的压缩字节。
   * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
   */
  (data: string): Uint8Array;
  /**
   * 使用显式选项压缩 UTF-8 文本。
   *
   * @param data 要压缩的文本。
   * @param options 压缩选项；`level` 为 GZip 压缩级别。
   * @returns 标准 GZip 格式的压缩字节。
   * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
   */
  (data: string, options: GZipOptions | undefined): Uint8Array;
  /**
   * 压缩原始字节。
   *
   * @param data 待压缩的原始字节。
   * @returns 标准 GZip 格式的压缩字节。
   * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
   */
  (data: Uint8Array): Uint8Array;
  /**
   * 使用显式选项压缩原始字节。
   *
   * @param data 待压缩的原始字节。
   * @param options 压缩选项；`level` 为 GZip 压缩级别。
   * @returns 标准 GZip 格式的压缩字节。
   * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
   */
  (data: Uint8Array, options: GZipOptions | undefined): Uint8Array;
}

/**
 * 使用 JyoStudio IO 的 `GZipStream` 压缩文本或字节。
 * 文本重载按 UTF-8 编码，字节重载原样压缩。
 *
 * @param data 要压缩的 UTF-8 文本或原始字节。
 * @param options 可选的压缩选项；`level` 指定 GZip 压缩级别。
 * @returns 标准 GZip 格式的压缩字节。
 * @throws 当底层 `GZipStream` 在压缩过程中抛出错误时向上传播。
 */
export const compressGZip: CompressGZip = overload()
  .add([String], (data) => compressBytes(new TextEncoder().encode(String(data))))
  .add([String, undefined], (data) => compressBytes(new TextEncoder().encode(String(data))))
  .add([String, Object], (data, options) =>
    compressBytes(new TextEncoder().encode(String(data)), (options ?? {}) as GZipOptions),
  )
  .add([Uint8Array], (data) => compressBytes(data as Uint8Array))
  .add([Uint8Array, undefined], (data) => compressBytes(data as Uint8Array))
  .add([Uint8Array, Object], (data, options) =>
    compressBytes(data as Uint8Array, (options ?? {}) as GZipOptions),
  )
  .compile() as CompressGZip;

/** GZip 解压函数的重载定义。 */
export interface DecompressGZip {
  /**
   * 解压为原始字节。
   *
   * @param data GZip 格式的压缩字节。
   * @returns 解压后的原始字节。
   * @throws 当底层 `GZipStream` 在解压过程中抛出错误时向上传播。
   */
  (data: Uint8Array): Uint8Array;
  /**
   * 解压并按 UTF-8 解码为文本。
   *
   * @param data GZip 格式的压缩字节。
   * @param encoding 目标文本编码，目前支持 `"utf8"`。
   * @returns 解码后的文本。
   * @throws {TypeError} 当 `encoding` 不是受支持的 `"utf8"` 时抛出。
   * @throws 当底层 `GZipStream` 在解压过程中抛出错误时向上传播。
   */
  (data: Uint8Array, encoding: "utf8"): string;
}

/**
 * 使用 JyoStudio IO 的 `GZipStream` 解压字节；可选的 `"utf8"` 重载会同时解码为文本。
 *
 * @param data GZip 格式的压缩字节。
 * @param encoding 可选的文本编码；传入 `"utf8"` 时返回解码后的文本，省略时返回原始字节。
 * @returns 解压后的原始字节，或在 `"utf8"` 重载下解码得到的文本。
 * @throws {TypeError} 当 `encoding` 不是受支持的 `"utf8"` 时抛出。
 * @throws 当底层 `GZipStream` 在解压过程中抛出错误时向上传播。
 */
export const decompressGZip: DecompressGZip = overload()
  .add([Uint8Array], (data) => decompressBytes(data as Uint8Array))
  .add([Uint8Array, String], (data, encoding) => {
    if (String(encoding) !== "utf8") {
      throw new TypeError(`不支持的解压文本编码：${String(encoding)}`);
    }
    return new TextDecoder().decode(decompressBytes(data as Uint8Array));
  })
  .compile() as DecompressGZip;
