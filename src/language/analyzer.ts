import type {
  AnalyzedChunk,
  AnalyzedText,
  ChunkStyle,
  DictionaryData,
  DictionarySentence,
  DictionaryToken,
  DictionaryWord,
  PitchData,
  RubySegment,
  RubyMode,
} from "../types";
import overload from "@jyostudio/overload";
import JSONSchema from "@jyostudio/overload/json-schema";
import {
  SMALL_KANA,
  containsKanji,
  countMoras,
  isKanaChar,
  isKanaText,
  isKanjiChar,
  kanaToRomaji,
  punctuationToRomaji,
  splitMoras,
  toHiragana,
} from "./kana";
import { parsePitch } from "./pitch";
import {
  alignAuto,
  normalizeToneBits,
} from "./align";
import { hasJapaneseTokenizer, tokenizeJapanese, type JapaneseToken } from "./tokenizer";
import { builtInAccentForEntry, builtInAccentForTokenSequence } from "./pitch-lookup";
import { builtInExtraWords } from "./extra-lexicon";

export interface AnalyzeOptions {
  dictionary?: DictionaryData;
  /** 禁用全部词典/分词器切分，返回原始分析结果。 */
  useDictionary?: boolean;
  /** 是否使用整句/整短语映射表，默认为 true。 */
  useSentences?: boolean;
  /** 未指定注音模式时词典词的默认模式。 */
  defaultRubyMode?: "center" | "distributed";
  /** 强制关闭形态学分词器（便于进行确定性测试）。 */
  useTokenizer?: boolean;
}

interface DictionaryIndex {
  sentenceMap: Map<string, DictionarySentence>;
  wordMap: Map<string, DictionaryWord>;
  byFirstChar: Map<string, Array<{ chars: string[]; word: DictionaryWord }>>;
}

// 不携带独立词汇音高重音的词性。
export const NON_ACCENT_POS = new Set([
  "助词",
  "助詞",
  "助动词",
  "助動詞",
  "接尾词",
  "接尾",
  "标点",
  "記号",
  "助",
  "助动",
  "补助动词",
]);

const POS_MAP: Record<string, string> = {
  名詞: "名词",
  名: "名词",
  専: "专有名词",
  专: "专有名词",
  代: "代词",
  代名詞: "代词",
  副: "副词",
  副詞: "副词",
  嘆: "感叹词",
  叹: "感叹词",
  感動詞: "感叹词",
  疑: "疑问词",
  連体: "连体词",
  連体詞: "连体词",
  動1: "动词",
  動2: "动词",
  動3: "动词",
  動詞: "动词",
  连: "连词",
  連: "连词",
  接続詞: "连词",
  形1: "形容词",
  形2: "形容动词",
  形容詞: "形容词",
  形容動詞: "形容动词",
  接頭詞: "接头词",
  接頭: "接头词",
  接尾: "接尾词",
  接尾詞: "接尾词",
  助詞: "助词",
  助動詞: "助动词",
  記号: "标点",
  フィラー: "填充词",
  その他: "其他",
};

/**
 * 将日文词性标签映射为中文词性名称。
 *
 * @param pos 原始词性标签；为空时原样返回。
 * @returns 对应的中文词性；未收录时返回原标签。
 */
function mapPos(pos: string | undefined): string | undefined {
  if (!pos) return pos;
  return POS_MAP[pos] ?? pos;
}

/**
 * 将 IPADIC 分词标记的词性映射为中文词性，并识别接尾词与依存动词。
 *
 * @param token 待映射的日语分词标记。
 * @returns 对应的中文词性标签；无法映射时返回原始词性或 `undefined`。
 */
function mapTokenPos(token: JapaneseToken): string | undefined {
  // IPADIC 将接尾词和依存动词编码在明细字段中；它们属于前一个重音短语，
  // 行为类似于功能词标记。
  if (token.pos === "名詞" && token.pos_detail_1 === "接尾") return "接尾词";
  if (token.pos === "動詞" && token.pos_detail_1 === "非自立") return "补助动词";
  return mapPos(token.pos);
}

const indexCache = new WeakMap<DictionaryData, DictionaryIndex>();

/** 内置现代词与网络词词典；仅提供读音与可确认的音调，不包含中文释义。 */
const builtInExtraDictionary: DictionaryData = {
  version: 1,
  title: "内置现代词与网络词",
  source: "ja",
  target: "zh",
  words: builtInExtraWords,
  sentences: [],
};

/** 按调用方词典缓存合并了内置现代词的有效词典。 */
const effectiveDictionaryCache = new WeakMap<DictionaryData, DictionaryData>();

/**
 * 返回调用方词典与内置现代词合并后的有效词典。
 *
 * 同一表层词以调用方词条为准；自定义整句只来自调用方词典。
 *
 * @param customDictionary 调用方提供的自定义词典；省略时仅使用内置现代词。
 * @returns 用于本次分析的有效词典。
 */
function effectiveDictionaryFor(customDictionary?: DictionaryData): DictionaryData {
  if (!customDictionary) return builtInExtraDictionary;
  const cached = effectiveDictionaryCache.get(customDictionary);
  if (cached) return cached;
  const overridden = new Set((customDictionary.words ?? []).map((word) => word.surface));
  const merged: DictionaryData = {
    ...customDictionary,
    words: [
      ...builtInExtraWords.filter((word) => !overridden.has(word.surface)),
      ...(customDictionary.words ?? []),
    ],
    sentences: customDictionary.sentences ?? [],
  };
  effectiveDictionaryCache.set(customDictionary, merged);
  return merged;
}

/**
 * 为词典构建并缓存查询索引，包含整句映射、词面映射与首字候选列表。
 *
 * @param dictionary 要建立索引的词典数据。
 * @returns 与该词典对象关联的缓存索引。
 */
function getIndex(dictionary: DictionaryData): DictionaryIndex {
  const cached = indexCache.get(dictionary);
  if (cached) return cached;
  const sentenceMap = new Map<string, DictionarySentence>();
  for (const sentence of dictionary.sentences ?? []) sentenceMap.set(sentence.surface, sentence);
  const wordMap = new Map<string, DictionaryWord>();
  const byFirstChar = new Map<string, Array<{ chars: string[]; word: DictionaryWord }>>();
  for (const word of dictionary.words ?? []) {
    if (!word.surface || !word.kana) continue;
    wordMap.set(word.surface, word);
    if (word.kind === "phrase") continue;
    const chars = Array.from(word.surface);
    const first = chars[0]!;
    const list = byFirstChar.get(first) ?? [];
    list.push({ chars, word });
    byFirstChar.set(first, list);
  }
  for (const list of byFirstChar.values()) {
    list.sort((a, b) => b.chars.length - a.chars.length);
  }
  const index: DictionaryIndex = {
    sentenceMap,
    wordMap,
    byFirstChar,
  };
  indexCache.set(dictionary, index);
  return index;
}

/* -------------------------------------------------------------------------- */
/* 词典查询与文本识别辅助                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 判断文本是否全部由 Unicode 标点或符号组成。
 *
 * @param text 要检查的文本。
 * @returns 非空且全部为标点或符号时返回 `true`，否则返回 `false`。
 */
function isPunctuationOnly(text: string): boolean {
  return /^[\p{P}\p{S}]+$/u.test(text);
}

/**
 * 判断文本是否包含日文假名、汉字或日文叠字符号。
 *
 * @param text 要检查的文本。
 * @returns 包含日文文字时返回 `true`，否则返回 `false`。
 */
function hasJapaneseScript(text: string): boolean {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆]/u.test(text);
}

/**
 * 判断文本是否非空且全部由可打印 ASCII 字符组成。
 *
 * @param text 要检查的文本。
 * @returns 非空且所有字符均在 ASCII 可打印范围内时返回 `true`，否则返回 `false`。
 */
function isAsciiText(text: string): boolean {
  return /^[\x20-\x7e]+$/.test(text);
}

/**
 * 判断文本是否为纯标点符号或纯空白（含全角空格）。
 *
 * @param text 要检查的文本。
 * @returns 全部为标点符号或空白时返回 `true`，否则返回 `false`。
 */
function isOnlyPunctuation(text: string): boolean {
  return isPunctuationOnly(text) || /^[\s　]+$/.test(text);
}

/**
 * 将读音转换为罗马字，同时处理助词和常见问候语结尾。
 *
 * @param surface 词条的表层文本。
 * @param reading 词条的读音（通常为假名）。
 * @param kind 词条类型；非 `"word"` 类型在表层和读音均以 は 结尾时也会按助词读作 wa。
 * @returns 转换后的罗马字。
 */
export function romajiForEntry(
  surface: string,
  reading: string,
  kind: "word" | "phrase" | "token" = "word",
): string {
  if (surface === "は" || (surface.endsWith("は") && reading.endsWith("は") && kind !== "word")) {
    const base = kanaToRomaji(reading);
    return base.endsWith("ha") ? base.slice(0, -2) + "wa" : base;
  }
  if (surface === "へ") return kanaToRomaji(reading).replace(/he$/, "e");
  if (surface === "を") return "o";
  if (surface === "こんにちは" || surface === "こんばんは") {
    const base = kanaToRomaji(reading);
    return base.endsWith("ha") ? base.slice(0, -2) + "wa" : base;
  }
  return kanaToRomaji(reading);
}

/**
 * 空的默认自定义词典。未显式传入词典时，分析器仍会使用 IPADIC、内置现代词补充表
 * 与内置音调（缺口由预测模型补齐）进行分析。
 * 需要中文释义或整句映射时，由调用方通过 `analyze(text, dictionary)` 传入自己的 `DictionaryData`。
 *
 * @returns 词条与整句均为空的默认词典对象。
 */
export function getDefaultDictionary(): DictionaryData {
  return {
    version: 1,
    title: "IPADIC-only default (no embedded dictionary entries)",
    source: "ja",
    target: "zh",
    words: [],
    sentences: [],
  };
}

/**
 * 在指定词典中按表层文本查询词条；省略词典时使用空的默认词典。
 *
 * @param surface 要查询的日语词面。
 * @param dictionary 要查询的词典，默认为空的默认词典。
 * @returns 命中的词条；未找到时返回 `undefined`。
 */
function lookupWordImpl(
  surface: string,
  dictionary: DictionaryData = getDefaultDictionary(),
): DictionaryWord | undefined {
  return getIndex(dictionary).wordMap.get(surface);
}

/**
 * 在指定词典中按完整文本查询句子或短语映射；省略词典时使用空的默认词典。
 *
 * @param text 要查询的整句或短语文本。
 * @param dictionary 要查询的词典，默认为空的默认词典。
 * @returns 命中的句子映射；未找到时返回 `undefined`。
 */
function lookupSentenceImpl(
  text: string,
  dictionary: DictionaryData = getDefaultDictionary(),
): DictionarySentence | undefined {
  return getIndex(dictionary).sentenceMap.get(text);
}

/** 词条查询函数的重载定义。 */
export interface LookupWord {
  /**
 * 在默认词典或提供的自定义词典中查询一个词条。
   *
   * @param surface 要查询的日语词面。
   * @returns 命中的词条；未找到时返回 `undefined`。
   */
  (surface: string): DictionaryWord | undefined;
  /**
   * 在指定词典中查询一个词条。
   *
   * @param surface 要查询的日语词面。
   * @param dictionary 自定义词典；传入 `undefined` 时使用空的默认词典。
   * @returns 命中的词条；未找到时返回 `undefined`。
   */
  (surface: string, dictionary: DictionaryData | undefined): DictionaryWord | undefined;
}

/**
 * 查询词条。支持只传词面的默认词典重载，也支持同时传入自定义词典。
 * 使用 `@jyostudio/overload` 在运行时选择对应签名。
 *
 * @param surface 要查询的日语词面。
   * @param dictionary 可选的自定义词典；省略或传入 `undefined` 时使用空的默认词典。
 * @returns 命中的词条；未找到时返回 `undefined`。
 * @throws {Error} 实参不匹配任何重载签名时，由 `@jyostudio/overload` 抛出重载匹配错误。
 */
export const lookupWord: LookupWord = overload()
  // 重载 1：仅传入词面，使用空的默认词典。
  .add([String], (surface) => lookupWordImpl(String(surface)))
  // 重载 2：词面加 `undefined`，使用空的默认词典。
  .add([String, undefined], (surface) => lookupWordImpl(String(surface)))
  // 重载 3：词面加词典对象；`undefined` 会使用空的默认词典。
  .add([String, Object], (surface, dictionary) =>
    lookupWordImpl(String(surface), (dictionary ?? undefined) as DictionaryData | undefined),
  )
  .compile() as LookupWord;

/** 整句查询函数的重载定义。 */
export interface LookupSentence {
  /**
 * 在默认词典或提供的自定义词典的句子/短语映射中查询整句。
   *
   * @param text 要查询的日语句子或短语。
   * @returns 命中的整句映射；未找到时返回 `undefined`。
   */
  (text: string): DictionarySentence | undefined;
  /**
   * 在指定词典的句子/短语映射中查询整句。
   *
   * @param text 要查询的日语句子或短语。
   * @param dictionary 自定义词典；传入 `undefined` 时使用空的默认词典。
   * @returns 命中的整句映射；未找到时返回 `undefined`。
   */
  (text: string, dictionary: DictionaryData | undefined): DictionarySentence | undefined;
}

/**
 * 查询整句或短语映射。支持只传文本的默认词典重载，也支持传入自定义词典。
 *
 * @param text 要查询的日语句子或短语。
   * @param dictionary 可选的自定义词典；省略或传入 `undefined` 时使用空的默认词典。
 * @returns 命中的整句映射；未找到时返回 `undefined`。
 * @throws {Error} 实参不匹配任何重载签名时，由 `@jyostudio/overload` 抛出重载匹配错误。
 */
export const lookupSentence: LookupSentence = overload()
  // 重载 1：仅传入文本，使用空的默认词典。
  .add([String], (text) => lookupSentenceImpl(String(text)))
  // 重载 2：文本加 `undefined`，使用空的默认词典。
  .add([String, undefined], (text) => lookupSentenceImpl(String(text)))
  // 重载 3：文本加词典对象；`undefined` 会使用空的默认词典。
  .add([String, Object], (text, dictionary) =>
    lookupSentenceImpl(String(text), (dictionary ?? undefined) as DictionaryData | undefined),
  )
  .compile() as LookupSentence;

/* -------------------------------------------------------------------------- */
/* 分块构建                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * 清理并复制注音分段，仅保留基底、读音和可选的注音模式；空数组视为无分段。
 *
 * @param segments 原始注音分段数组，可为空。
 * @returns 规范化后的分段数组；无有效分段时返回 `undefined`。
 */
function normalizeSegments(segments: RubySegment[] | undefined): RubySegment[] | undefined {
  if (!segments || segments.length === 0) return undefined;
  return segments.map((segment) => ({
    base: segment.base,
    kana: segment.kana,
    ...(segment.rubyMode ? { rubyMode: segment.rubyMode } : {}),
  }));
}

/**
 * 判断表层文本在何种情况下需要显示注音，并返回应显示的读音。
 *
 * @param surface 词条表层文本。
 * @param reading 词条读音。
 * @returns 需要标注注音时返回读音；否则返回 `undefined`。
 */
function rubyReadingFor(surface: string, reading: string | undefined): string | undefined {
  if (!reading || reading === surface) return undefined;
  return containsKanji(surface) || (surface !== reading && containsKanji(reading)) ? reading : undefined;
}

/**
 * 根据显式模式、注音分段和默认值决定最终注音模式。
 *
 * @param surface 词条表层文本（本函数未直接使用，保留以统一调用签名）。
 * @param reading 词条读音；没有读音时返回 `undefined`。
 * @param explicit 显式注音模式；`"auto"` 会被视为未指定。
 * @param segments 注音分段；存在非空分段时优先使用 `"aligned"`。
 * @param defaultMode 未显式指定且有读音时采用的默认模式。
 * @returns 最终注音模式；无读音时为 `undefined`。
 */
function resolveRubyMode(
  surface: string,
  reading: string | undefined,
  explicit: RubyMode | undefined,
  segments: RubySegment[] | undefined,
  defaultMode: "center" | "distributed",
): AnalyzedChunk["rubyMode"] {
  if (!reading) return undefined;
  if (explicit && explicit !== "auto") return explicit;
  if (segments && segments.length > 0) return "aligned";
  return defaultMode;
}

/**
 * 依据读音的摩拉数量，将词条或标记的声调与重音归一化为位序列。
 *
 * @param source 包含可选 `tone` 与 `accent` 的声调来源。
 * @param reading 用于确定摩拉数量的读音。
 * @returns 归一化后的声调位序列；无有效声调时返回 `undefined`。
 */
function normalizedTone(
  source: { tone?: string | number[]; accent?: number },
  reading: string,
): ReturnType<typeof normalizeToneBits> {
  return normalizeToneBits(source.tone, countMoras(reading), source.accent);
}

/**
 * 将词典词条转换为供渲染使用的分析分块。
 *
 * 根据词条的表层文本、假名、注音分段、声调与词性生成假名、罗马字、音高轨迹及注音模式；
 * 不携带独立重音的词性不会附加音高与重音信息。
 *
 * @param word 要转换的词典词条。
 * @param defaultRubyMode 词条未显式指定注音模式时使用的默认模式，默认为 `"center"`。
 * @returns 对应的分析分块。
 */
export function chunkFromWord(
  word: DictionaryWord,
  defaultRubyMode: "center" | "distributed" = "center",
): AnalyzedChunk {
  const reading = word.kana && word.kana !== word.surface ? word.kana : undefined;
  const readingForPitch = word.kana ?? word.surface;
  const segments = normalizeSegments(word.segments);
  const nonAccent = NON_ACCENT_POS.has(word.pos ?? "");
  const explicitTone = word.tone !== undefined || word.accent !== undefined;
  let accent = word.accent;
  let bits = normalizedTone({ tone: word.tone, accent: word.accent }, readingForPitch);
  if (!nonAccent && !explicitTone) {
    const builtIn = builtInAccentForEntry(word.surface, readingForPitch, word.pos);
    if (builtIn !== undefined) accent = builtIn;
  }
  const pitch = nonAccent
    ? undefined
    : bits
      ? parsePitch({ tone: bits }, countMoras(readingForPitch))
      : parsePitch({ accent }, countMoras(readingForPitch));
  const rubyMode = reading
    ? rubyReadingFor(word.surface, reading)
      ? resolveRubyMode(word.surface, reading, word.ruby, segments, defaultRubyMode)
      : undefined
    : undefined;
  return {
    base: word.surface,
    ...(reading ? { kana: reading } : {}),
    ...(word.kana && readingForPitch !== word.surface ? { kana: readingForPitch } : {}),
    ...(rubyMode ? { rubyMode } : {}),
    ...(segments && rubyMode === "aligned" ? { segments } : {}),
    romaji: word.romaji ?? romajiForEntry(word.surface, readingForPitch, word.kind === "phrase" ? "phrase" : "word"),
    ...(pitch ? { pitch } : {}),
    ...(accent !== undefined && !nonAccent ? { accent } : {}),
    ...(pitch && !nonAccent ? { tone: [...pitch.moras, pitch.particle].join("") } : {}),
    ...(word.pos ? { pos: word.pos } : {}),
    ...(word.chinese ? { chinese: word.chinese } : {}),
    ...(word.kind ? { kind: word.kind } : {}),
    ...(word.soundmark ? { soundmark: word.soundmark } : {}),
    joinRomaji: "space",
    dictionary: true,
    source: "word",
  };
}

/**
 * 决定某个标记的罗马字与相邻标记之间使用空格还是直接连接。
 *
 * @param surface 标记的表层文本。
 * @param explicit 显式指定的连接方式；提供时直接采用。
 * @returns 使用空格时为 `"space"`；纯标点标记默认返回 `"none"`。
 */
function tokenJoinRomaji(surface: string, explicit?: "space" | "none"): "space" | "none" {
  if (explicit) return explicit;
  if (isOnlyPunctuation(surface)) return "none";
  return "space";
}

/**
 * 将词典句子中的单个标记转换为分析分块。
 *
 * 标记自身字段优先于关联词条；根据表层、假名、注音分段、声调、词性与标点情况生成分块，
 * 并在缺少罗马字时按假名、ASCII 或标点规则回退。
 *
 * @param token 句子中的词典标记。
 * @param entry 可选的关联词条，用于补全标记缺失的读音、声调与注释信息。
 * @param defaultRubyMode 未显式指定注音模式时使用的默认模式，默认为 `"center"`。
 * @returns 对应的分析分块。
 */
export function chunkFromToken(
  token: DictionaryToken,
  entry?: DictionaryWord,
  defaultRubyMode: "center" | "distributed" = "center",
): AnalyzedChunk {
  const surface = token.surface;
  const rawKana = token.kana ?? entry?.kana;
  const reading = rawKana && rawKana !== surface ? rawKana : undefined;
  const readingForPitch = rawKana ?? surface;
  const segments = normalizeSegments(token.segments ?? entry?.segments);
  const explicitMode = token.ruby ?? entry?.ruby;
  const rubyMode = reading
    ? rubyReadingFor(surface, reading)
      ? resolveRubyMode(surface, reading, explicitMode, segments, defaultRubyMode)
      : undefined
    : undefined;
  const resolvedPos = token.pos ?? entry?.pos;
  const nonAccent = NON_ACCENT_POS.has(resolvedPos ?? "");
  const explicitTone = token.tone ?? entry?.tone;
  const explicitAccent = token.accent ?? entry?.accent;
  let accent = explicitAccent;
  const bits = normalizedTone({ tone: explicitTone, accent: explicitAccent }, readingForPitch);
  if (!nonAccent && explicitTone === undefined && explicitAccent === undefined) {
    const builtIn = builtInAccentForEntry(surface, rawKana ?? surface, resolvedPos);
    if (builtIn !== undefined) accent = builtIn;
  }
  const pitch = nonAccent
    ? undefined
    : bits
      ? parsePitch({ tone: bits }, countMoras(readingForPitch))
      : parsePitch({ accent }, countMoras(readingForPitch));
  let fallbackRomaji: string;
  if (rawKana) fallbackRomaji = romajiForEntry(surface, rawKana, "token");
  else if (isAsciiText(surface)) fallbackRomaji = surface;
  else if (isOnlyPunctuation(surface)) fallbackRomaji = Array.from(surface).map(punctuationToRomaji).join("");
  else fallbackRomaji = "";
  return {
    base: surface,
    ...(reading ? { kana: reading } : {}),
    ...(rawKana && readingForPitch !== surface ? { kana: readingForPitch } : {}),
    ...(rubyMode ? { rubyMode } : {}),
    ...(segments && rubyMode === "aligned" ? { segments } : {}),
    romaji: token.romaji ?? entry?.romaji ?? fallbackRomaji,
    ...(pitch ? { pitch } : {}),
    ...(accent !== undefined && !nonAccent ? { accent } : {}),
    ...(pitch && !nonAccent ? { tone: [...pitch.moras, pitch.particle].join("") } : {}),
    ...(resolvedPos ? { pos: resolvedPos } : {}),
    ...(token.chinese ?? entry?.chinese ? { chinese: token.chinese ?? entry?.chinese } : {}),
    joinRomaji: tokenJoinRomaji(surface, token.joinRomaji),
    dictionary: true,
    source: "sentence",
  };
}

/* -------------------------------------------------------------------------- */
/* 罗马字与聚合辅助函数                                                       */
/* -------------------------------------------------------------------------- */

/**
 * 将多个分析分块的罗马字按连接规则拼接为整段罗马字。
 *
 * 空白和换行分块会产生空格，标点前多余空格会被清理；连续的原始假名片段会合并后统一转换。
 *
 * @param chunks 要拼接的分析分块数组。
 * @returns 拼接并清理后的罗马字字符串。
 */
export function joinChunksRomaji(chunks: AnalyzedChunk[]): string {
  let out = "";
  let pendingSpace = false;
  let rawKanaRun = "";
  /** 追加一段罗马字并在需要时补入前导空格，随后清除待补空格标记。 */
  const appendPiece = (piece: string, joinSpace: boolean): void => {
    if (!piece) return;
    if (out && (pendingSpace || joinSpace)) out += " ";
    out += piece;
    pendingSpace = false;
  };
  /** 将暂存的原始假名连续段统一转换为罗马字并追加输出。 */
  const flushRawKana = (): void => {
    if (!rawKanaRun) return;
    appendPiece(kanaToRomaji(rawKanaRun), false);
    rawKanaRun = "";
  };
  for (const chunk of chunks) {
    if (chunk.source === "space" || chunk.source === "newline") {
      flushRawKana();
      if (out) pendingSpace = true;
      continue;
    }
    if (chunk.source === "kana" && chunk.joinRomaji === "none" && !chunk.pitch) {
      rawKanaRun += chunk.kana ?? chunk.base;
      continue;
    }
    flushRawKana();
    if (!chunk.romaji) continue;
    appendPiece(chunk.romaji, chunk.joinRomaji === "space");
  }
  flushRawKana();
  return out.replace(/\s+([,.;:!?])/g, "$1").trim();
}

/**
 * 将分析分块按顺序聚合为假名读音，跳过空白与换行分块。
 *
 * @param chunks 要聚合的分析分块数组。
 * @returns 按分块顺序拼接得到的假名文本。
 */
function aggregateKana(chunks: AnalyzedChunk[]): string {
  let kana = "";
  for (const chunk of chunks) {
    if (chunk.source === "space" || chunk.source === "newline") continue;
    if (chunk.kana) kana += chunk.kana;
    else if (chunk.source === "punctuation" || chunk.source === "unknown") kana += chunk.base;
    else if (chunk.source === "kana") kana += chunk.base;
    else if (chunk.source === "ascii") kana += chunk.base;
    else kana += chunk.kana ?? chunk.base;
  }
  return kana;
}

/* -------------------------------------------------------------------------- */
/* 句子级音高轨迹                                                             */
/* -------------------------------------------------------------------------- */

/**
 * 获取音高曲线中最后一个摩拉的高低位；不存在摩拉时回退到助词位。
 *
 * @param pitch 要读取的音高曲线。
 * @returns 最后一个摩拉的位值或助词位。
 */
function lastMoraTone(pitch: PitchData): number {
  return pitch.moras[pitch.moras.length - 1] ?? pitch.particle;
}

/**
 * 为指定摩拉数生成所有摩拉和助词均为同一位值的音高曲线。
 *
 * @param moraCount 摩拉数量。
 * @param tone 每个摩拉和助词统一采用的位值。
 * @returns 均匀位值的音高曲线；摩拉数不为正时返回 `undefined`。
 */
function uniformPitch(moraCount: number, tone: number): PitchData | undefined {
  if (moraCount <= 0) return undefined;
  const moras = Array.from({ length: moraCount }, () => tone);
  return { moras, particle: tone, accent: 0, rawTone: [...moras, tone].join("") };
}

/**
 * 判断分析分块是否构成句子边界。
 *
 * 标点不视为边界；带假名读音或音调的词条即使表层为 ASCII，也按日语词参与重音短语。
 * 无读音和音调的空白、换行、ASCII、未知片段或不含日文文字的分块视为边界。
 *
 * @param chunk 要判断的分析分块。
 * @returns 构成句子边界时返回 `true`，否则返回 `false`。
 */
function isSentenceBoundary(chunk: AnalyzedChunk): boolean {
  if (isPunctuationChunk(chunk)) return false;
  if (chunk.source === "space" || chunk.source === "newline") return true;
  if (chunk.kana || chunk.pitch || chunk.accent !== undefined) return false;
  if (
    chunk.source === "ascii" ||
    chunk.unknown
  ) {
    return true;
  }
  return !hasJapaneseScript(chunk.base);
}

/**
 * 判断分析分块是否应视为标点分块。
 *
 * @param chunk 要判断的分析分块。
 * @returns 是标点分块时返回 `true`，否则返回 `false`。
 */
function isPunctuationChunk(chunk: AnalyzedChunk): boolean {
  if (chunk.source === "punctuation") return true;
  if (chunk.pos === "标点") return true;
  return !hasJapaneseScript(chunk.base) && isPunctuationOnly(chunk.base);
}

/**
 * 判断分析分块是否属于功能词，需延续前一个重音短语的声调。
 *
 * 显式携带词汇音高的分块不视为功能词；标点词性、非重音词性以及尚未标注声调的原始假名分块
 * 视为功能词。
 *
 * @param chunk 要判断的分析分块。
 * @returns 属于功能词时返回 `true`，否则返回 `false`。
 */
function isFunctionChunk(chunk: AnalyzedChunk): boolean {
  // 显式词汇音高始终开启一个新的重音短语。
  if (chunk.pitch && !chunk.pitchDerived) return false;
  if (NON_ACCENT_POS.has(chunk.pos ?? "")) return true;
  // 分词器初始化之前，原始假名片段没有词性；
  // 应将其视为续接内容，而非臆造重音。
  if (!chunk.pitch && !chunk.accent && chunk.tone === undefined && chunk.source === "kana") return true;
  return false;
}

/**
 * 填充完整的句子级音高轨迹。
 *
 * 实词保留其词汇重音。助词、助动词、接尾词及其他功能词标记延续前一个
 * 词的助词声调，因此也会被赋予音高。完整的“词+助词”短语曲线仍记录在
 * 短语组成员上（供调用方参考）；数字模式的徽标则按词标注，使用词自身的
 * 音调曲线，助词、助动词等推导音高的功能词不单独显示徽标。
 *
 * 该函数是幂等的：已携带句子元数据的分块会原样返回。
 *
 * @param input 待补全音高轨迹的分析分块数组。
 * @returns 补全句子级音高分组信息后的分析分块数组；已携带句子元数据时原样返回。
 */
export function assignSentencePitch(input: AnalyzedChunk[]): AnalyzedChunk[] {
  if (!input.length) return input;
  if (input.some((chunk) => chunk.pitchGroupEnd !== undefined || chunk.pitchPreviousTone !== undefined)) {
    return input;
  }
  const japaneseCount = input.filter((chunk) => !isSentenceBoundary(chunk)).length;
  if (japaneseCount < 2) return input;

  const chunks: AnalyzedChunk[] = input.map((chunk) => ({ ...chunk }));
  interface AccentGroup {
    contentIndex: number;
    contentPitch: PitchData;
    lastIndex: number;
  }
  let group: AccentGroup | null = null;
  let previousTone: number | undefined;

  /** 结束当前重音短语，为组内成员写入共享音高曲线并标记短语末尾。 */
  const finalize = (): void => {
    if (!group) return;
    for (let index = group.contentIndex; index <= group.lastIndex; index++) {
      const member = chunks[index]!;
      if (!isSentenceBoundary(member)) member.pitchGroup = group.contentPitch;
    }
    chunks[group.lastIndex]!.pitchGroupEnd = true;
    group = null;
  };

  for (let index = 0; index < chunks.length; index++) {
    const chunk = chunks[index]!;
    if (isPunctuationChunk(chunk)) {
      // 标点虽不属于任何重音短语，仍是可视行轨迹的一部分。
      // 保持 previousTone 不变，使后续词从符号前的真实词继续。
      chunk.pitchBridge = true;
      if (previousTone !== undefined) {
        const bridgePitch = uniformPitch(Math.max(1, countMoras(chunk.base)), previousTone);
        if (bridgePitch) {
          chunk.pitch = bridgePitch;
          chunk.pitchDerived = true;
          chunk.pitchPreviousTone = previousTone;
        }
      }
      continue;
    }
    if (isSentenceBoundary(chunk)) {
      finalize();
      previousTone = undefined;
      continue;
    }
    const reading = chunk.kana ?? chunk.base;
    const moras = countMoras(reading);

    if (!isFunctionChunk(chunk)) {
      finalize();
      let pitch = chunk.pitch;
      if (!pitch && (chunk.accent !== undefined || chunk.tone !== undefined)) {
        pitch = parsePitch({ accent: chunk.accent, tone: chunk.tone }, moras);
        if (pitch) chunk.pitch = pitch;
      }
      if (!pitch) {
        // 内置音调查找未命中时不臆造平板型；保留 IPADIC 的读音与分词结果。
        finalize();
        previousTone = undefined;
        continue;
      }
      if (previousTone !== undefined) chunk.pitchPreviousTone = previousTone;
      chunk.pitchGroupEnd = false;
      group = { contentIndex: index, contentPitch: pitch, lastIndex: index };
      previousTone = lastMoraTone(pitch);
      continue;
    }

    // 功能词标记：只在前方存在音调时延续音高；否则不凭空生成声调。
    const continuationTone = group ? group.contentPitch.particle : previousTone;
    if (continuationTone === undefined) continue;
    const localPitch = uniformPitch(moras, continuationTone);
    if (localPitch) {
      chunk.pitch = localPitch;
      chunk.pitchDerived = true;
    }
    if (previousTone !== undefined) chunk.pitchPreviousTone = previousTone;
    if (group) {
      chunk.pitchGroupEnd = false;
      group.lastIndex = index;
    } else if (localPitch) {
      // 句首助词 / 孤立的功能词标记。
      chunk.pitchGroupEnd = false;
      group = { contentIndex: index, contentPitch: localPitch, lastIndex: index };
    }
    previousTone = localPitch ? lastMoraTone(localPitch) : previousTone;
  }
  finalize();
  return chunks;
}

/* -------------------------------------------------------------------------- */
/* 完整词典 / 分词器分析                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 将文本中的空白字符转换为空白或换行分块，并忽略回车符。
 *
 * 连续的普通空白字符会合并到同一个空白分块中。
 *
 * @param text 要转换的空白文本。
 * @returns 按出现顺序排列的空白与换行分析分块数组。
 */
function whitespaceChunks(text: string): AnalyzedChunk[] {
  const chunks: AnalyzedChunk[] = [];
  for (const char of Array.from(text)) {
    if (char === "\r") continue;
    if (char === "\n") {
      chunks.push({
        base: "\n",
        romaji: "",
        joinRomaji: "none",
        dictionary: false,
        source: "newline",
        breakable: true,
      });
    } else if (/\s/.test(char)) {
      const previous = chunks[chunks.length - 1];
      if (previous && previous.source === "space") previous.base += char;
      else {
        chunks.push({
          base: char,
          romaji: "",
          joinRomaji: "none",
          dictionary: false,
          source: "space",
          breakable: true,
        });
      }
    }
  }
  return chunks;
}

/**
 * 为标点文本创建不可断行的标点分析分块。
 *
 * @param text 标点文本。
 * @returns 携带罗马字标点映射的标点分块。
 */
function punctuationChunk(text: string): AnalyzedChunk {
  return {
    base: text,
    romaji: Array.from(text).map(punctuationToRomaji).join(""),
    joinRomaji: "none",
    dictionary: false,
    source: "punctuation",
    breakable: false,
  };
}

/**
 * 为可打印 ASCII 文本创建可断行的分析分块。
 *
 * @param text ASCII 文本。
 * @returns 罗马字与表层相同的 ASCII 分块。
 */
function asciiChunk(text: string): AnalyzedChunk {
  return {
    base: text,
    romaji: text,
    joinRomaji: "space",
    dictionary: false,
    source: "ascii",
    breakable: true,
  };
}

/**
 * 将单个 kuromoji 标记转换为分析分块，补充读音、注音分段、词性及未知汉字标记。
 *
 * 空白与标点/ASCII 文本会转换为对应类型的专用分块；纯假名文本直接沿用表层作为读音；
 * 汉字在缺少标记读音时保留表层文本，不猜测读音。
 *
 * @param token 要转换的 kuromoji 标记。
 * @param defaultRubyMode 未显式确定时采用的默认注音模式。
 * @param builtInAccent 从内嵌音调数据或助动词结合规则得到的音调型。
 * @returns 对应的分析分块数组；表层为空时返回空数组。
 */
function chunkFromKuromojiToken(
  token: JapaneseToken,
  defaultRubyMode: "center" | "distributed",
  builtInAccent?: number,
): AnalyzedChunk[] {
  const surface = token.surface_form ?? "";
  if (!surface) return [];
  if (/^[\s　]+$/.test(surface)) return whitespaceChunks(surface);
  if (!hasJapaneseScript(surface)) {
    if (isAsciiText(surface) && !isPunctuationOnly(surface)) return [asciiChunk(surface)];
    const lexicalReading = token.reading && token.reading !== surface && /[\p{L}\p{N}]/u.test(surface);
    if (!lexicalReading) return [punctuationChunk(surface)];
  }

  const mappedPos = mapTokenPos(token);
  let reading = token.reading ? toHiragana(token.reading) : "";
  if (isKanaText(surface)) reading = surface;
  if (!reading) {
    reading = surface;
  }
  const nonAccent = NON_ACCENT_POS.has(mappedPos ?? "");
  const hasRuby = containsKanji(surface) && reading !== surface && !nonAccent;
  const segments = hasRuby ? alignAuto(surface, reading) : undefined;
  const rubyMode = hasRuby
    ? segments && segments.length > 1
      ? "aligned"
      : segments?.[0]?.rubyMode === "distributed" && segments.length === 1
        ? "distributed"
        : defaultRubyMode
    : undefined;
  const isUnknown = containsKanji(surface) && (!token.reading || reading === surface);
  const romaji = nonAccent && (surface === "は" || surface === "へ" || surface === "を")
    ? romajiForEntry(surface, reading, "token")
    : romajiForEntry(surface, reading, "token");
  const moraCount = countMoras(reading);
  const accent =
    !nonAccent && builtInAccent !== undefined && builtInAccent >= 0 && builtInAccent <= moraCount
      ? builtInAccent
      : undefined;
  const pitch = accent !== undefined ? parsePitch({ accent }, moraCount) : undefined;
  return [
    {
      base: surface,
      ...(reading && reading !== surface ? { kana: reading } : {}),
      ...(rubyMode ? { rubyMode } : {}),
      ...(segments && rubyMode === "aligned" ? { segments } : {}),
      ...(segments && rubyMode === "distributed" && reading !== surface ? { kana: reading } : {}),
      romaji,
      ...(pitch ? { pitch } : {}),
      ...(accent !== undefined ? { accent } : {}),
      ...(pitch ? { tone: [...pitch.moras, pitch.particle].join("") } : {}),
      ...(mappedPos ? { pos: mappedPos } : {}),
      ...(isUnknown ? { unknown: true } : {}),
      joinRomaji: "space",
      dictionary: true,
      source: "word",
    },
  ];
}

/**
 * 将有活用的实词与其从属助动词标记合并
 * （行き + まし + た → 行きました）。若不合并，罗马字会被拆成
 * “iki mashi ta”，该动词也不会被识别为一个词。
 *
 * @param tokens kuromoji 输出的完整标记数组。
 * @param start 起始标记在数组中的索引。
 * @returns 合并后的标记以及被并入的标记数量；无需合并时返回原始标记和数量 1。
 */
function mergeAuxiliaryTokens(
  tokens: JapaneseToken[],
  start: number,
): { token: JapaneseToken; count: number } {
  const first = tokens[start]!;
  const inflectable = first.pos === "動詞" || first.pos === "形容詞";
  if (!inflectable) return { token: first, count: 1 };
  let count = 1;
  let surface = first.surface_form ?? "";
  let reading = first.reading ?? "";
  let pronunciation = first.pronunciation ?? "";
  let next = tokens[start + 1];
  while (next && next.pos === "助動詞") {
    surface += next.surface_form ?? "";
    reading += next.reading ?? next.surface_form ?? "";
    pronunciation += next.pronunciation ?? next.surface_form ?? "";
    count += 1;
    next = tokens[start + count];
  }
  if (count === 1) return { token: first, count: 1 };
  return {
    token: {
      ...first,
      surface_form: surface,
      reading,
      pronunciation,
    },
    count,
  };
}

/**
 * 在完整的 IPADIC 分词器基础上，按最长匹配提取词典词条，再对剩余文本进行分词。
 * 词典覆盖项不需要与 IPADIC 的标记边界对齐，因此可识别 IPADIC 未收录的网络词；
 * 短语条目仅用于整段文本精确匹配，不会在较长句子中覆盖普通文本。
 *
 * @param text 要分词的日语文本。
 * @param dictionary 提供词条覆盖与整句映射的有效词典数据。
 * @param options 已解析的分词相关选项，包含是否启用分词器及默认注音模式。
 * @returns 分块结果与去重后的未知汉字列表；分词器未启用或不可用时返回 `null`。
 */
function tokenizeWithDictionary(
  text: string,
  dictionary: DictionaryData,
  options: Required<Pick<AnalyzeOptions, "useTokenizer" | "defaultRubyMode" | "useSentences">>,
): { chunks: AnalyzedChunk[]; unknownKanji: string[] } | null {
  if (!options.useTokenizer) return null;
  if (!hasJapaneseTokenizer()) return null;
  const index = getIndex(dictionary);
  const chars = Array.from(text);
  const chunks: AnalyzedChunk[] = [];
  let position = 0;
  let gapStart = 0;
  let tokenizerUnavailable = false;

  /**
   * 选取用于维持邻接句法语境的占位词；占位词只用于分词，不会进入结果。
   *
   * @param word 紧邻该片段的词典词条。
   * @returns 用作语境的占位词，未提供时为 `undefined`。
   */
  const contextPlaceholder = (word: DictionaryWord | undefined): string | undefined => {
    if (!word) return undefined;
    if (word.pos === "动词" || word.pos === "動詞") return "行く";
    if (word.pos === "形容词" || word.pos === "形容詞") return "高い";
    return "龘";
  };

  /**
   * 将一段不含词典覆盖项的原文交给 IPADIC 分词并追加分块。
   *
   * 在片段两端加入紧邻覆盖词的语境占位，避免孤立助词被误判为名词或连词。
   *
   * @param gap 待分词的原文片段。
   * @param previousWord 前一个紧邻的覆盖词。
   * @param nextWord 后一个紧邻的覆盖词。
   */
  const appendIpadicGap = (
    gap: string,
    previousWord?: DictionaryWord,
    nextWord?: DictionaryWord,
  ): void => {
    if (!gap) return;
    let tokens = tokenizeJapanese(gap);
    if (!tokens) {
      tokenizerUnavailable = true;
      return;
    }
    const prefix = contextPlaceholder(previousWord);
    const suffix = contextPlaceholder(nextWord);
    if (prefix || suffix) {
      const padded = tokenizeJapanese(`${prefix ?? ""}${gap}${suffix ?? ""}`);
      if (padded) {
        let start = 0;
        let end = padded.length;
        let valid = true;
        if (prefix) {
          if (padded[start]?.surface_form === prefix) start += 1;
          else valid = false;
        }
        if (suffix) {
          if (padded[end - 1]?.surface_form === suffix) end -= 1;
          else valid = false;
        }
        if (valid) tokens = padded.slice(start, end);
      }
    }
    let tokenIndex = 0;
    while (tokenIndex < tokens.length) {
      const token = tokens[tokenIndex]!;
      if (!token.surface_form) {
        tokenIndex += 1;
        continue;
      }
      const merged = mergeAuxiliaryTokens(tokens, tokenIndex);
      const builtInAccent = builtInAccentForTokenSequence(tokens, tokenIndex, merged.count);
      chunks.push(...chunkFromKuromojiToken(merged.token, options.defaultRubyMode, builtInAccent));
      tokenIndex += merged.count;
    }
  };

  let previousExtra: DictionaryWord | undefined;
  while (position < chars.length) {
    const candidates = index.byFirstChar.get(chars[position]!);
    let match: { chars: string[]; word: DictionaryWord } | undefined;
    if (candidates) {
      for (const candidate of candidates) {
        if (position + candidate.chars.length > chars.length) continue;
        let equal = true;
        for (let offset = 0; offset < candidate.chars.length; offset++) {
          if (chars[position + offset] !== candidate.chars[offset]) {
            equal = false;
            break;
          }
        }
        if (equal) {
          match = candidate;
          break;
        }
      }
    }
    if (!match) {
      position += 1;
      continue;
    }
    appendIpadicGap(chars.slice(gapStart, position).join(""), previousExtra, match.word);
    if (tokenizerUnavailable) return null;
    chunks.push(chunkFromWord(match.word, options.defaultRubyMode));
    previousExtra = match.word;
    position += match.chars.length;
    gapStart = position;
  }
  appendIpadicGap(chars.slice(gapStart).join(""), previousExtra);
  if (tokenizerUnavailable) return null;
  const unknownKanji: string[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    if (chunk.unknown && !seen.has(chunk.base)) {
      seen.add(chunk.base);
      unknownKanji.push(chunk.base);
    }
  }
  return { chunks, unknownKanji };
}

/* -------------------------------------------------------------------------- */
/* 回退分词（分词器初始化前，或 useTokenizer: false）                           */
/* -------------------------------------------------------------------------- */

/**
 * 判断字符是否为既非假名也非汉字的字母或数字字符。
 *
 * @param char 要判断的字符。
 * @returns 属于字母或数字且不是假名、汉字时返回 `true`，否则返回 `false`。
 */
function asciiLikeTest(char: string): boolean {
  return !isKanaChar(char) && !isKanjiChar(char) && /[\p{L}\p{N}]/u.test(char);
}

/**
 * 在分词器不可用或禁用词典时，使用动态规划按最小代价切分文本。
 *
 * 候选片段包括词典词条、假名摩拉、字母数字串、推测读音的汉字、标点以及空白/换行；
 * 同一位置优先选择累计代价更低的切分方案。
 *
 * @param text 要切分的文本。
 * @param dictionary 提供可用词条及首字候选的词典。
 * @param options 包含是否使用词典及默认注音模式的解析后选项。
 * @returns 切分得到的分块数组与去重后的未知汉字列表。
 */
function tokenizeFallback(
  text: string,
  dictionary: DictionaryData,
  options: Required<Pick<AnalyzeOptions, "useDictionary" | "useTokenizer" | "defaultRubyMode">>,
): { chunks: AnalyzedChunk[]; unknownKanji: string[] } {
  const chars = Array.from(text);
  const count = chars.length;
  const indexData = getIndex(dictionary);
  const useDictionary = options.useDictionary;
  interface Choice {
    length: number;
    chunks: AnalyzedChunk[];
  }
  const costs = new Array<number>(count + 1).fill(Number.POSITIVE_INFINITY);
  const choices = new Array<Choice | null>(count).fill(null);
  costs[count] = 0;

  for (let index = count - 1; index >= 0; index--) {
    const char = chars[index]!;
    /** 尝试以给定代价更新当前位置的最优切分选择，仅接受更小的累计代价。 */
    const consider = (length: number, chunks: AnalyzedChunk[], cost: number): void => {
      const next = index + length;
      if (length <= 0 || next > count) return;
      const total = cost + costs[next]!;
      if (total < costs[index]! - 1e-9) {
        costs[index] = total;
        choices[index] = { length, chunks };
      }
    };
    if (char === "\r") {
      consider(1, [], 0);
      continue;
    }
    if (char === "\n") {
      consider(1, whitespaceChunks("\n"), 0.1);
      continue;
    }
    if (/\s/.test(char)) {
      let end = index + 1;
      while (end < count && /\s/.test(chars[end]!) && chars[end] !== "\n" && chars[end] !== "\r") end++;
      consider(end - index, whitespaceChunks(chars.slice(index, end).join("")), 0.15);
      continue;
    }
    if (useDictionary) {
      const candidates = indexData.byFirstChar.get(char);
      if (candidates) {
        for (const candidate of candidates) {
          if (index + candidate.chars.length > count) continue;
          let matched = true;
          for (let offset = 0; offset < candidate.chars.length; offset++) {
            if (chars[index + offset] !== candidate.chars[offset]) {
              matched = false;
              break;
            }
          }
          if (matched) consider(candidate.chars.length, [chunkFromWord(candidate.word, options.defaultRubyMode)], 1);
        }
      }
    }
    if (isKanaChar(char)) {
      let length = 1;
      if (
        index + 1 < count &&
        SMALL_KANA.has(chars[index + 1]!) &&
        char !== "っ" &&
        char !== "ん" &&
        char !== "ー"
      ) {
        length = 2;
      }
      const mora = chars.slice(index, index + length).join("");
      consider(
        length,
        [
          {
            base: mora,
            romaji: kanaToRomaji(mora),
            joinRomaji: "none",
            dictionary: false,
            source: "kana",
            breakable: true,
          },
        ],
        2.2,
      );
      continue;
    }
    if (asciiLikeTest(char)) {
      let end = index + 1;
      while (end < count && asciiLikeTest(chars[end]!)) end++;
      const run = chars.slice(index, end).join("");
      consider(end - index, [asciiChunk(run)], 1.1);
      continue;
    }
    if (isKanjiChar(char)) {
      consider(
        1,
        [
          {
            base: char,
            romaji: "",
            joinRomaji: "none",
            dictionary: false,
            source: "unknown",
            unknown: true,
            breakable: true,
          },
        ],
        3.4,
      );
      continue;
    }
    consider(1, [punctuationChunk(char)], 0.4);
  }

  const chunks: AnalyzedChunk[] = [];
  let position = 0;
  while (position < count) {
    const choice = choices[position];
    if (!choice) {
      chunks.push(punctuationChunk(chars[position]!));
      position += 1;
      continue;
    }
    chunks.push(...choice.chunks);
    position += choice.length;
  }
  const unknownKanji: string[] = [];
  const seenUnknown = new Set<string>();
  for (const chunk of chunks) {
    if (chunk.unknown && !seenUnknown.has(chunk.base)) {
      seenUnknown.add(chunk.base);
      unknownKanji.push(chunk.base);
    }
  }
  return { chunks, unknownKanji };
}

/* -------------------------------------------------------------------------- */
/* 句子解析与公共入口                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 将带有完整标记列表的词典句子转换为分析分块。
 *
 * 仅当句子提供非空标记且各标记表层拼接后与整句表层一致时才转换；否则返回 `null`。
 *
 * @param sentence 词典中的整句记录。
 * @param dictionary 用于补充标记关联词条的词典数据。
 * @param defaultRubyMode 未显式指定注音模式时使用的默认模式。
 * @returns 转换后的分析分块数组；句子标记无效或不完整时返回 `null`。
 */
function sentenceChunks(
  sentence: DictionarySentence,
  dictionary: DictionaryData,
  defaultRubyMode: "center" | "distributed",
): AnalyzedChunk[] | null {
  if (!sentence.tokens || sentence.tokens.length === 0) return null;
  const indexData = getIndex(dictionary);
  let concatenated = "";
  for (const token of sentence.tokens) {
    if (!token || typeof token.surface !== "string" || token.surface.length === 0) return null;
    concatenated += token.surface;
  }
  if (concatenated !== sentence.surface) return null;
  const chunks = sentence.tokens.map((token) =>
    chunkFromToken(token, indexData.wordMap.get(token.surface), defaultRubyMode),
  );
  return chunks;
}

/**
 * 尝试按完整文本精确匹配单个词典词条，并转换为单个分析分块。
 *
 * 短语条目同样仅在输入与词条表层完全相等时命中。
 *
 * @param text 完整输入文本。
 * @param dictionary 要查询的词典。
 * @param options 已解析的选项，用于读取默认注音模式。
 * @returns 仅含一个分块的数组；未精确命中时返回 `null`。
 */
function exactEntryForText(
  text: string,
  dictionary: DictionaryData,
  options: Required<Pick<AnalyzeOptions, "useTokenizer" | "defaultRubyMode" | "useSentences">>,
): AnalyzedChunk[] | null {
  const index = getIndex(dictionary);
  const word = index.wordMap.get(text);
  if (!word || !word.surface || word.surface !== text) return null;
  // 仅单条目精确匹配使用此快速路径。多标记词交由分词器处理，
  // 以保持周边形态分析的一致性。
  if (word.kind === "phrase") return [chunkFromWord(word, options.defaultRubyMode)];
  // 精确词匹配是安全的，并可保留自定义词典中的 soundmark/音高。
  return [chunkFromWord(word, options.defaultRubyMode)];
}

/**
 * 使用完整的 IPADIC 形态分析、内置现代词补充表，以及调用方词典提供的覆盖项
 * （soundmark/读音/声调）与精确的短语/句子映射表分析日语文本。每个实词标记都携带
 * 假名和罗马字；未知汉字会被明确报告。
 *
 * @param text 要分析的日语文本。
 * @param options 可选的分析选项；省略或传入 `undefined` 时使用默认选项。
 * @returns 包含假名、罗马字、分块、来源与未知汉字列表的分析结果。
 */
function analyzeImpl(text: string, options: AnalyzeOptions = {}): AnalyzedText {
  const customDictionary = options.dictionary;
  const dictionary = effectiveDictionaryFor(customDictionary);
  const resolved = {
    useDictionary: options.useDictionary !== false,
    useSentences: options.useSentences !== false,
    useTokenizer: options.useTokenizer !== false,
    defaultRubyMode: options.defaultRubyMode ?? ("center" as const),
  };

  if (resolved.useDictionary && resolved.useSentences) {
    const index = getIndex(dictionary);
    const sentence = index.sentenceMap.get(text);
    if (sentence) {
      // 当整个输入等于短语映射时，会将其显示为一个带注释的表达。
      // 因此 今日は 单独出现时读作 こんにちは，
      // 而 今日はいい天気… 在句内仍读作 きょうは…。
      if (sentence.tags?.includes("phrase")) {
        const phraseWord = index.wordMap.get(text);
        if (phraseWord && phraseWord.kind === "phrase") {
          const phraseChunk = [chunkFromWord(phraseWord, resolved.defaultRubyMode)];
          return {
            text,
            kana: aggregateKana(phraseChunk),
            romaji: joinChunksRomaji(phraseChunk),
            chunks: phraseChunk,
            source: "sentence",
            unknownKanji: [],
            sentence,
          };
        }
      }
      let chunks = sentenceChunks(sentence, dictionary, resolved.defaultRubyMode);
      if (!chunks) {
        const tokenized = tokenizeWithDictionary(text, dictionary, resolved);
        chunks = tokenized?.chunks ?? tokenizeFallback(text, dictionary, resolved).chunks;
      }
      chunks = assignSentencePitch(chunks);
      return {
        text,
        kana: sentence.kana || aggregateKana(chunks),
        romaji:
          sentence.romaji && sentence.tokens && sentence.tokens.length > 0
            ? sentence.tokens.length > 0 && sentence.tags?.includes("curated")
              ? sentence.romaji
              : sentence.romaji
            : joinChunksRomaji(chunks) || sentence.romaji,
        chunks,
        source: "sentence",
        unknownKanji: [],
        sentence,
      };
    }
    // 从默认词典或自定义词典条目中查找完整的精确短语/词。
    // 短语有意仅在完整输入与其相等时才会被采用。
    const exact = exactEntryForText(text, dictionary, resolved);
    if (exact) {
      return {
        text,
        kana: aggregateKana(exact),
        romaji: joinChunksRomaji(exact),
        chunks: exact,
        source: "dictionary",
        unknownKanji: exact.filter((chunk) => chunk.unknown).map((chunk) => chunk.base),
      };
    }
  }

  let chunks: AnalyzedChunk[];
  let unknownKanji: string[];
  if (resolved.useDictionary) {
    const tokenized = tokenizeWithDictionary(text, dictionary, resolved);
    if (tokenized) {
      chunks = tokenized.chunks;
      unknownKanji = tokenized.unknownKanji;
    } else {
      const fallback = tokenizeFallback(text, dictionary, resolved);
      chunks = fallback.chunks;
      unknownKanji = fallback.unknownKanji;
    }
  } else {
    const fallback = tokenizeFallback(text, { ...dictionary, words: [] }, resolved);
    chunks = fallback.chunks;
    unknownKanji = fallback.unknownKanji;
  }
  if (resolved.useDictionary) chunks = assignSentencePitch(chunks);
  const hasDictionary = chunks.some((chunk) => chunk.dictionary);
  const hasRaw = chunks.some(
    (chunk) => !chunk.dictionary && chunk.source !== "space" && chunk.source !== "newline",
  );
  return {
    text,
    kana: aggregateKana(chunks),
    romaji: joinChunksRomaji(chunks),
    chunks,
    source: hasDictionary && hasRaw ? "mixed" : hasDictionary ? "dictionary" : "raw",
    unknownKanji,
  };
}

/**
 * 词典对象实参的 JSON Schema 匹配器。用于区分 `analyze(文本, 词典)` 与
 * `analyze(文本, 选项)` 两种重载；选项重载由 `Object` 匹配器接收。
 */
const dictionaryDataSchema = new JSONSchema({
  type: "object",
  required: ["words", "sentences"],
  properties: {
    words: { type: "array" },
    sentences: { type: "array" },
  },
  additionalProperties: true,
});

/** 分析选项的 JSON Schema 匹配器；排除形如词典的实参，避免与词典重载歧义。 */
const analyzeOptionsSchema = new JSONSchema({
  type: "object",
  not: {
    required: ["words", "sentences"],
  },
  additionalProperties: true,
});

/** 日语文本分析函数的重载定义。 */
export interface Analyze {
  /**
   * 使用 IPADIC 分词器与内置现代词补充表分析日语文本；未传入词典时仍附带内置音调，但不附带中文释义。
   *
   * @param text 要分析的日语文本。
   * @returns 包含假名、罗马音、分块和未知汉字列表的分析结果。
   */
  (text: string): AnalyzedText;
  /**
   * 使用显式分析选项分析日语文本。
   *
   * @param text 要分析的日语文本。
   * @param options 分析选项，例如是否使用句子映射、是否使用分词器。
   * @returns 分析结果。
   */
  (text: string, options: AnalyzeOptions | undefined): AnalyzedText;
  /**
   * 直接传入自定义词典分析日语文本，等价于 `{ dictionary }`。
   *
   * @param text 要分析的日语文本。
   * @param dictionary 自定义词典数据。
   * @returns 分析结果。
   */
  (text: string, dictionary: DictionaryData): AnalyzedText;
}

/**
 * 分析日语文本。支持三种重载：仅文本、文本加选项、文本加词典。
 * 词典重载通过 JSON Schema 匹配器与选项重载区分，非法实参会得到中文重载错误。
 *
 * @param text 要分析的日语文本。
 * @param options 分析选项；仅用于 `(text, options)` 重载，省略或传入 `undefined` 时使用默认选项。
 * @param dictionary 自定义词典；仅用于 `(text, dictionary)` 重载，等价于 `{ dictionary }`。
 * @returns 包含假名、罗马字、分块、来源与未知汉字列表的分析结果。
 * @throws {Error} 实参不匹配任何重载签名时，由 `@jyostudio/overload` 抛出重载匹配错误。
 */
export const analyze: Analyze = overload()
  // 重载 1：仅传入文本，使用默认选项与空词典。
  .add([String], (text) => analyzeImpl(String(text), {}))
  // 重载 2：文本加 `undefined`，等价于仅传入文本。
  .add([String, undefined], (text) => analyzeImpl(String(text), {}))
  // 重载 3：文本加词典对象，通过 JSON Schema 识别词典实参。
  .add([String, dictionaryDataSchema], (text, dictionary) =>
    analyzeImpl(String(text), { dictionary: dictionary as DictionaryData }),
  )
  // 重载 4：文本加非词典对象，作为分析选项传入。
  .add([String, analyzeOptionsSchema], (text, options) =>
    analyzeImpl(String(text), (options ?? {}) as AnalyzeOptions),
  )
  .compile() as Analyze;

/**
 * 使用原始假名/罗马字转换构建不带词典的分析结果。
 *
 * @param text 要分析的日语文本。
 * @returns 禁用词典切分后的分析结果。
 */
export function analyzeRaw(text: string): AnalyzedText {
  return analyze(text, { useDictionary: false });
}

/**
 * 克隆分块，并可选地将样式合并到每个分块中。
 *
 * @param chunks 要克隆的分块数组。
 * @param style 可选的新增样式，会覆盖已有样式中的同名属性。
 * @returns 克隆并应用样式后的新分块数组。
 */
export function styleChunks(chunks: AnalyzedChunk[], style?: ChunkStyle): AnalyzedChunk[] {
  return chunks.map((chunk) => {
    const next: AnalyzedChunk = { ...chunk };
    if (style) next.style = { ...(chunk.style ?? {}), ...style };
    if (chunk.style && style) next.style = { ...chunk.style, ...style };
    return next;
  });
}

/**
 * 将分析分块聚合为假名读音字符串。
 *
 * @param chunks 要聚合的分析分块数组。
 * @returns 按分块顺序拼接的假名读音。
 */
export function chunksReading(chunks: AnalyzedChunk[]): string {
  return aggregateKana(chunks);
}

/**
 * 将分析分块聚合为罗马字字符串。
 *
 * @param chunks 要聚合的分析分块数组。
 * @returns 按分块顺序拼接并清理后的罗马字。
 */
export function chunksRomaji(chunks: AnalyzedChunk[]): string {
  return joinChunksRomaji(chunks);
}
