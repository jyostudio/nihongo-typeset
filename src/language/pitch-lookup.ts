/**
 * 内嵌音调查找与助动词重音组合。
 *
 * 音调数据保存“表层词 / 读音 → 音调”的映射；IPADIC 词条的读音由 IPADIC 提供，
 * 现代补充词的读音来自 extra-lexicon。数据在模块导入时解压；合并的动词、形容词与
 * 助动词按音调结合规则计算，词典未覆盖的 IPADIC 音调由 tdmelodic 预测补齐。
 */
import { countMoras } from "./kana";
import { pitchData } from "./pitch-data.js";
import type { JapaneseToken } from "./tokenizer";

interface AccentVariant {
  accent: number;
  mod?: string;
}

interface AuxRule {
  cType: string;
  aConType: string;
  aModType: string;
}

interface PendingFRule {
  type: number;
  m?: number;
  l?: number;
}

interface SharedPitchState {
  entries: Map<string, string> | null;
  auxRules: Map<string, AuxRule> | null;
  auxByPair: Map<string, AuxRule> | null;
  initializing: Promise<void> | null;
}

const STATE_KEY = Symbol.for("nihongo-typeset.pitch-dictionary");

/**
 * 获取跨入口共享的音调字典状态。
 *
 * @returns 全局音调字典状态对象。
 */
function getState(): SharedPitchState {
  const root = globalThis as unknown as Record<symbol, SharedPitchState | undefined>;
  let state = root[STATE_KEY];
  if (!state) {
    state = { entries: null, auxRules: null, auxByPair: null, initializing: null };
    root[STATE_KEY] = state;
  }
  return state;
}

/**
 * 将 Base64 文本解码为字节。
 *
 * @param base64 Base64 文本。
 * @returns 解码后的字节。
 */
function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * 使用运行时原生 gzip 解压流解压音调数据。
 *
 * @param bytes gzip 压缩字节。
 * @returns 解压后的二进制缓冲区。
 */
async function gunzip(bytes: Uint8Array): Promise<ArrayBuffer> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前运行时缺少 DecompressionStream，无法解压内嵌音调数据。");
  }
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

/**
 * 将文本规范化为音调表使用的表层键。
 *
 * @param text 原始表层文本。
 * @returns NFKC 规范化并去除首尾空白后的文本。
 */
function normalizePitchText(text: string): string {
  return (text ?? "").normalize("NFKC").trim();
}

/**
 * 将读音规范化为音调表使用的平假名形式。
 *
 * @param text 原始读音文本。
 * @returns 规范化为平假名的读音。
 */
function normalizePitchReading(text: string): string {
  const normalized = normalizePitchText(text);
  let out = "";
  for (const char of normalized) {
    const code = char.codePointAt(0)!;
    out += code >= 0x30a1 && code <= 0x30f6 ? String.fromCodePoint(code - 0x60) : char;
  }
  return out.trim();
}

/**
 * 拼接表层词与读音的查找键。
 *
 * @param surface 表层词。
 * @param reading 读音。
 * @returns 以制表符连接的查找键。
 */
function entryKey(surface: string, reading: string): string {
  return `${normalizePitchText(surface)}\t${normalizePitchReading(reading)}`;
}

/**
 * 解析一个音调值，格式为 `accent` 或 `accent|修饰型`。
 *
 * @param raw 原始音调值。
 * @returns 解析后的音调信息；无效时返回 `undefined`。
 */
function parseVariant(raw: string): AccentVariant | undefined {
  const [accentText, modText] = raw.split("|");
  const accent = Number(accentText);
  if (!Number.isInteger(accent) || accent < 0) return undefined;
  const mod = modText && modText !== "*" ? modText : undefined;
  return mod ? { accent, mod } : { accent };
}

/**
 * 解析一个查找表值；该值可能是单一音调，也可能是按词性组区分的多个音调。
 *
 * @param raw 查找表原始值。
 * @param group 可选的词性组（`n`、`v`、`a`、`r`、`q`、`o`）。
 * @returns 匹配的音调信息；无效时返回 `undefined`。
 */
function parseEntryValue(raw: string, group?: string): AccentVariant | undefined {
  if (!raw) return undefined;
  if (raw.includes("=")) {
    let fallback: AccentVariant | undefined;
    for (const part of raw.split(",")) {
      const separator = part.indexOf("=");
      if (separator < 0) continue;
      const variant = parseVariant(part.slice(separator + 1));
      if (!variant) continue;
      fallback ??= variant;
      if (group && part.slice(0, separator) === group) return variant;
    }
    return fallback;
  }
  return parseVariant(raw);
}

/**
 * 将日文词性转换为音调表的粗词性组。
 *
 * @param pos IPADIC 的原始词性。
 * @returns 粗词性组；未知时返回 `undefined`。
 */
function groupForJapanesePos(pos?: string): string | undefined {
  if (!pos) return undefined;
  if (pos.startsWith("名詞") || pos.startsWith("代名詞")) return "n";
  if (pos.startsWith("動詞")) return "v";
  if (pos.startsWith("形容詞")) return "a";
  if (pos.startsWith("副詞")) return "r";
  if (pos.startsWith("形状詞") || pos.startsWith("形状")) return "q";
  return "o";
}

/**
 * 将库的中文词性名称转换为音调表的粗词性组。
 *
 * @param pos 中文词性名称。
 * @returns 粗词性组；未知时返回 `undefined`。
 */
function groupForMappedPos(pos?: string): string | undefined {
  if (!pos) return undefined;
  if (pos === "名词" || pos === "代名词") return "n";
  if (pos === "动词") return "v";
  if (pos === "形容词") return "a";
  if (pos === "副词") return "r";
  if (pos === "形容动词") return "q";
  return "o";
}

/**
 * 将原始词性转换为 UniDic 音调结合规则使用的词性键。
 *
 * @param pos 原始词性。
 * @returns `動詞`、`形容詞` 或 `名詞`。
 */
function posKeyForJapanesePos(pos?: string): "動詞" | "形容詞" | "名詞" {
  if (pos?.startsWith("形容詞")) return "形容詞";
  if (pos?.startsWith("動詞")) return "動詞";
  return "名詞";
}

/**
 * 从压缩载荷中解析音调映射与助动词规则。
 *
 * @returns 解析后的映射和规则。
 */
function parsePayload(text: string): {
  entries: Map<string, string>;
  auxRules: Map<string, AuxRule>;
  auxByPair: Map<string, AuxRule>;
} {
  const entries = new Map<string, string>();
  const auxRules = new Map<string, AuxRule>();
  const auxByPair = new Map<string, AuxRule>();
  let section: "map" | "aux" = "map";
  for (const line of text.split("\n")) {
    if (!line) continue;
    if (line === "#aux") {
      section = "aux";
      continue;
    }
    if (line.startsWith("#pitch-")) continue;
    if (section === "map") {
      const first = line.indexOf("\t");
      if (first < 0) continue;
      const second = line.indexOf("\t", first + 1);
      if (second < 0) continue;
      entries.set(line.slice(0, second), line.slice(second + 1));
    } else {
      const fields = line.split("\t");
      if (fields.length < 6) continue;
      const rule: AuxRule = { cType: fields[3]!, aConType: fields[4]!, aModType: fields[5]! };
      auxRules.set(`${fields[0]}\t${fields[1]}\t${fields[2]}`, rule);
      const pair = `${fields[0]}\t${fields[1]}`;
      if (!auxByPair.has(pair)) auxByPair.set(pair, rule);
    }
  }
  return { entries, auxRules, auxByPair };
}

/**
 * 初始化共享音调字典；多个入口同时导入时只解析一次。
 *
 * @returns 初始化完成时兑现的 Promise。
 */
async function initPitchDictionary(): Promise<void> {
  const state = getState();
  if (state.entries && state.auxRules && state.auxByPair) return;
  if (state.initializing) return state.initializing;
  const pending = (async () => {
    const bytes = decodeBase64(pitchData);
    const text = new TextDecoder().decode(await gunzip(bytes));
    const parsed = parsePayload(text);
    state.entries = parsed.entries;
    state.auxRules = parsed.auxRules;
    state.auxByPair = parsed.auxByPair;
  })();
  state.initializing = pending;
  try {
    await pending;
  } finally {
    state.initializing = null;
  }
}

/**
 * 查询音调条目。
 *
 * @param surface 表层词。
 * @param reading 读音。
 * @param group 可选的粗词性组。
 * @returns 匹配的音调信息；未命中时返回 `undefined`。
 */
function lookupEntry(surface: string, reading: string, group?: string): AccentVariant | undefined {
  const entries = getState().entries;
  if (!entries) return undefined;
  const raw = entries.get(entryKey(surface, reading));
  return raw ? parseEntryValue(raw, group) : undefined;
}

/**
 * 查询内置音调，供自定义词典中缺少显式音调的词条回退使用。
 *
 * @param surface 表层词。
 * @param reading 可选读音；省略时使用表层词。
 * @param pos 可选的词性名称（通常是映射后的中文词性）。
 * @returns 音调型；未命中或超出读音拍数时返回 `undefined`。
 */
export function builtInAccentForEntry(surface: string, reading?: string, pos?: string): number | undefined {
  const normalizedReading = normalizePitchReading(reading ?? surface ?? "");
  const info = lookupEntry(surface, normalizedReading, groupForMappedPos(pos));
  if (!info) return undefined;
  const moras = countMoras(normalizedReading);
  if (moras <= 0 || info.accent > moras) return undefined;
  return info.accent;
}

/**
 * 解析 UniDic 的 `aConType` 字段，取出对应词性分支的 F 型规则。
 *
 * @param aConType 原始结合类型字符串。
 * @param posKey 当前词性键。
 * @returns 匹配的 F 型规则；没有对应分支时返回 `undefined`。
 */
function parseAConType(aConType: string, posKey: string): PendingFRule | undefined {
  if (!aConType || aConType === "*") return undefined;
  const pattern = /(?:^|,)\s*(動詞|形容詞|名詞)\s*%\s*F([1-6])(?:@(-?\d+))?(?:,(-?\d+))?/g;
  for (const match of aConType.matchAll(pattern)) {
    if (match[1] !== posKey) continue;
    return {
      type: Number(match[2]),
      ...(match[3] !== undefined ? { m: Number(match[3]) } : {}),
      ...(match[4] !== undefined ? { l: Number(match[4]) } : {}),
    };
  }
  return undefined;
}

/**
 * 应用 F 型音调结合规则。
 *
 * @param rule 规则类型与参数。
 * @param accent 结合前的音调型。
 * @param moras 结合前的拍数。
 * @returns 结合后的音调型。
 */
function applyFRule(rule: PendingFRule, accent: number, moras: number): number {
  const m = rule.m ?? 0;
  switch (rule.type) {
    case 1:
      return accent;
    case 2:
      return accent === 0 ? moras + m : accent;
    case 3:
      return accent === 0 ? 0 : moras + m;
    case 4:
      return moras + m;
    case 5:
      return 0;
    case 6:
      return accent === 0 ? moras + m : moras + (rule.l ?? 0);
    default:
      return accent;
  }
}

/**
 * 应用 UniDic 的活用修饰型（aModType）。
 *
 * @param modType 修饰型字符串，例如 `M4@1`。
 * @param accent 原始音调型。
 * @param moras 当前词形拍数。
 * @returns 修改后的音调型。
 */
function applyModType(modType: string, accent: number, moras: number): number {
  const match = /^M([124])@(-?\d+)$/.exec(modType);
  if (!match) return accent;
  const type = Number(match[1]);
  const value = Number(match[2]);
  if (type === 1) return moras > 0 ? Math.max(0, moras - value) : value;
  if (type === 2) return accent === 0 && moras > 0 ? Math.max(0, moras - value) : accent;
  if (type === 4) return accent <= 1 ? accent : Math.max(1, accent - value);
  return accent;
}

/**
 * 构造助动词规则查找键。
 *
 * @param token 助动词标记。
 * @returns 表层、读音与基本形组成的键。
 */
function auxKey(token: JapaneseToken): { triple: string; pair: string } {
  const surface = normalizePitchText(token.surface_form ?? "");
  const reading = normalizePitchReading(token.reading ?? token.surface_form ?? "");
  const base = normalizePitchText(token.basic_form && token.basic_form !== "*" ? token.basic_form : (token.surface_form ?? ""));
  return { triple: `${surface}\t${reading}\t${base}`, pair: `${surface}\t${reading}` };
}

/**
 * 为单个标记或合并的动词/形容词短语计算内置音调。
 *
 * 单标记按表层词与读音查表；合并短语从首个实词的音调出发，按后续助动词的
 * UniDic 结合规则（含必要的活用修饰）计算，不会凭空生成未命中词条的声调。
 *
 * @param tokens 原始 IPADIC 标记数组。
 * @param start 当前实词在数组中的起始下标。
 * @param count 已合并的标记数量。
 * @returns 音调型；无法计算时返回 `undefined`。
 */
export function builtInAccentForTokenSequence(
  tokens: JapaneseToken[],
  start: number,
  count = 1,
): number | undefined {
  const first = tokens[start];
  if (!first) return undefined;
  const firstSurface = first.surface_form ?? "";
  const firstReading = normalizePitchReading(first.reading ?? first.surface_form ?? "");
  const firstInfo = lookupEntry(firstSurface, firstReading, groupForJapanesePos(first.pos));
  if (!firstInfo) return undefined;
  const firstMoras = countMoras(firstReading);
  if (firstMoras <= 0 || firstInfo.accent > firstMoras) return undefined;
  if (count <= 1) return firstInfo.accent;

  let accent = firstInfo.accent;
  if (firstInfo.mod) accent = applyModType(firstInfo.mod, accent, firstMoras);
  let moras = firstMoras;
  let posKey = posKeyForJapanesePos(first.pos);
  const state = getState();
  for (let index = start + 1; index < start + count; index++) {
    const token = tokens[index];
    if (!token) continue;
    const reading = normalizePitchReading(token.reading ?? token.surface_form ?? "");
    const tokenMoras = countMoras(reading);
    const key = auxKey(token);
    const rule = state.auxRules?.get(key.triple) ?? state.auxByPair?.get(key.pair);
    if (rule) {
      let fRule: PendingFRule | undefined;
      if (rule.cType === "助動詞-タ" && (posKey === "動詞" || posKey === "形容詞")) {
        fRule = { type: 1 };
      } else {
        fRule = parseAConType(rule.aConType, posKey);
      }
      if (fRule) accent = applyFRule(fRule, accent, moras);
      moras += tokenMoras;
      if (rule.aModType && rule.aModType !== "*") {
        accent = applyModType(rule.aModType, accent, moras);
      }
      if (rule.cType.includes("タイ") || rule.cType.includes("ナイ")) posKey = "形容詞";
    } else {
      moras += tokenMoras;
    }
  }
  return Math.max(0, Math.min(moras, accent));
}

await initPitchDictionary();
