/**
 * 使用 `soundmark` 数据将汉字与假名对齐；在没有显式数据时，
 * 对任意分词器输出进行自动对齐。
 *
 * 一条注音片段描述为 { char, kana }：
 *   - 非空 `char` 是基底文本，`kana` 是其读音；
 *   - 空 `char` 标记表层文本中本身已是假名的部分，其 `kana`
 *     是对应的读音片段；
 *   - 多字符基底会均匀分布，单字符则居中显示。
 *
 * 基底映射器会根据真实表层文本校验基底，并保持读音关联不变，
 * 避免输入数据中的笔误影响排版结果。
 */
import type { PitchData, RubySegment, SoundmarkPart } from "../types";
import { countMoras, isKanaText, toHiragana } from "./kana";

export interface AlignEntryLike {
  surface?: string;
  word?: string;
  kana: string;
  tone?: string | number[] | null;
  soundmark?: SoundmarkPart[] | null;
  accent?: number;
}

export interface ResolvedEntryReading {
  reading: string;
  /** 根据 `soundmark` 推导出的读音，尚未根据表层文本校验。 */
  soundmarkReading: string;
  /** 归一化后的位序列：每个摩拉一位，再加上后续助词的一位。 */
  toneBits?: number[];
  toneSource: "tone" | "accent" | "none";
  accent?: number;
  repaired: boolean;
}

const KANJI_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆]/u;

/**
 * 将文本转换为去掉空白（含全角空格）的平假名字符串，便于读音比较。
 *
 * @param text 要归一化的文本。
 * @returns 归一化后的平假名字符串。
 */
function normalizeKana(text: string): string {
  return toHiragana(text ?? "").replace(/[\s　]/g, "");
}

/**
 * 将文本按 Unicode 码点拆分为字符数组。
 *
 * @param text 要拆分的文本。
 * @returns 按码点拆分得到的字符数组。
 */
function chars(text: string): string[] {
  return Array.from(text ?? "");
}

/**
 * 判断文本中是否包含至少一个汉字。
 *
 * @param text 要检查的文本。
 * @returns 包含汉字时返回 `true`，否则返回 `false`。
 */
function hasKanji(text: string): boolean {
  return chars(text).some((char) => KANJI_RE.test(char));
}

/**
 * 判断文本是否非空且全部由假名字符组成。
 *
 * @param text 要检查的文本。
 * @returns 是非空纯假名连续段时返回 `true`，否则返回 `false`。
 */
function isKanaRun(text: string): boolean {
  return text.length > 0 && isKanaText(text);
}

/**
 * 计算单个 soundmark 片段对整体读音的贡献：基底非空时优先返回其假名，
 * 否则返回基底本身；基底为空时直接返回假名。
 *
 * @param part 单个 soundmark 注音片段。
 * @returns 该片段对应的读音文本。
 */
function contribution(part: SoundmarkPart): string {
  const base = part.char ?? "";
  const kana = part.kana ?? "";
  if (base.length > 0) return kana.length > 0 ? kana : base;
  return kana;
}

/**
 * 将 soundmark 片段序列拼接为完整读音。
 *
 * @param parts soundmark 注音片段数组；`null` 或 `undefined` 视为空数组。
 * @returns 拼接得到的读音字符串。
 */
export function soundmarkReading(parts: readonly SoundmarkPart[] | null | undefined): string {
  return (parts ?? []).map(contribution).join("");
}

/**
 * 提取每个 soundmark 片段的基底文本：`char` 非空时使用 `char`，否则改用 `kana`，
 * 并去除首尾空白。
 *
 * @param parts soundmark 注音片段数组。
 * @returns 按顺序排列的基底文本数组。
 */
function soundmarkBases(parts: readonly SoundmarkPart[]): string[] {
  return parts.map((part) => {
    const base = part.char ?? "";
    return (base.length > 0 ? base : part.kana ?? "").trim();
  });
}

/**
 * 将预期的基底片段映射到实际表层文本上。该过程在修复已知基底笔误的同时，
 * 保留 soundmark 的读音片段。若某个片段在表层文本中没有对应部分，则返回 null
 * （例如包中的 北京 带有额外读音 ダック，而该读音并未出现在 `word` 字段中）。
 *
 * @param surface 实际表层文本。
 * @param expected 预期基底片段数组。
 * @param partIsKana 每个预期片段是否原本对应表层中的假名片段。
 * @returns 映射后的基底片段数组；未能完整消费表层文本时返回 `null`。
 */
function mapBasePieces(surface: string, expected: string[], partIsKana: boolean[]): string[] | null {
  const surfaceChars = chars(surface);
  const mapped: string[] = [];
  let pos = 0;
  for (let index = 0; index < expected.length; index++) {
    const expectedText = expected[index] ?? "";
    if (expectedText.length === 0) {
      mapped.push("");
      continue;
    }
    const expectedChars = chars(expectedText);
    const remaining = surfaceChars.slice(pos);
    if (remaining.length === 0) return null;
    if (expectedChars.length > remaining.length) {
      // 只要截断/缺失片段的某个前缀出现在表层文本上，仍可完成映射
      // （宜：包中写的是 ろしくお，而表层文本为 しくお）。
      const normalizedExpected = normalizeKana(expectedText);
      const normalizedRemaining = normalizeKana(remaining.join(""));
      let found = 0;
      for (let length = Math.min(expectedChars.length, remaining.length); length >= 1 && found === 0; length--) {
        for (let start = 0; start + length <= expectedChars.length; start++) {
          if (normalizeKana(expectedChars.slice(start, start + length).join("")) === normalizedRemaining.slice(0, length)) {
            found = length;
            break;
          }
        }
      }
      if (found === 0) return null;
      mapped.push(remaining.slice(0, found).join(""));
      pos += found;
      continue;
    }

    const actualText = remaining.slice(0, expectedChars.length).join("");
    const normalizedExpected = normalizeKana(expectedText);
    const normalizedActual = normalizeKana(actualText);
    if (normalizedActual === normalizedExpected) {
      mapped.push(actualText);
      pos += expectedChars.length;
      continue;
    }

    const remainingNormalized = normalizeKana(remaining.join(""));
    if (partIsKana[index] && remainingNormalized.length === normalizedExpected.length) {
      // 表层文本剩余部分全部属于这个假名片段（例如 ＩＤかーど 对 ＩＤカード，
      // 或 分かりました 对 分かりまいた）。将其作为一个片段整体消耗。
      mapped.push(remaining.join(""));
      pos = surfaceChars.length;
      continue;
    }

    // 取预期假名中最长且与表层文本前缀匹配的子串，以处理 宜 的数据遗漏
    // （表层为 しくお，数据为 ろしくお）。
    if (partIsKana[index]) {
      let found = 0;
      for (let length = Math.min(expectedChars.length, remaining.length); length >= 1 && found === 0; length--) {
        for (let start = 0; start + length <= expectedChars.length; start++) {
          if (
            normalizeKana(expectedChars.slice(start, start + length).join("")) ===
            remainingNormalized.slice(0, length)
          ) {
            found = length;
            break;
          }
        }
      }
      if (found > 0) {
        mapped.push(remaining.slice(0, found).join(""));
        pos += found;
        continue;
      }
    }

    // 长度相同的不同汉字（大阪/大坂、運転/運轉、歓迎会/観迎会）。
    mapped.push(actualText);
    pos += expectedChars.length;
  }
  if (pos !== surfaceChars.length) return null;
  return mapped;
}

/**
 * 严格依据真实表层文本上的 soundmark 基底构建分段。
 *
 * @param surface 真实表层文本。
 * @param reading 目标读音；需与 soundmark 推导出的读音在假名归一化后一致。
 * @param parts soundmark 注音片段数组；缺失或为空时返回 `null`。
 * @returns 与表层文本及读音完全对应的注音分段数组；无法校验或对齐时返回 `null`。
 */
export function segmentsFromSoundmark(
  surface: string,
  reading: string,
  parts: readonly SoundmarkPart[] | undefined,
): RubySegment[] | null {
  if (!parts || parts.length === 0) return null;
  const fromSm = soundmarkReading(parts);
  if (normalizeKana(fromSm) !== normalizeKana(reading)) return null;
  const bases = soundmarkBases(parts);
  const expectedBase = bases.join("");
  const basesAreKana = parts.map((part) => (part.char ?? "").length === 0);
  let mappedBases: string[] | null;
  if (expectedBase === surface) {
    mappedBases = bases;
  } else {
    mappedBases = mapBasePieces(surface, bases, basesAreKana);
  }
  if (!mappedBases) return null;
  const segments: RubySegment[] = [];
  for (let index = 0; index < parts.length; index++) {
    const base = mappedBases[index] ?? "";
    const kanaText = contribution(parts[index]!);
    // 跳过由末尾空白或笔误产生的空片段。
    if (base.length === 0 && kanaText.length === 0) continue;
    if (base.length === 0) return null;
    segments.push({
      base,
      kana: kanaText,
      rubyMode: base.length === 1 ? "center" : "distributed",
    });
  }
  if (segments.map((segment) => segment.base).join("") !== surface) return null;
  if (segments.map((segment) => segment.kana).join("") !== reading) return null;
  return segments;
}

/**
 * 使用从真实 soundmark 数据中收集的单字读音，找出与读法匹配的
 * 汉字连续段切分方式。
 *
 * @param base 汉字连续段的表层文本。
 * @param reading 该连续段对应的读音。
 * @param kanjiReadings 单字读音到出现次数的统计表；缺失时返回 `null`。
 * @returns 逐字切分后的注音分段数组；无法完整匹配读音时返回 `null`。
 */
function splitKanjiRun(
  base: string,
  reading: string,
  kanjiReadings: Record<string, Record<string, number>> | undefined,
): RubySegment[] | null {
  if (!kanjiReadings) return null;
  const baseChars = chars(base);
  if (baseChars.length <= 1) return null;
  const target = normalizeKana(reading);
  const candidatesByChar = baseChars.map((char) => {
    const options = Object.entries(kanjiReadings[char] ?? {})
      .map(([kana, count]) => ({ kana: normalizeKana(kana), count }))
      .filter((entry) => entry.kana.length > 0)
      .sort((a, b) => b.count - a.count || b.kana.length - a.kana.length);
    return options;
  });
  const memo = new Map<string, string[] | null>();
  /** 递归搜索与目标读音前缀匹配的单字读音组合，并缓存已计算状态。 */
  const solve = (charIndex: number, readingPos: number): string[] | null => {
    const key = `${charIndex}:${readingPos}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    if (charIndex === baseChars.length) {
      const result = readingPos === target.length ? [] : null;
      memo.set(key, result);
      return result;
    }
    const options = candidatesByChar[charIndex]!;
    for (const option of options) {
      if (!target.startsWith(option.kana, readingPos)) continue;
      const rest = solve(charIndex + 1, readingPos + option.kana.length);
      if (rest) {
        const result = [option.kana, ...rest];
        memo.set(key, result);
        return result;
      }
    }
    memo.set(key, null);
    return null;
  };
  const pieces = solve(0, 0);
  if (!pieces) return null;
  // 按码点长度遍历读音，以恢复原始假名（而非归一化后的平假名）。
  // 这样可保留片假名读音。
  const readingChars = chars(reading);
  let offset = 0;
  return baseChars.map((char, index) => {
    const length = chars(pieces[index]!).length;
    const kanaText = readingChars.slice(offset, offset + length).join("");
    offset += length;
    return { base: char, kana: kanaText, rubyMode: "center" as const };
  });
}

interface RunPiece {
  base: string;
  kana: string;
  kind: "kanji" | "kana";
}

/**
 * 对齐任意一组（表层文本、读音）。假名连续段会锚定在读音中；汉字连续段先被分离，
 * 随后在提供单字读音清单时可选择拆分为单字读音。未拆分的连续段会保持为一个
 * 均匀分布的分段；无法完成对齐时回退为整词分段。
 *
 * @param surface 表层文本。
 * @param reading 对应的目标读音。
 * @param kanjiReadings 可选的单字读音统计表，用于进一步拆分汉字连续段。
 * @returns 对齐后的注音分段数组；始终至少包含一个回退分段。
 */
export function alignAuto(
  surface: string,
  reading: string,
  kanjiReadings?: Record<string, Record<string, number>>,
): RubySegment[] {
  const fallback: RubySegment[] = [
    {
      base: surface,
      kana: reading,
      rubyMode: chars(surface).length > 1 ? "distributed" : "center",
    },
  ];
  if (!surface || !reading) return fallback;
  if (normalizeKana(surface) === normalizeKana(reading)) {
    return [{ base: surface, kana: reading, rubyMode: chars(surface).length > 1 ? "distributed" : "center" }];
  }
  if (!hasKanji(surface)) return fallback;

  // 拆分为最长的汉字/假名连续段。混合文字（例如日语词中夹杂 ASCII）
  // 使用安全的整词回退方案。
  const surfaceChars = chars(surface);
  const runs: Array<{ text: string; kind: "kanji" | "kana" }> = [];
  for (const char of surfaceChars) {
    const kind = KANJI_RE.test(char) ? "kanji" : "kana";
    const last = runs[runs.length - 1];
    if (last && last.kind === kind) last.text += char;
    else runs.push({ text: char, kind });
  }
  if (runs.some((run) => run.kind === "kana" && !isKanaText(run.text))) return fallback;

  const readingNormalized = normalizeKana(reading);
  const readingChars = chars(reading);
  const runKanaLengths = runs.map((run) => chars(run.text).length);
  const memo = new Map<string, RunPiece[] | null>();
  /** 递归匹配假名锚点与汉字读音，并缓存各连续段边界下的切分结果。 */
  const solveRuns = (runIndex: number, readingPos: number): RunPiece[] | null => {
    const key = `${runIndex}:${readingPos}`;
    if (memo.has(key)) return memo.get(key) ?? null;
    if (runIndex === runs.length) {
      const result = readingPos === readingNormalized.length ? [] : null;
      memo.set(key, result);
      return result;
    }
    const run = runs[runIndex]!;
    const normalizedRun = normalizeKana(run.text);
    if (run.kind === "kana") {
      if (!readingNormalized.startsWith(normalizedRun, readingPos)) {
        memo.set(key, null);
        return null;
      }
      const rest = solveRuns(runIndex + 1, readingPos + normalizedRun.length);
      if (!rest) {
        memo.set(key, null);
        return null;
      }
      const length = runKanaLengths[runIndex]!;
      const result: RunPiece[] = [
        { base: run.text, kana: readingChars.slice(Math.min(readingPos, readingChars.length), Math.min(readingPos + length, readingChars.length)).join(""), kind: "kana" },
        ...rest,
      ];
      memo.set(key, result);
      return result;
    }

    // 汉字连续段：尝试后续假名连续段的每一处出现位置。
    // 最短的可行候选胜出，对应最早的假名边界。
    const nextKanaRun = runs[runIndex + 1];
    if (nextKanaRun && nextKanaRun.kind === "kana") {
      const anchor = normalizeKana(nextKanaRun.text);
      let searchFrom = readingPos + 1;
      while (searchFrom <= readingNormalized.length) {
        const found = readingNormalized.indexOf(anchor, searchFrom);
        if (found < 0) break;
        const rest = solveRuns(runIndex + 1, found);
        if (rest) {
          const result: RunPiece[] = [
            {
              base: run.text,
              kana: readingChars.slice(readingPos, found).join(""),
              kind: "kanji",
            },
            ...rest,
          ];
          memo.set(key, result);
          return result;
        }
        searchFrom = found + 1;
      }
      memo.set(key, null);
      return null;
    }

    // 最后一个连续段：读音的剩余部分全部归属于它。
    const result: RunPiece[] = [
      {
        base: run.text,
        kana: readingChars.slice(readingPos).join(""),
        kind: "kanji",
      },
    ];
    memo.set(key, result);
    return result;
  };

  const pieces = solveRuns(0, 0);
  if (!pieces) return fallback;
  const segments: RubySegment[] = [];
  for (const piece of pieces) {
    if (piece.kind === "kana") {
      segments.push({
        base: piece.base,
        kana: piece.kana,
        rubyMode: chars(piece.base).length === 1 ? "center" : "distributed",
      });
      continue;
    }
    const split = splitKanjiRun(piece.base, piece.kana, kanjiReadings);
    if (split) {
      segments.push(...split);
    } else {
      segments.push({
        base: piece.base,
        kana: piece.kana,
        rubyMode: chars(piece.base).length === 1 ? "center" : "distributed",
      });
    }
  }
  if (segments.map((segment) => segment.base).join("") !== surface) return fallback;
  if (segments.map((segment) => segment.kana).join("") !== reading) return fallback;
  return segments;
}

/**
 * 将声调字符串或数字数组解析为只含 0/1 的位数组。
 *
 * @param source 声调来源，可为字符串或数字数组。
 * @returns 解析得到的 0/1 数组；为空、含非 0/1 值或格式无效时返回 `null`。
 */
function toneArray(source: string | number[]): number[] | null {
  const raw = typeof source === "string" ? chars(source.trim()) : source;
  if (!raw || raw.length === 0) return null;
  const bits: number[] = [];
  for (const value of raw) {
    const digit = typeof value === "number" ? value : Number(String(value).trim());
    if (digit !== 0 && digit !== 1) return null;
    bits.push(digit);
  }
  return bits;
}

/**
 * 根据读音归一化声调（每个摩拉一位，另加助词位）。
 *
 * @param tone 原声调，可为一串 `0`/`1` 字符或数字数组；`null` 或 `undefined` 时返回 `undefined`。
 * @param moraCount 读音的摩拉数量。
 * @param accent 可选的重音位置，用于在缺少助词位时推断助词高低。
 * @returns 长度归一化为 `moraCount + 1` 的位序列；输入无效时返回 `undefined`。
 */
export function normalizeToneBits(
  tone: string | number[] | null | undefined,
  moraCount: number,
  accent?: number,
): number[] | undefined {
  if (tone === undefined || tone === null) return undefined;
  let bits = toneArray(tone);
  if (!bits) return undefined;
  const target = Math.max(0, moraCount) + 1;
  if (bits.length > target) bits = bits.slice(0, target);
  if (bits.length < target) {
    if (bits.length === 0) return undefined;
    // 缺失助词位：根据曲线/重音推断。数组较短的记录仍可安全渲染，
    // 而不会被直接丢弃。
    const last = bits[bits.length - 1]!;
    while (bits.length < target - 1) bits.push(last);
    if (bits.length === target - 1) {
      const anyLow = bits.some((bit) => bit === 0);
      const particle =
        accent !== undefined && accent >= bits.length
          ? 0
          : bits[0] === 1 && bits.length === 1
            ? 0
            : anyLow
              ? 0
              : 1;
      bits.push(particle);
    }
  }
  return bits;
}

/**
 * 判断声调数据是否有效且长度恰好等于摩拉数加一（含助词位）。
 *
 * @param tone 声调数据；`null` 或 `undefined` 视为无效。
 * @param moraCount 摩拉数量。
 * @returns 声调有效且位数完整时返回 `true`，否则返回 `false`。
 */
function toneIsValid(tone: string | number[] | null | undefined, moraCount: number): boolean {
  if (tone === undefined || tone === null) return false;
  const bits = toneArray(tone);
  return Boolean(bits && bits.length === moraCount + 1);
}

/**
 * 解析预期的读音和声调位。当 `kana` 与 `soundmark` 不一致时，
 * 由声调长度以及表层文本中的送假名决定哪个读音有效。
 *
 * @param entry 待解析的对齐条目，包含表层文本、假名、声调及可选的 soundmark。
 * @returns 包含最终读音、soundmark 原始读音、归一化声调位、声调来源及重音等信息的解析结果。
 */
export function resolveEntryReading(entry: AlignEntryLike): ResolvedEntryReading {
  const fromSm = soundmarkReading(entry.soundmark);
  const entryKana = entry.kana ?? "";
  const candidates = [entryKana, fromSm].filter((value) => value.length > 0);
  const normalizedEntry = normalizeKana(entryKana);
  const normalizedSm = normalizeKana(fromSm);
  const same = Boolean(fromSm) && normalizedEntry === normalizedSm;
  let reading = entryKana || fromSm;

  if (fromSm && entryKana && !same) {
    const surfaceNormalized = normalizeKana(entry.surface ?? entry.word ?? "");
    let best = reading;
    let bestScore = -Infinity;
    for (const candidate of candidates) {
      const normalized = normalizeKana(candidate);
      const moras = countMoras(candidate);
      let score = 0;
      if (toneIsValid(entry.tone, moras)) score += 1000;
      // 优先选择其假名与表层文本中实际可见假名相匹配的读音：
      // 分かりました 以 かりました 结尾，而 soundmark 中的笔误则并非如此。
      let suffix = 0;
      const surfaceChars = chars(surfaceNormalized);
      const candidateChars = chars(normalized);
      while (
        suffix < surfaceChars.length &&
        suffix < candidateChars.length &&
        surfaceChars[surfaceChars.length - 1 - suffix] === candidateChars[candidateChars.length - 1 - suffix]
      ) {
        suffix += 1;
      }
      score += suffix * 10;
      if (candidate === entryKana) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = candidate;
      }
    }
    reading = best;
  }

  const moras = countMoras(reading);
  const toneBits = normalizeToneBits(entry.tone ?? undefined, moras, entry.accent);
  let accent = entry.accent;
  let toneSource: ResolvedEntryReading["toneSource"] = "none";
  if (toneBits) {
    toneSource = "tone";
  } else if (entry.accent !== undefined) {
    toneSource = "accent";
  }
  if (toneBits) {
    const bits = toneBits;
    if (bits[0] === 1 && bits.length > 1 && bits[1] === 0) accent = 1;
    else {
      accent = 0;
      for (let index = 1; index < bits.length; index++) {
        if (bits[index] === 0) {
          accent = index;
          break;
        }
      }
    }
  }
  return {
    reading,
    soundmarkReading: fromSm,
    ...(toneBits ? { toneBits } : {}),
    toneSource,
    ...(accent !== undefined ? { accent } : {}),
    repaired: Boolean(fromSm && entryKana && !same),
  };
}

/**
 * 将声调位数组（各摩拉位加末尾助词位）转换为音高曲线数据。
 *
 * @param bits 声调位数组；最后一个元素作为助词位，空数组时助词位默认为 1。
 * @returns 包含摩拉位、助词位、声调核和原始声调字符串的音高曲线。
 */
export function pitchFromToneBits(bits: number[]): PitchData {
  const moras = bits.slice(0, Math.max(0, bits.length - 1));
  const particle = bits[bits.length - 1] ?? 1;
  let accent = 0;
  if (moras[0] === 1 && (moras.length === 1 ? particle === 0 : moras[1] === 0)) accent = 1;
  else {
    for (let index = 1; index < moras.length; index++) {
      if (moras[index] === 0) {
        accent = index;
        break;
      }
    }
    if (accent === 0 && moras.length > 0 && moras[moras.length - 1] === 1 && particle === 0) {
      accent = moras.length;
    }
  }
  return { moras, particle, accent, rawTone: bits.join("") };
}

/**
 * 为条目构建经过校验的分段：优先使用显式 soundmark，
 * 其次根据真实读音自动对齐汉字/假名。
 *
 * @param surface 真实表层文本。
 * @param reading 目标读音。
 * @param parts 显式 soundmark 片段数组；缺失时直接走自动对齐。
 * @param kanjiReadings 可选的单字读音统计表，用于自动对齐时的进一步拆分。
 * @returns 经过校验的注音分段数组。
 */
export function segmentsForEntry(
  surface: string,
  reading: string,
  parts: readonly SoundmarkPart[] | undefined,
  kanjiReadings?: Record<string, Record<string, number>>,
): RubySegment[] {
  const fromSoundmark = segmentsFromSoundmark(surface, reading, parts);
  if (fromSoundmark) return fromSoundmark;
  return alignAuto(surface, reading, kanjiReadings);
}

/**
 * 判断两个注音分段数组的基底与读音是否逐项完全一致，忽略 `rubyMode`。
 *
 * @param a 第一个注音分段数组。
 * @param b 第二个注音分段数组。
 * @returns 两个数组长度相同且每项基底与读音均一致时返回 `true`。
 */
export function segmentsEqual(a: readonly RubySegment[], b: readonly RubySegment[]): boolean {
  return (
    a.length === b.length &&
    a.every((segment, index) => segment.base === b[index]?.base && segment.kana === b[index]?.kana)
  );
}
