/**
 * 基于 kuromoji 的 IPADIC 完整日语形态分析。
 *
 * IPADIC 2.7.0 的 gzip 词典以 Base64 形式内嵌在 `ipadic-data.js` 中，
 * 浏览器与 Node 共用数据，模块导入时完成初始化。
 */
import DynamicDictionaries from "@sglkc/kuromoji/src/dict/DynamicDictionaries.js";
import Tokenizer from "@sglkc/kuromoji/src/Tokenizer.js";
import { ipadicData } from "./ipadic-data.js";

export interface JapaneseToken {
  surface_form: string;
  reading?: string;
  pronunciation?: string;
  pos?: string;
  pos_detail_1?: string;
  pos_detail_2?: string;
  pos_detail_3?: string;
  conjugated_type?: string;
  conjugated_form?: string;
  basic_form?: string;
}

interface KuromojiTokenizer {
  tokenize(text: string): JapaneseToken[];
}

type JapaneseTokenizer = (text: string) => JapaneseToken[];

interface TokenizerState {
  tokenizer: JapaneseTokenizer | null;
  initializing: Promise<void> | null;
}

// dist/index.js、dist/elements.js 和 dist/node.js 是分别打包的入口点。
// 将当前分词器保存在 globalThis 上，可使通过任一入口点执行的初始化
// 对其他入口点均可见。
const STATE_KEY = Symbol.for("nihongo-typeset.japanese-tokenizer");
/**
 * 获取当前运行时共享的分词器状态；首次访问时创建默认状态对象。
 *
 * @returns 保存在 `globalThis` 上的全局分词器状态。
 */
function getState(): TokenizerState {
  const root = globalThis as unknown as Record<symbol, TokenizerState | undefined>;
  let state = root[STATE_KEY];
  if (!state) {
    state = { tokenizer: null, initializing: null };
    root[STATE_KEY] = state;
  }
  return state;
}

/**
 * 将 Base64 文本解码为字节。
 *
 * @param base64 内嵌词典的 Base64 文本。
 * @returns 解码后的压缩字节。
 */
function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * 使用运行时的原生 gzip 解压流（Node 与浏览器均支持）解压词典字节。
 *
 * @param bytes gzip 压缩字节。
 * @returns 解压后的二进制缓冲区。
 */
async function gunzip(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前运行时缺少 DecompressionStream，无法解压内嵌 IPADIC 词典。");
  }
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/**
 * 读取并解压一份内嵌 IPADIC 文件，返回可交给 TypedArray 使用的独立缓冲区。
 *
 * @param name 词典文件名，例如 `base.dat.gz`。
 * @returns 解压后的二进制缓冲区。
 * @throws 内嵌数据缺少该文件或 gzip 解码失败时抛出错误。
 */
async function loadEmbeddedBuffer(name: string): Promise<ArrayBuffer> {
  const encoded = ipadicData[name];
  if (!encoded) throw new Error(`内嵌 IPADIC 词典缺少文件：${name}`);
  return gunzip(decodeBase64(encoded));
}

/**
 * 从内嵌数据构造 kuromoji Tokenizer，加载顺序与 kuromoji 的 DictionaryLoader 一致。
 *
 * @returns 可直接执行 `tokenize()` 的分词器实例。
 */
async function createEmbeddedTokenizer(): Promise<KuromojiTokenizer> {
  const [
    base,
    check,
    tid,
    tidPos,
    tidMap,
    cc,
    unk,
    unkPos,
    unkMap,
    unkChar,
    unkCompat,
    unkInvoke,
  ] = await Promise.all([
    loadEmbeddedBuffer("base.dat.gz"),
    loadEmbeddedBuffer("check.dat.gz"),
    loadEmbeddedBuffer("tid.dat.gz"),
    loadEmbeddedBuffer("tid_pos.dat.gz"),
    loadEmbeddedBuffer("tid_map.dat.gz"),
    loadEmbeddedBuffer("cc.dat.gz"),
    loadEmbeddedBuffer("unk.dat.gz"),
    loadEmbeddedBuffer("unk_pos.dat.gz"),
    loadEmbeddedBuffer("unk_map.dat.gz"),
    loadEmbeddedBuffer("unk_char.dat.gz"),
    loadEmbeddedBuffer("unk_compat.dat.gz"),
    loadEmbeddedBuffer("unk_invoke.dat.gz"),
  ]);
  const dynamicDictionaries = new DynamicDictionaries();
  dynamicDictionaries.loadTrie(new Int32Array(base), new Int32Array(check));
  dynamicDictionaries.loadTokenInfoDictionaries(
    new Uint8Array(tid),
    new Uint8Array(tidPos),
    new Uint8Array(tidMap),
  );
  dynamicDictionaries.loadConnectionCosts(new Int16Array(cc));
  dynamicDictionaries.loadUnknownDictionaries(
    new Uint8Array(unk),
    new Uint8Array(unkPos),
    new Uint8Array(unkMap),
    new Uint8Array(unkChar),
    new Uint32Array(unkCompat),
    new Uint8Array(unkInvoke),
  );
  return new Tokenizer(dynamicDictionaries);
}

/**
 * 注册自定义分词器（例如预热的分词器或远程工作线程）。
 *
 * @param tokenizer 自定义分词函数；传入 `null` 可清除当前分词器。
 */
export function registerTokenizer(
  tokenizer: ((text: string) => JapaneseToken[]) | null,
): void {
  getState().tokenizer = tokenizer;
}

/**
 * 判断当前是否已注册可用的日语分词器。
 *
 * @returns 已注册分词器时返回 `true`，否则返回 `false`。
 */
export function hasJapaneseTokenizer(): boolean {
  return getState().tokenizer !== null;
}

/**
 * 使用内嵌 IPADIC 初始化形态分析器，供模块加载时调用。
 *
 * @returns 初始化完成时兑现的 Promise；初始化进行中时返回同一个 Promise。
 * @throws 内嵌数据缺失或词典构建失败时，Promise 会以错误拒绝。
 */
async function initJapaneseDictionary(): Promise<void> {
  const state = getState();
  if (state.tokenizer) return;
  if (state.initializing) return state.initializing;
  const pending = Promise.resolve()
    .then(async () => {
      const tokenizer = await createEmbeddedTokenizer();
      state.tokenizer = (text) => tokenizer.tokenize(text);
    })
    .finally(() => {
      state.initializing = null;
    });
  state.initializing = pending;
  return pending;
}

/**
 * 使用当前已注册的分词器切分日语文本。
 *
 * @param text 要切分的日语文本。
 * @returns 分词结果标记数组；分词器尚未注册时返回 `null`，空文本返回空数组。
 */
export function tokenizeJapanese(text: string): JapaneseToken[] | null {
  const tokenizer = getState().tokenizer;
  if (!tokenizer) return null;
  if (!text) return [];
  return tokenizer(text);
}

/**
 * 测试辅助函数：清除当前分词器与进行中的初始化状态。
 */
export function resetJapaneseTokenizer(): void {
  const state = getState();
  state.tokenizer = null;
  state.initializing = null;
}

// 模块加载即完成内嵌 IPADIC 初始化，浏览器和 Node 导入后无需任何静态资源处理。
await initJapaneseDictionary();
