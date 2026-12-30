/**
 * CSS 风格的假名优先词行音高重音几何布局。
 *
 * 几何规则如下：
 *   - 每个音拍是一个 inline-block，行高为 40/28 × 字号；
 *   - line 模式：高音拍获得 1px 上边框，低音拍获得 1px 下边框，
 *     音调变化处获得贯穿全高的 1px 左边框，且一个 1em 宽的全角
 *     空格作为后续助词单元格参与布局；
 *   - simple 模式：升调在起升音拍上画顶部短横线，并在左端挂高度 30% 的竖杠（┌）；
 *     降调在最后一个高音音拍上画顶部短横线，并在降调点挂竖杠（┐）；
 *     高音延续期间不再整段连线；
 *   - number 模式：不绘制边框，尾部单元格宽度为零，并在
 *     10/28 em 外边距之后追加带圈重音编号；
 *   - 使用颜色：红 #f45456、黑 #888、蓝 #00f。
 */
import type { PitchData, ScenePrimitive, TextPrimitive, ToneMode } from "../types";
import { accentGlyph } from "../language/pitch";
import { splitMoras } from "../language/kana";

export const TONE_COLORS: Record<string, string> = {
  red: "#f45456",
  black: "#888",
  blue: "#00f",
};

export interface KanaPitchOptions {
  kana: string;
  pitch?: PitchData;
  toneMode: ToneMode;
  toneColor: string;
  fontSize: number;
  family: string;
  weight?: number;
  color?: string;
  x: number;
  y: number;
  measure: (text: string, font: { size: number; family: string; weight?: number }) => number;
  /** 渲染数字重音徽标。短语列表不显示该徽标。 */
  showNumber?: boolean;
}

export interface KanaPitchCell {
  text: string;
  x: number;
  width: number;
  tone: number | undefined;
  isSpace: boolean;
  change: -1 | 0 | 1;
}

export interface KanaPitchLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  lineHeight: number;
  baseline: number;
  kanaWidth: number;
  cells: KanaPitchCell[];
  toneNumber?: number;
  number?: { text: string; x: number; baseline: number; size: number; width: number };
  primitives: ScenePrimitive[];
}

/**
 * 根据各音拍位值与助词位值，计算音调编号。
 *
 * @param bits 各音拍（可含末尾助词位）的音高位值序列。
 * @returns 计算得到的音调编号；输入为空或未找到降调位置时返回 `0`。
 */
export function toneNumberFromBits(bits: readonly number[]): number {
  if (bits.length === 0) return 0;
  if (bits[0] === 1 && bits[1] === 0) return 1;
  for (let index = 1; index < bits.length; index++) {
    if (bits[index] === 0) return index;
  }
  return 0;
}

/** 截取指定数量的音拍位值，并在末尾追加后续助词位值。 */
function toneBits(pitch: PitchData | undefined, moraCount: number): number[] {
  if (!pitch) return [];
  return [...pitch.moras.slice(0, moraCount), pitch.particle];
}

/**
 * 按字符行盒排版单个假名字符串。
 *
 * 返回的 y 是 inline-block 行的内容盒顶部（即 CSS 的 `.char` 盒）。
 * 上边框绘制在 y-1，下边框绘制在 y+height-1，
 * 与位于 40rpx 行盒外侧的 `border-top` / `border-bottom` 一致。
 *
 * @param options 假名文本、音高数据、音调模式、颜色、字体、坐标、度量函数及数字徽标开关。
 * @returns 包含单元格、音调编号、数字徽标、图元和几何尺寸的布局结果。
 */
export function layoutKanaPitch(options: KanaPitchOptions): KanaPitchLayout {
  const {
    kana,
    pitch,
    toneMode,
    toneColor,
    fontSize,
    family,
    weight = 400,
    color = "#000",
    x,
    y,
    measure,
    showNumber = true,
  } = options;
  const lineHeight = (fontSize * 40) / 28;
  const baseline = y + lineHeight * 0.7875;
  const moras = splitMoras(kana);
  const bits = toneBits(pitch, moras.length);
  const widths = moras.map((mora) => measure(mora, { size: fontSize, family, weight }));

  const includeSpace = toneMode !== "none" && toneMode !== "number";
  const spaceWidth = toneMode === "line" ? fontSize : 0;
  const cells: KanaPitchCell[] = moras.map((mora, index) => ({
    text: mora,
    x: x + widths.slice(0, index).reduce((sum, value) => sum + value, 0),
    width: widths[index]!,
    tone: bits[index],
    isSpace: false,
    change: 0,
  }));
  if (includeSpace) {
    const last = cells[cells.length - 1];
    cells.push({
      text: "　",
      x: last ? last.x + last.width : x,
      width: spaceWidth,
      tone: bits[bits.length - 1],
      isSpace: true,
      change: 0,
    });
  }
  for (let index = 1; index < cells.length; index++) {
    const previous = cells[index - 1]!;
    const current = cells[index]!;
    if (previous.tone === undefined || current.tone === undefined || previous.tone === current.tone) continue;
    current.change = previous.tone === 1 ? -1 : 1;
  }

  const kanaWidth = widths.reduce((sum, value) => sum + value, 0);
  const primitives: ScenePrimitive[] = [];
  /** 在宽高均为正时向图元列表追加一个音调颜色矩形。 */
  const addRect = (left: number, top: number, width: number, height: number): void => {
    if (width <= 0 || height <= 0) return;
    primitives.push({ type: "rect", x: left, y: top, w: width, h: height, fill: toneColor });
  };
  /** 为普通假名单元格追加基线对齐的文本图元，跳过空格和空文本。 */
  const addMoraText = (cell: KanaPitchCell): void => {
    if (cell.isSpace || !cell.text) return;
    const primitive: TextPrimitive = {
      type: "text",
      x: cell.x,
      y: baseline,
      text: cell.text,
      size: fontSize,
      family,
      weight,
      color,
      align: "left",
    };
    primitives.push(primitive);
  };
  for (const cell of cells) addMoraText(cell);

  if (pitch && toneMode === "line") {
    for (const cell of cells) {
      if (cell.tone === undefined) continue;
      if (cell.tone === 1) addRect(cell.x, y - 1, cell.width, 1);
      else addRect(cell.x, y + lineHeight, cell.width, 1);
      if (cell.change !== 0) addRect(cell.x - 1, y - 1, 1, lineHeight + 2);
    }
  } else if (pitch && toneMode === "simple") {
    // 升调：起升音拍短横线 + 左端竖杠（┌）；
    // 降调：最后一个高音音拍短横线 + 降调点竖杠（┐）。
    const topCells = new Set<number>();
    for (let index = 0; index < cells.length; index++) {
      const cell = cells[index]!;
      if (cell.tone === undefined) continue;
      if (cell.change === 1 && cell.width > 0) topCells.add(index);
      if (cell.change === -1 && index > 0) topCells.add(index - 1);
    }
    for (let index = 0; index < cells.length; index++) {
      const cell = cells[index]!;
      if (cell.tone === undefined) continue;
      if (topCells.has(index)) addRect(cell.x, y - 1, cell.width, 1);
      if (cell.change === 1 && cell.width > 0) addRect(cell.x, y, 1, lineHeight * 0.3);
      if (cell.change === -1) {
        addRect(cell.x, y, 1, lineHeight * 0.3);
      }
    }
  }

  let number: KanaPitchLayout["number"];
  let toneNumber: number | undefined;
  if (pitch && toneMode === "number") {
    toneNumber = toneNumberFromBits(bits);
    if (showNumber) {
      const text = accentGlyph(toneNumber);
      const gap = (fontSize * 10) / 28;
      const numberSize = fontSize;
      const numberWidth = measure(text, { size: numberSize, family, weight });
      const numberX = x + kanaWidth + gap;
      number = { text, x: numberX, baseline, size: numberSize, width: numberWidth };
      const primitive: TextPrimitive = {
        type: "text",
        x: numberX,
        y: baseline,
        text,
        size: numberSize,
        family,
        weight,
        color: toneColor,
        align: "left",
      };
      primitives.push(primitive);
    }
  }

  let width = kanaWidth;
  if (pitch && toneMode === "line") width += spaceWidth;
  if (number) width = number.x - x + number.width;
  else if (pitch && toneMode === "number" && showNumber && toneNumber !== undefined) {
    // 比字号更宽的数字很少见，但预留这段间距可确保即使短语
    // 不绘制徽标，结束位置仍保持稳定。
  }
  return {
    x,
    y,
    width,
    height: lineHeight,
    lineHeight,
    baseline,
    kanaWidth,
    cells,
    ...(toneNumber !== undefined ? { toneNumber } : {}),
    ...(number ? { number } : {}),
    primitives,
  };
}
