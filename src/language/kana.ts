/** 假名工具：文字转换、摩拉切分与赫本式罗马字（Hepburn）。 */

export const SMALL_KANA = new Set(
  Array.from(
    "ゃゅょャュョぁァぃィぅゥぇェぉォゕヵㇰゖヶㇱㇲㇳㇴㇵㇶㇷㇸㇹㇺㇻㇼㇽㇾゎヮ",
  ),
);

const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆]/u;
const HIRAGANA_RE = /^[\u3041-\u3096\u309d-\u309f]$/u;
const KATAKANA_RE = /^[\u30a1-\u30fa\u30fc-\u30ff]$/u;
const KANA_RE = /^[\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ffー]$/u;

/**
 * 判断单个字符是否为汉字或日文叠字符号（々、〆）。
 *
 * @param char 要检查的字符。
 * @returns 是汉字或日文叠字符号时返回 `true`，否则返回 `false`。
 */
export function isKanjiChar(char: string): boolean {
  return KANJI_RE.test(char);
}

/**
 * 判断文本中是否包含至少一个汉字或日文叠字符号。
 *
 * @param text 要检查的文本。
 * @returns 包含汉字或日文叠字符号时返回 `true`，否则返回 `false`。
 */
export function containsKanji(text: string): boolean {
  return KANJI_RE.test(text);
}

/**
 * 判断单个字符是否为平假名或片假名（含叠字符号与长音符 ー）。
 *
 * @param char 要检查的字符。
 * @returns 是假名字符时返回 `true`，否则返回 `false`。
 */
export function isKanaChar(char: string): boolean {
  return KANA_RE.test(char);
}

/**
 * 判断文本是否非空且每个码点都是假名（含叠字符号与长音符 ー）。
 *
 * @param text 要检查的文本。
 * @returns 所有码点均为假名字符时返回 `true`，否则返回 `false`。
 */
export function isKanaText(text: string): boolean {
  const chars = Array.from(text);
  return chars.length > 0 && chars.every((char) => KANA_RE.test(char));
}

/**
 * 判断单个字符是否为平假名（含平假名叠字符号）。
 *
 * @param char 要检查的字符。
 * @returns 是平假名字符时返回 `true`，否则返回 `false`。
 */
export function isHiraganaChar(char: string): boolean {
  return HIRAGANA_RE.test(char);
}

/**
 * 判断单个字符是否为片假名（含长音符 ー 与片假名叠字符号）。
 *
 * @param char 要检查的字符。
 * @returns 是片假名字符时返回 `true`，否则返回 `false`。
 */
export function isKatakanaChar(char: string): boolean {
  return KATAKANA_RE.test(char);
}

/**
 * 将片假名（包括 ヴ 以及小写 ヵ/ヶ）转换为平假名，其他文本保持不变。
 *
 * @param input 要转换的文本。
 * @returns 转换后的文本，其中片假名字符已替换为对应平假名。
 */
export function toHiragana(input: string): string {
  let out = "";
  for (const char of input) {
    const code = char.codePointAt(0)!;
    if (code >= 0x30a1 && code <= 0x30f6) {
      out += String.fromCodePoint(code - 0x60);
    } else if (char === "ヽ") {
      out += "ゝ";
    } else if (char === "ヾ") {
      out += "ゞ";
    } else if (char === "・") {
      out += "・";
    } else {
      out += char;
    }
  }
  return out;
}

/**
 * 将平假名转换为片假名，其他文本保持不变。
 *
 * @param input 要转换的文本。
 * @returns 转换后的文本，其中平假名字符已替换为对应片假名。
 */
export function toKatakana(input: string): string {
  let out = "";
  for (const char of input) {
    const code = char.codePointAt(0)!;
    if (code >= 0x3041 && code <= 0x3096) {
      out += String.fromCodePoint(code + 0x60);
    } else if (char === "ゝ") {
      out += "ヽ";
    } else if (char === "ゞ") {
      out += "ヾ";
    } else {
      out += char;
    }
  }
  return out;
}

/**
 * 将假名拆分为摩拉单元。小写 ゃ/ゅ/ょ（以及外来词中的小写元音）
 * 会依附于前一个假名；っ、ん 和 ー 各算作一个摩拉。
 *
 * @param kana 要拆分的假名文本。
 * @returns 按出现顺序排列的摩拉字符串数组。
 */
export function splitMoras(kana: string): string[] {
  const moras: string[] = [];
  for (const char of Array.from(kana)) {
    if (SMALL_KANA.has(char) && moras.length > 0) {
      moras[moras.length - 1] += char;
    } else {
      moras.push(char);
    }
  }
  return moras;
}

/**
 * 统计假名文本包含的摩拉数量。
 *
 * @param kana 要统计的假名文本。
 * @returns 按 `splitMoras` 规则拆分后的摩拉数量。
 */
export function countMoras(kana: string): number {
  return splitMoras(kana).length;
}

export interface KanaUnit {
  text: string;
  kind: "mora" | "sokuon" | "hatsuon" | "long" | "other";
  hira: string;
}

/**
 * 将假名先归一化为平假名，再切分为用于罗马字转换的摩拉级单元，
 * 并标记促音、拨音、长音或其他类型。
 *
 * @param kana 要切分的假名文本。
 * @returns 按顺序排列的假名单元数组，其中 `text` 与 `hira` 均为归一化后的平假名文本。
 */
export function segmentKanaUnits(kana: string): KanaUnit[] {
  const chars = Array.from(toHiragana(kana));
  const groups: string[] = [];
  for (const char of chars) {
    if (SMALL_KANA.has(char) && groups.length > 0) {
      const prev = groups[groups.length - 1]!;
      // っ 不接收小写假名；小写假名应附着到前一个普通摩拉。
      if (prev !== "っ" && prev !== "ん" && prev !== "ー") {
        groups[groups.length - 1] = prev + char;
        continue;
      }
    }
    groups.push(char);
  }
  return groups.map((group) => {
    let kind: KanaUnit["kind"] = "mora";
    if (group === "っ") kind = "sokuon";
    else if (group === "ん") kind = "hatsuon";
    else if (group === "ー") kind = "long";
    else if (!Array.from(group).every((char) => KANA_RE.test(char))) kind = "other";
    return { text: group, kind, hira: group };
  });
}

const BASE_ROMAJI: Record<string, string> = {
  あ: "a", い: "i", う: "u", え: "e", お: "o",
  か: "ka", き: "ki", く: "ku", け: "ke", こ: "ko",
  が: "ga", ぎ: "gi", ぐ: "gu", げ: "ge", ご: "go",
  さ: "sa", し: "shi", す: "su", せ: "se", そ: "so",
  ざ: "za", じ: "ji", ず: "zu", ぜ: "ze", ぞ: "zo",
  た: "ta", ち: "chi", つ: "tsu", て: "te", と: "to",
  だ: "da", ぢ: "ji", づ: "zu", で: "de", ど: "do",
  な: "na", に: "ni", ぬ: "nu", ね: "ne", の: "no",
  は: "ha", ひ: "hi", ふ: "fu", へ: "he", ほ: "ho",
  ば: "ba", び: "bi", ぶ: "bu", べ: "be", ぼ: "bo",
  ぱ: "pa", ぴ: "pi", ぷ: "pu", ぺ: "pe", ぽ: "po",
  ま: "ma", み: "mi", む: "mu", め: "me", も: "mo",
  や: "ya", ゆ: "yu", よ: "yo",
  ら: "ra", り: "ri", る: "ru", れ: "re", ろ: "ro",
  わ: "wa", ゐ: "wi", ゑ: "we", を: "o", ん: "n",
  ゔ: "vu", ゕ: "ka", ゖ: "ke",
  ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o",
  ゃ: "ya", ゅ: "yu", ょ: "yo", ゎ: "wa",
  "、": ",", "。": ".", "，": ",", "．": ".", "！": "!", "？": "?",
};

const YOON: Record<string, string> = {
  き: "ky", ぎ: "gy", し: "sh", じ: "j", ち: "ch", ぢ: "j",
  に: "ny", ひ: "hy", び: "by", ぴ: "py", み: "my", り: "ry",
  ふ: "fy", ゔ: "vy", て: "ty", で: "dy",
};

const EXTENDED_COMBOS: Record<string, string> = {
  しぇ: "she", じぇ: "je", ちぇ: "che",
  うぃ: "wi", うぇ: "we", うぉ: "wo",
  ゔぁ: "va", ゔぃ: "vi", ゔぇ: "ve", ゔぉ: "vo", ゔゅ: "vyu",
  ふぁ: "fa", ふぃ: "fi", ふぇ: "fe", ふぉ: "fo",
  てぃ: "ti", てゅ: "tyu", でぃ: "di", でゅ: "dyu",
  とぅ: "tu", どぅ: "du",
  つぁ: "tsa", つぃ: "tsi", つぇ: "tse", つぉ: "tso",
  すぃ: "si", ずぃ: "zi",
  きぇ: "kye", ぎぇ: "gye",
  くぁ: "kwa", くぃ: "kwi", くぇ: "kwe", くぉ: "kwo",
  ぐぁ: "gwa", ぐぃ: "gwi", ぐぇ: "gwe", ぐぉ: "gwo",
  うゅ: "yu",
};

/**
 * 将单个假名单元转换为基础赫本式罗马字，不处理长音合并与促音前缀。
 *
 * @param unit 要转换的假名单元。
 * @returns 对应的基础罗马字或原始假名文本。
 */
function unitRomaji(unit: KanaUnit): string {
  if (unit.kind === "other") return unit.hira;
  if (unit.kind === "sokuon") return "っ";
  if (unit.kind === "hatsuon") return "n";
  if (unit.kind === "long") return "ー";
  const hira = unit.hira;
  const explicit = EXTENDED_COMBOS[hira];
  if (explicit) return explicit;
  if (hira.length === 2) {
    const [base, small] = Array.from(hira) as [string, string];
    if (small === "ゃ" || small === "ゅ" || small === "ょ") {
      const vowel = small === "ゃ" ? "a" : small === "ゅ" ? "u" : "o";
      const stem = YOON[base];
      if (stem) return stem + vowel;
    }
    if (small === "ぁ" || small === "ぃ" || small === "ぅ" || small === "ぇ" || small === "ぉ") {
      const vowel = small === "ぁ" ? "a" : small === "ぃ" ? "i" : small === "ぅ" ? "u" : small === "ぇ" ? "e" : "o";
      const baseRomaji = BASE_ROMAJI[base];
      if (baseRomaji) return baseRomaji.slice(0, -1) + vowel;
    }
  }
  return BASE_ROMAJI[hira] ?? hira;
}

const MACRON: Record<string, string> = { a: "ā", i: "ī", u: "ū", e: "ē", o: "ō" };

/**
 * 根据长元音选项延长字符串末尾的元音：启用时将元音折叠为长音符号，
 * 禁用时将末尾元音重复一次。
 *
 * @param text 要延长末尾元音的罗马字文本。
 * @param longVowels 是否使用长音符号表示长元音。
 * @returns 处理后的罗马字文本；末尾不是可延长元音时原样返回。
 */
function lengthenLastVowel(text: string, longVowels: boolean): string {
  if (!text) return text;
  const last = text[text.length - 1]!;
  if (last === "ā" || last === "ī" || last === "ū" || last === "ē" || last === "ō") return text;
  if (longVowels) {
    const macron = MACRON[last];
    if (macron) return text.slice(0, -1) + macron;
    return text;
  }
  if (last === "a" || last === "i" || last === "u" || last === "e" || last === "o") return text + last;
  return text;
}

/**
 * 根据长元音规则尝试将当前末尾元音与下一个元音合并为长音符号。
 *
 * @param prev 当前已输出的罗马字片段。
 * @param next 下一个单独元音的罗马字。
 * @param longVowels 是否使用长音符号表示长元音。
 * @returns 合并后的罗马字；未启用长元音、前文为空或不满足长音条件时返回 `null`。
 */
function combineVowelPair(prev: string, next: string, longVowels: boolean): string | null {
  if (!longVowels || !prev) return null;
  const last = prev[prev.length - 1]!;
  let shouldLengthen = false;
  if (next === "u") shouldLengthen = last === "o" || last === "u";
  else if (next === "o") shouldLengthen = last === "o";
  else if (next === "i") shouldLengthen = last === "e" || last === "i";
  else if (next === "e") shouldLengthen = last === "e";
  else if (next === "a") shouldLengthen = last === "a";
  if (!shouldLengthen) return null;
  const macron = MACRON[last];
  return macron ? prev.slice(0, -1) + macron : null;
}

export interface RomajiOptions {
  /** 是否将长元音折叠为长音符号（ō、ū、……），默认为 true。 */
  longVowels?: boolean;
}

/**
 * 将假名转换为赫本式罗马字。
 *
 * 支持拗音（きょう → kyō）、促音（がっこう → gakkō）、元音前的 ん
 * （しんよう → shin'yō）、长音符（コーヒー → kōhī）以及常见
 * 外来词组合（パーティー → pātī）。不规则的词汇读法应显式
 * 存储在词典中。
 *
 * @param kana 要转换的假名文本，可包含平假名、片假名与日文标点。
 * @param options 罗马字转换选项；`longVowels` 控制长元音的表示方式。
 * @returns 转换得到的赫本式罗马字字符串。
 */
export function kanaToRomaji(kana: string, options: RomajiOptions = {}): string {
  const longVowels = options.longVowels !== false;
  const units = segmentKanaUnits(kana);
  const pieces: Array<{ text: string; kind: KanaUnit["kind"]; singleVowel?: string }> = [];

  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    if (unit.kind === "sokuon") {
      const next = units[i + 1];
      let prefix = "t";
      if (next) {
        const nextRomaji = unitRomaji(next);
        if (nextRomaji.startsWith("ch")) prefix = "t";
        else if (nextRomaji && nextRomaji !== "ー") prefix = nextRomaji[0]!;
      }
      pieces.push({ text: prefix, kind: "sokuon" });
      continue;
    }
    if (unit.kind === "hatsuon") {
      const next = units[i + 1];
      const nextRomaji = next ? unitRomaji(next) : "";
      const needsApostrophe = /^[aiueoy]/i.test(nextRomaji);
      pieces.push({ text: needsApostrophe ? "n'" : "n", kind: "hatsuon" });
      continue;
    }
    if (unit.kind === "long") {
      const prev = pieces[pieces.length - 1];
      if (prev && (prev.kind === "mora" || prev.kind === "other")) {
        prev.text = lengthenLastVowel(prev.text, longVowels);
      }
      continue;
    }
    if (unit.kind === "other") {
      pieces.push({ text: unit.hira, kind: "other" });
      continue;
    }

    let romaji = unitRomaji(unit);
    const singleVowelChar = ["あ", "い", "う", "え", "お"].includes(unit.hira) ? unit.hira : undefined;
    if (singleVowelChar) {
      const vowel = { あ: "a", い: "i", う: "u", え: "e", お: "o" }[singleVowelChar]!;
      const prev = pieces[pieces.length - 1];
      if (prev && prev.kind === "mora") {
        const combined = combineVowelPair(prev.text, vowel, longVowels);
        if (combined) {
          prev.text = combined;
          continue;
        }
      }
      pieces.push({ text: romaji, kind: "mora", singleVowel: singleVowelChar });
      continue;
    }
    pieces.push({ text: romaji, kind: "mora" });
  }

  return pieces.map((piece) => piece.text).join("");
}

/**
 * 将单个摩拉的假名转换为赫本式罗马字（适用于音高图和测试）。
 *
 * @param mora 要转换的摩拉假名文本。
 * @param options 罗马字转换选项，例如是否使用长音符号。
 * @returns 转换得到的赫本式罗马字字符串。
 */
export function moraToRomaji(mora: string, options: RomajiOptions = {}): string {
  return kanaToRomaji(mora, options);
}

const PUNCTUATION_ROMAJI: Record<string, string> = {
  "。": ".",
  "、": ",",
  "，": ",",
  "．": ".",
  "！": "!",
  "？": "?",
  "：": ":",
  "；": ";",
  "（": "",
  "）": "",
  "「": "",
  "」": "",
  "『": "",
  "』": "",
  "【": "",
  "】": "",
  "〜": "~",
  "～": "~",
  "・": " ",
  "…": "...",
  "─": "-",
  "ー": "-",
};

/**
 * 将日文标点符号映射为罗马字输出中的对应符号。
 *
 * @param char 要映射的标点字符。
 * @returns 对应的罗马字标点符号；未收录字符返回空字符串。
 */
export function punctuationToRomaji(char: string): string {
  return PUNCTUATION_ROMAJI[char] ?? "";
}
