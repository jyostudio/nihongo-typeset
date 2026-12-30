import type { PitchData } from "../types";
import { countMoras, splitMoras } from "./kana";

export interface PitchSource {
  accent?: number;
  tone?: string | number[];
}

/**
 * 为声调核构建东京话音高曲线。
 *
 * 0 = 平板型（heiban，L H … H | 助词 H）
 * 1 = 头高型（atamadaka，H L … L | 助词 L）
 * k = 中高型/尾高型（nakadaka/odaka，L H … H L … | 助词 L），在第 k 个摩拉后下降
 *
 * @param accent 声调核位置；0 表示平板型，1 表示头高型，其余正整数表示下降点。
 * @param moraCount 摩拉数量；非正数会被视为 0。
 * @returns 包含各摩拉位值、助词位与声调核的音高曲线。
 */
export function pitchFromAccent(accent: number, moraCount: number): PitchData {
  const count = Math.max(0, Math.floor(moraCount));
  const nucleus = Math.max(0, Math.min(count, Math.round(accent)));
  if (count === 0) return { moras: [], particle: nucleus === 0 ? 1 : 0, accent: 0 };
  let moras: number[];
  let particle: number;
  if (nucleus === 0) {
    moras = [0, ...Array.from({ length: count - 1 }, () => 1)];
    particle = 1;
  } else if (nucleus === 1) {
    moras = [1, ...Array.from({ length: count - 1 }, () => 0)];
    particle = 0;
  } else {
    moras = Array.from({ length: count }, (_, index) => (index >= 1 && index < nucleus ? 1 : 0));
    particle = 0;
  }
  return { moras, particle, accent: nucleus };
}

/**
 * 根据各摩拉的位值及后续助词位推导声调核。
 *
 * @param moras 每个摩拉的高/低位值数组。
 * @param particle 后续助词的高/低位值。
 * @returns 推导出的声调核位置；0 表示平板型。
 */
export function accentFromPattern(moras: number[], particle: number): number {
  const count = moras.length;
  if (count === 0) return 0;
  if (moras[0] === 1 && (count === 1 ? particle === 0 : moras[1] === 0)) return 1;
  for (let index = 1; index < count; index++) {
    if (moras[index] === 0) return index;
  }
  return particle === 0 ? count : 0;
}

/**
 * 将字符串或数字数组形式的声调位解析为只含 0/1 的数组。
 *
 * @param input 声调位来源，可为 `0`/`1` 字符串或数字数组。
 * @param moraCount 期望的最少位数；解析结果短于该值或为空时视为无效。
 * @returns 解析得到的 0/1 数组；含非法值或长度不足时返回 `null`。
 */
function normalizeBits(input: string | number[], moraCount: number): number[] | null {
  const chars = typeof input === "string" ? Array.from(input.trim()) : input.map((value) => String(value));
  if (chars.length < moraCount || chars.length === 0) return null;
  const bits: number[] = [];
  for (const char of chars) {
    if (char !== "0" && char !== "1") return null;
    bits.push(char === "1" ? 1 : 0);
  }
  return bits;
}

/**
 * 将重音/声调元数据解析为经过校验的音高曲线。
 *
 * `tone` 的格式为：每个摩拉一位二进制数字，再加上词后助词的一位。
 * 例如 きょう（2 个摩拉）为头高型时是 "100"。
 * `accent` 是更简单的 0..N 表示法。
 *
 * @param source 重音/声调来源；为 `undefined` 时返回 `undefined`。
 * @param moraCount 读音的摩拉数量；非正数会被视为 0。
 * @returns 解析并校验后的音高曲线；缺少有效重音或声调信息时返回 `undefined`。
 */
export function parsePitch(source: PitchSource | undefined, moraCount: number): PitchData | undefined {
  if (!source) return undefined;
  const count = Math.max(0, moraCount);
  const hasAccent = typeof source.accent === "number" && Number.isFinite(source.accent);
  if (source.tone !== undefined) {
    const bits = normalizeBits(source.tone, count);
    if (bits && bits.length >= count + 1) {
      const moras = bits.slice(0, count);
      const particle = bits[count]!;
      return {
        moras,
        particle,
        accent: accentFromPattern(moras, particle),
        rawTone: bits.slice(0, count + 1).join(""),
      };
    }
    if (bits && count > 0 && bits.length === count) {
      // 若存在显式重音，则信任其完整曲线；否则根据最后一个摩拉推断助词位。
      if (hasAccent) return pitchFromAccent(source.accent!, count);
      return pitchFromAccent(accentFromPattern(bits, bits[bits.length - 1]!), count);
    }
  }
  if (hasAccent) return pitchFromAccent(source.accent!, count);
  return undefined;
}

/**
 * 返回音高曲线的数字模式（摩拉 + 助词）。
 *
 * @param pitch 要转换的音高曲线。
 * @returns 由各摩拉位与助词位依次拼接而成的 `0`/`1` 字符串。
 */
export function pitchToTone(pitch: PitchData): string {
  return [...pitch.moras, pitch.particle].join("");
}

/**
 * 将任意音高来源转换为指定读音的数字声调字符串。
 *
 * @param source 重音/声调来源。
 * @param reading 用于计算摩拉数量的读音。
 * @returns 对应音高曲线的数字声调字符串；无法解析时返回 `undefined`。
 */
export function toToneString(source: PitchSource | undefined, reading: string): string | undefined {
  const pitch = parsePitch(source, countMoras(reading));
  return pitch ? pitchToTone(pitch) : undefined;
}

/**
 * 为指定读音的每个摩拉生成对应的高/低位值。
 *
 * @param reading 用于确定摩拉数量的读音。
 * @param pitch 可选的音高曲线；缺失时所有摩拉均按低位 0 处理。
 * @returns 按摩拉顺序排列的高/低位值数组，不包含助词位。
 */
export function moraTones(reading: string, pitch: PitchData | undefined): number[] {
  const count = splitMoras(reading).length;
  if (!pitch) return Array.from({ length: count }, () => 0);
  return Array.from({ length: count }, (_, index) => pitch.moras[index] ?? 0);
}

/** 数字音高模式所使用的带圈数字（0–20）。 */
export const CIRCLED_NUMBERS = Array.from("⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳");

/**
 * 将声调核位置转换为带圈数字字符；无法映射到预设带圈数字时使用普通数字字符串。
 *
 * @param accent 要显示的声调核位置。
 * @returns 对应的带圈数字或四舍五入后的非负数字字符串。
 */
export function accentGlyph(accent: number): string {
  if (Number.isInteger(accent) && accent >= 0 && accent < CIRCLED_NUMBERS.length) {
    return CIRCLED_NUMBERS[accent]!;
  }
  return String(Math.max(0, Math.round(accent)));
}
