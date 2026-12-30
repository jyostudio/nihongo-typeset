import {
  createCanvas,
  GlobalFonts,
  loadImage,
  type Canvas,
} from "@napi-rs/canvas";
import { PNG } from "pngjs";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./language/tokenizer";
import { paintScene2D, cssFontString } from "./render/paint2d";
import { sceneToSvgString, type SvgRenderOptions } from "./render/svg";
import type {
  AssetMap,
  MeasureText,
  Scene,
} from "./types";
import overload from "@jyostudio/overload";

/**
 * 列出系统已安装的字体族名称，并按名称排序；Node 渲染直接使用这些系统字体。
 *
 * @returns 字体族名称数组。
 */
export function listNodeFonts(): string[] {
  return GlobalFonts.families.map((entry) => entry.family).sort();
}

/**
 * 使用 @napi-rs/canvas 创建同步的文本测量函数。
 *
 * @returns 接收文本与字体规格、返回测量宽度的测量函数。
 */
export function createNodeMeasure(): MeasureText {
  const context = createCanvas(8, 8).getContext("2d");
  return (text, font) => {
    context.font = cssFontString(font);
    const withSpacing = context as unknown as { letterSpacing?: string };
    if ("letterSpacing" in context) {
      try {
        withSpacing.letterSpacing = "0px";
      } catch {
        // 忽略；无论如何，测量都不计入字间距
      }
    }
    return context.measureText(text).width;
  };
}

/**
 * 判断资源地址是否为远程 URL 或内联 `data:` URL。
 *
 * @param src 资源地址。
 * @returns 是 `http:`、`https:` 或 `data:` 地址时返回 `true`。
 */
function isRemoteSource(src: string): boolean {
  return /^(?:https?:|data:)/i.test(src);
}

/**
 * 将资源地址解析为 Node 端可读取的本地文件路径。
 * 远程地址与 `data:` 地址原样返回，`file://` 地址会转换为文件路径。
 *
 * @param src 资源地址，可以是远程 URL、`file:` URL、绝对路径或相对路径。
 * @param baseDir 可选的基础目录，用于优先解析相对路径。
 * @returns 存在的本地文件路径或远程地址；找不到文件时返回 `null`。
 */
export function resolveNodeAssetPath(src: string, baseDir?: string): string | null {
  if (isRemoteSource(src)) return src;
  if (src.startsWith("file://")) {
    try {
      const file = fileURLToPath(src);
      return existsSync(file) ? file : null;
    } catch {
      return null;
    }
  }
  const candidates: string[] = [];
  // 开头的斜杠表示 Web 根路径 URL。在 Windows 上，path.isAbsolute 会把它
  // 当作驱动器根目录下的文件，因此需要与普通绝对路径区分。
  const windowsAbsolute = /^[A-Za-z]:[\\/]/.test(src) || src.startsWith("\\\\");
  if (windowsAbsolute || (path.isAbsolute(src) && !src.startsWith("/"))) {
    candidates.push(src);
  } else {
    if (baseDir) candidates.push(path.resolve(baseDir, src));
    candidates.push(path.resolve(process.cwd(), src));
    if (src.startsWith("/")) {
      candidates.push(path.resolve(process.cwd(), src.slice(1)));
    }
  }
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export interface LoadNodeAssetsOptions {
  baseDir?: string;
  /** 当资源无法找到或解码时抛出错误。默认为 false。 */
  strict?: boolean;
}

import type { Image as CanvasImage } from "@napi-rs/canvas";

/**
 * 将远程地址或本地图片文件解码为画布图像对象。
 *
 * @param resolved 已解析的本地文件路径或远程地址。
 * @returns 解码后的画布图像。
 * @throws 当远程地址无效或读取、解码图片失败时 Promise 拒绝。
 */
async function decodeNodeImage(resolved: string): Promise<CanvasImage> {
  if (isRemoteSource(resolved)) return loadImage(resolved);
  const bytes = await readFile(resolved);
  return loadImage(bytes);
}

/**
 * 预加载图片到 AssetMap，供原生场景渲染使用。
 *
 * @param sources 待加载的图片地址集合。
 * @param options 资源加载选项，可指定基础目录与严格模式。
 * @returns 以原始资源地址为键的已加载资源映射。
 * @throws 当 `options.strict` 为 `true` 且任一图片资源找不到或解码失败时抛出错误。
 */
export async function loadNodeAssets(
  sources: Iterable<string>,
  options: LoadNodeAssetsOptions = {},
): Promise<AssetMap> {
  const map: AssetMap = {};
  for (const src of new Set(sources)) {
    const resolved = resolveNodeAssetPath(src, options.baseDir);
    if (!resolved) {
      if (options.strict) throw new Error(`未找到图片资源：${src}`);
      continue;
    }
    try {
      const image = await decodeNodeImage(resolved);
      map[src] = {
        src,
        width: Number(image.width),
        height: Number(image.height),
        image,
      };
    } catch (error) {
      if (options.strict) throw error;
    }
  }
  return map;
}

/**
 * 将已加载的图片资源附加到场景中的图片图元，不改变已有图片的图元。
 *
 * @param scene 待附加资源的场景。
 * @param assets 以资源地址为键的已加载资源映射。
 * @returns 附加图片资源后的新场景。
 */
function attachAssets(scene: Scene, assets: AssetMap): Scene {
  return {
    ...scene,
    primitives: scene.primitives.map((primitive) => {
      if (primitive.type !== "image" || !primitive.src || primitive.image) return primitive;
      const info = assets[primitive.src];
      return info?.image ? { ...primitive, image: info.image } : primitive;
    }),
  };
}

export interface NodeRasterOptions {
  scale?: number;
}

/**
 * 使用 Canvas2D 图元将场景光栅化到原生 Skia 画布。
 *
 * @param scene 待光栅化的场景。
 * @param options 光栅化选项，可指定缩放比例。
 * @returns 已绘制场景的原生画布。
 * @throws 当缩放比例不是大于 0 的有限数时抛出错误。
 */
export function rasterizeSceneCanvas(scene: Scene, options: NodeRasterOptions = {}): Canvas {
  const scale = options.scale ?? 2;
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`无效的渲染缩放比例：${scale}`);
  const width = Math.max(1, Math.round(scene.width * scale));
  const height = Math.max(1, Math.round(scene.height * scale));
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.clearRect(0, 0, scene.width, scene.height);
  paintScene2D(context as never, scene);
  return canvas;
}

/**
 * 将场景光栅化并读取为 RGBA 像素数据。
 *
 * @param scene 待光栅化的场景。
 * @param scale 光栅缩放比例。
 * @returns 包含像素数组及画布宽高的对象。
 * @throws 当缩放比例无效或读取像素失败时抛出错误。
 */
function scenePixels(scene: Scene, scale: number): {
  pixels: Uint8Array;
  width: number;
  height: number;
} {
  const canvas = rasterizeSceneCanvas(scene, { scale });
  const width = canvas.width;
  const height = canvas.height;
  const imageData = canvas.getContext("2d").getImageData(0, 0, width, height);
  return { pixels: new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength), width, height };
}

/**
 * 将 RGBA 像素缓冲区从自下而上翻转为自上而下的行序。
 *
 * @param pixels 原始 RGBA 像素数据。
 * @param width 图像宽度（像素）。
 * @param height 图像高度（像素）。
 * @returns 行序翻转后的新像素数组。
 */
function flipRows(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const rowBytes = width * 4;
  const output = new Uint8Array(pixels.length);
  for (let y = 0; y < height; y++) {
    output.set(pixels.subarray((height - 1 - y) * rowBytes, (height - y) * rowBytes), y * rowBytes);
  }
  return output;
}

/**
 * 将 RGBA 像素数据编码为 PNG 文件字节。
 *
 * @param pixels RGBA 像素数据。
 * @param width 图像宽度（像素）。
 * @param height 图像高度（像素）。
 * @returns PNG 格式的缓冲区。
 * @throws 当 PNG 编码失败时抛出错误。
 */
function pixelsToPng(pixels: Uint8Array, width: number, height: number): Buffer {
  const png = new PNG({ width, height, colorType: 6 });
  png.data = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  return PNG.sync.write(png, { colorType: 6 });
}

export type NodeBackend = "canvas2d" | "png" | "webgl" | "webgpu";

/**
 * 原生 Canvas2D → PNG（Skia）。
 *
 * @param scene 待渲染的场景。
 * @param scale 光栅缩放比例，默认为 `2`。
 * @returns PNG 格式的缓冲区。
 * @throws 当缩放比例无效或 PNG 编码失败时抛出错误。
 */
export function renderNodeCanvasPng(scene: Scene, scale = 2): Buffer {
  const canvas = rasterizeSceneCanvas(scene, { scale });
  return canvas.toBuffer("image/png");
}

const GL_VERTEX_SHADER = `
attribute vec2 aPos;
attribute vec2 aUv;
varying vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const GL_FRAGMENT_SHADER = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uTex;
void main() {
  gl_FragColor = texture2D(uTex, vUv);
}
`;

/**
 * 通过可选的 `gl`（stack-gl/ANGLE）包实现的原生 WebGL 合成器。
 * 共享光栅化器先把场景绘制到位图，再将其作为纹理上传，并在回读前
 * 通过真实的 WebGL 着色器通道进行合成。
 *
 * @param scene 待渲染的场景。
 * @param scale 光栅缩放比例，默认为 `2`。
 * @returns PNG 格式的缓冲区。
 * @throws 当缺少 `gl` 依赖、GL 上下文或着色器/程序创建失败，或渲染回读失败时抛出错误。
 */
export async function renderNodeWebGLPng(scene: Scene, scale = 2): Promise<Buffer> {
  const { pixels, width, height } = scenePixels(scene, scale);
  let createGL: unknown;
  try {
    const require = createRequire(import.meta.url);
    const module = require("gl");
    createGL = typeof module === "function" ? module : module?.default;
  } catch (error) {
    throw new Error(
      `Node WebGL 后端需要可选依赖 'gl' 包（请运行 npm install gl）。${String((error as Error)?.message ?? error)}`,
    );
  }
  if (typeof createGL !== "function") {
    throw new Error("Node WebGL 后端无法加载 'gl' 上下文工厂。");
  }
  const gl = (createGL as (w: number, h: number, options?: Record<string, unknown>) => WebGLRenderingContext | null)(
    width,
    height,
    { preserveDrawingBuffer: true, antialias: false, alpha: true, premultipliedAlpha: false, depth: false, stencil: false },
  );
  if (!gl) throw new Error("Node WebGL 后端创建 GL 上下文失败。");

  /**
   * 编译指定类型的 WebGL 着色器。
   *
   * @param type 着色器类型（`gl.VERTEX_SHADER` 或 `gl.FRAGMENT_SHADER`）。
   * @param source 着色器源代码。
   * @returns 编译成功的 WebGL 着色器。
   * @throws 当着色器无法创建或编译失败时抛出错误。
   */
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("无法创建 WebGL 着色器。");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? "未知着色器错误";
      gl.deleteShader(shader);
      throw new Error(`Node WebGL 着色器编译失败：${log}`);
    }
    return shader;
  };

  let program: WebGLProgram | null = null;
  let vertexBuffer: WebGLBuffer | null = null;
  let texture: WebGLTexture | null = null;
  try {
    const vertexShader = compile(gl.VERTEX_SHADER, GL_VERTEX_SHADER);
    const fragmentShader = compile(gl.FRAGMENT_SHADER, GL_FRAGMENT_SHADER);
    program = gl.createProgram();
    if (!program) throw new Error("无法创建 WebGL 程序。");
    gl.attachShader(program, vertexShader);
    gl.attachShader(program, fragmentShader);
    gl.bindAttribLocation(program, 0, "aPos");
    gl.bindAttribLocation(program, 1, "aUv");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(`Node WebGL 程序链接失败：${gl.getProgramInfoLog(program) ?? "未知错误"}`);
    }
    gl.useProgram(program);
    gl.deleteShader(vertexShader);
    gl.deleteShader(fragmentShader);

    // 两个三角形；uv (0,0) 对应所上传位图的左上角。
    const quad = new Float32Array([
      -1, -1, 0, 1,
       1, -1, 1, 1,
       1,  1, 1, 0,
      -1, -1, 0, 1,
       1,  1, 1, 0,
      -1,  1, 0, 0,
    ]);
    vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.uniform1i(gl.getUniformLocation(program, "uTex"), 0);

    gl.viewport(0, 0, width, height);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    const raw = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    // gl.readPixels 的行序是自下而上的；将其翻转回正向以便输出 PNG。
    return pixelsToPng(flipRows(raw, width, height), width, height);
  } finally {
    if (texture) gl.deleteTexture(texture);
    if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
    if (program) gl.deleteProgram(program);
    const destroy = gl.getExtension("STACKGL_destroy_context") as { destroy?: () => void } | null;
    destroy?.destroy?.();
  }
}

const WGSL_SHADER = `
struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn vs(@builtin(vertex_index) index: u32) -> VertexOut {
  var positions = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  let p = positions[index];
  var out: VertexOut;
  out.position = vec4f(p, 0.0, 1.0);
  out.uv = vec2f((p.x + 1.0) * 0.5, (1.0 - p.y) * 0.5);
  return out;
}

@group(0) @binding(0) var texSampler: sampler;
@group(0) @binding(1) var tex: texture_2d<f32>;

@fragment
fn fs(input: VertexOut) -> @location(0) vec4f {
  return textureSample(tex, texSampler, input.uv);
}
`;

const GPU_TEXTURE_USAGE = {
  COPY_SRC: 0x01,
  COPY_DST: 0x02,
  TEXTURE_BINDING: 0x04,
  RENDER_ATTACHMENT: 0x10,
} as const;
const GPU_BUFFER_USAGE = { MAP_READ: 0x01, COPY_DST: 0x08 } as const;
const GPU_MAP_READ = 0x01;

interface NodeGpuState {
  // 保持对 WebGPU 实例与适配器的强引用。当 JS 包装对象被回收时，
  // Dawn 会销毁 GPU 实例；若在 `device` 仍在执行工作时丢弃 `gpu`/`adapter`，
  // 可能导致原生进程崩溃。
  gpu: unknown;
  adapter: unknown;
  device: GPUDevice;
  adapterInfo?: unknown;
}

let gpuStatePromise: Promise<NodeGpuState> | null = null;

/**
 * 惰性初始化并缓存 Node 端 WebGPU 实例、适配器与设备；初始化失败时会清除缓存以便重试。
 *
 * @returns 包含 GPU 实例、适配器、设备及可选适配器信息的缓存状态。
 * @throws 当 `webgpu` 依赖缺失、无法创建 GPU 实例或没有可用适配器时抛出错误。
 */
async function getNodeGpuState(): Promise<NodeGpuState> {
  if (!gpuStatePromise) {
    gpuStatePromise = (async () => {
      let createGPU: ((flags?: string[]) => unknown) | undefined;
      try {
        const module = await import("webgpu");
        const candidate = (module as unknown as { create?: unknown; default?: { create?: unknown } });
        createGPU = (candidate.create ?? candidate.default?.create) as typeof createGPU;
      } catch (error) {
        throw new Error(
          `Node WebGPU 后端需要可选依赖 'webgpu' 包（请运行 npm install webgpu）。${String((error as Error)?.message ?? error)}`,
        );
      }
      if (typeof createGPU !== "function") {
        throw new Error("Node WebGPU 后端无法加载 webgpu 实例工厂。");
      }
      const gpu = createGPU([]) as GPU;
      const adapter = await gpu.requestAdapter();
      if (!adapter) throw new Error("当前环境中没有可用的 WebGPU 适配器。");
      const device = await adapter.requestDevice();
      let adapterInfo: unknown;
      try {
        const info = (adapter as unknown as { info?: unknown }).info;
        if (info) adapterInfo = info;
      } catch {
        // 仅用于可选诊断
      }
      return { gpu, adapter, device, adapterInfo };
    })();
  }
  try {
    return await gpuStatePromise;
  } catch (error) {
    gpuStatePromise = null;
    throw error;
  }
}

/**
 * 通过可选的 `webgpu`（Dawn）包实现的原生 WebGPU 合成器。
 * 共享的 2D 光栅位图会上传为 rgba8unorm 纹理，由全屏三角形 WGSL 管线
 * 采样，随后回读到 CPU 像素并输出 PNG。
 *
 * @param scene 待渲染的场景。
 * @param scale 光栅缩放比例，默认为 `2`。
 * @returns PNG 格式的缓冲区。
 * @throws 当 WebGPU 初始化失败或渲染、回读过程失败时抛出错误。
 */
export async function renderNodeWebGPUPng(scene: Scene, scale = 2): Promise<Buffer> {
  const { device } = await getNodeGpuState();
  const { pixels, width, height } = scenePixels(scene, scale);
  const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const aligned = new Uint8Array(bytesPerRow * height);
  const sourceRowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    aligned.set(pixels.subarray(y * sourceRowBytes, (y + 1) * sourceRowBytes), y * bytesPerRow);
  }

  let sourceTexture: GPUTexture | null = null;
  let targetTexture: GPUTexture | null = null;
  let readBuffer: GPUBuffer | null = null;
  try {
    sourceTexture = device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: "rgba8unorm",
      usage: GPU_TEXTURE_USAGE.COPY_DST | GPU_TEXTURE_USAGE.TEXTURE_BINDING,
    });
    device.queue.writeTexture(
      { texture: sourceTexture },
      aligned,
      { offset: 0, bytesPerRow, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 },
    );
    const sampler = device.createSampler({
      magFilter: "linear",
      minFilter: "linear",
      addressModeU: "clamp-to-edge",
      addressModeV: "clamp-to-edge",
    });
    const shaderModule = device.createShaderModule({ code: WGSL_SHADER });
    const pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: shaderModule, entryPoint: "vs" },
      fragment: {
        module: shaderModule,
        entryPoint: "fs",
        targets: [{ format: "rgba8unorm" }],
      },
      primitive: { topology: "triangle-list" },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: sampler },
        { binding: 1, resource: sourceTexture.createView() },
      ],
    });
    targetTexture = device.createTexture({
      size: { width, height, depthOrArrayLayers: 1 },
      format: "rgba8unorm",
      usage: GPU_TEXTURE_USAGE.RENDER_ATTACHMENT | GPU_TEXTURE_USAGE.COPY_SRC,
    });
    readBuffer = device.createBuffer({
      size: bytesPerRow * height,
      usage: GPU_BUFFER_USAGE.COPY_DST | GPU_BUFFER_USAGE.MAP_READ,
    });

    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: targetTexture.createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.draw(3);
    pass.end();
    encoder.copyTextureToBuffer(
      { texture: targetTexture },
      { buffer: readBuffer, bytesPerRow, rowsPerImage: height },
      { width, height, depthOrArrayLayers: 1 },
    );
    device.queue.submit([encoder.finish()]);

    await readBuffer.mapAsync(GPU_MAP_READ);
    const mapped = new Uint8Array(readBuffer.getMappedRange());
    const out = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      out.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + sourceRowBytes), y * sourceRowBytes);
    }
    readBuffer.unmap();
    return pixelsToPng(out, width, height);
  } finally {
    sourceTexture?.destroy();
    targetTexture?.destroy();
    readBuffer?.destroy();
  }
}

export interface NodeRenderOptions {
  backend?: NodeBackend;
  scale?: number;
  /** 除返回字节外，还将 PNG 写入此路径。 */
  output?: string;
  /** 用于直接渲染场景的额外图片源。 */
  assets?: string[] | AssetMap;
}

/**
 * 当指定输出路径时，确保其父目录存在并将缓冲区写入该文件。
 *
 * @param buffer 待写入的 PNG 字节缓冲区。
 * @param output 输出文件路径；省略时不执行写入。
 * @returns 在写入完成（或无需写入）时完成的 Promise。
 * @throws 当创建目录或写入文件失败时 Promise 拒绝。
 */
async function writeOutputIfNeeded(buffer: Buffer, output: string | undefined): Promise<void> {
  if (!output) return;
  const target = path.resolve(output);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, buffer);
}

/**
 * 使用原生后端将后端无关的场景渲染为 PNG 字节：
 * `canvas2d`/`png`（Skia）、`webgl`（无头 GL）或 `webgpu`（Dawn）。
 *
 * @param scene 与渲染后端无关的场景。
 * @param options 渲染选项，可指定后端、缩放比例、输出路径与附加资源。
 * @returns PNG 格式的缓冲区。
 * @throws 当渲染后端未知、渲染过程失败或写入输出文件失败时抛出错误。
 */
async function renderToPngImpl(scene: Scene, options: NodeRenderOptions = {}): Promise<Buffer> {
  const backend = options.backend ?? "canvas2d";
  const scale = options.scale ?? 2;
  let effectiveScene = scene;
  if (options.assets) {
    const assets = Array.isArray(options.assets)
      ? await loadNodeAssets(options.assets)
      : options.assets;
    effectiveScene = attachAssets(scene, assets);
  }
  let buffer: Buffer;
  if (backend === "canvas2d" || backend === "png") {
    buffer = renderNodeCanvasPng(effectiveScene, scale);
  } else if (backend === "webgl") {
    buffer = await renderNodeWebGLPng(effectiveScene, scale);
  } else if (backend === "webgpu") {
    buffer = await renderNodeWebGPUPng(effectiveScene, scale);
  } else {
    throw new Error(`未知的 Node 渲染后端：${String(backend)}`);
  }
  await writeOutputIfNeeded(buffer, options.output);
  return buffer;
}

/** 场景转 PNG 函数的重载定义。 */
export interface RenderToPng {
  /**
   * 使用默认渲染选项将场景渲染为 PNG 字节。
   *
   * @param scene 与渲染后端无关的场景。
   * @returns PNG 字节缓冲区。
   * @throws 当渲染过程失败或写入输出文件失败时抛出错误。
   */
  (scene: Scene): Promise<Buffer>;
  /**
   * 使用显式选项将场景渲染为 PNG 字节。
   *
   * @param scene 与渲染后端无关的场景。
   * @param options 渲染后端、缩放、资源与输出路径等选项；传入 `undefined` 时使用默认值。
   * @returns PNG 字节缓冲区。
   * @throws 当渲染后端未知、渲染过程失败或写入输出文件失败时抛出错误。
   */
  (scene: Scene, options: NodeRenderOptions | undefined): Promise<Buffer>;
}

/**
 * 使用原生后端将场景渲染为 PNG：可用于 Canvas2D、原生 PNG、WebGL 或 WebGPU。
 * 支持省略或传入第二个选项参数的重载。
 *
 * @param scene 与渲染后端无关的场景。
 * @param options 可选的渲染选项（后端、缩放比例、输出路径与附加资源）；省略时使用默认值。
 * @returns PNG 格式的缓冲区。
 * @throws 当渲染后端未知、渲染过程失败或写入输出文件失败时抛出错误。
 */
export const renderToPng: RenderToPng = overload()
  .add([Object], (scene) => renderToPngImpl(scene as Scene))
  .add([Object, undefined], (scene) => renderToPngImpl(scene as Scene))
  .add([Object, Object], (scene, options) =>
    renderToPngImpl(scene as Scene, (options ?? {}) as NodeRenderOptions),
  )
  .compile() as RenderToPng;

/**
 * 同样支持从 Node 将场景导出为独立 SVG 字符串。
 *
 * @param scene 待导出的场景。
 * @param options SVG 渲染选项。
 * @returns 独立的 SVG 文档字符串。
 */
export function renderSceneToSvg(scene: Scene, options: SvgRenderOptions = {}): string {
  return sceneToSvgString(scene, options);
}

export { sceneToSvgString };
