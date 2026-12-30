import type {
  AnalyzedChunk,
  AnalyzedText,
  Hitbox,
  MeasureText,
  PitchData,
  RubyMode,
  RubySegment,
  RubyTextOptions,
  ScenePrimitive,
  TextPrimitive,
  ToneMode,
  WritingMode,
} from "../types";
import overload from "@jyostudio/overload";
import {
  analyze,
  assignSentencePitch,
  joinChunksRomaji,
  lookupWord,
} from "../language/analyzer";
import {
  containsKanji,
  countMoras,
  isKanaChar,
  isKanaText,
  kanaToRomaji,
  punctuationToRomaji,
  splitMoras,
} from "../language/kana";
import { accentGlyph, parsePitch } from "../language/pitch";
import { layoutVerticalRubyText } from "./vertical";
import { DEFAULT_SANS_FONT_STACK } from "../fonts";

const TONE_COLORS: Record<string, string> = {
  red: "#f45456",
  black: "#888",
  blue: "#00f",
};

const CLOSING_PUNCTUATION = new Set(
  Array.from("、。，．！？）」』】〕〉》”’ーぁぃぅぇぉっゃゅょッャュョァィゥェォ"),
);

// 助词、助动词和接尾词在词典中没有独立的词汇重音。它们的音高取决于
// 前接词语，因此不应将词级占位重音在句子中绘制成单独的声调轮廓。
const NON_ACCENT_POS = new Set(["助词", "助动词", "接尾词", "标点"]);

/** 将音拍与助词的高低位序列换算为音调编号。 */
function pitchToToneNumber(pitch: PitchData): number {
  const bits = [...pitch.moras, pitch.particle];
  if (bits.length === 0) return 0;
  if (bits[0] === 1 && bits[1] === 0) return 1;
  for (let index = 1; index < bits.length; index++) {
    if (bits[index] === 0) return index;
  }
  return 0;
}

export interface PlacedMora {
  text: string;
  x: number;
  width: number;
  high: boolean;
  cellStart: number;
  cellEnd: number;
  /** 竖排音拍单元格的顶部坐标。 */
  y?: number;
  /** 竖排音拍单元格的高度。 */
  height?: number;
  /** 竖排音拍单元格的起止纵向坐标。 */
  cellTop?: number;
  cellBottom?: number;
}

export interface PlacedRubySegment {
  base: string;
  /** 存在时显示在基字上方的注音假名。 */
  kana?: string;
  reading: string;
  mode?: "center" | "distributed";
  x: number;
  y: number;
  width: number;
  height: number;
  baseX: number;
  baseWidth: number;
  baseBaseline: number;
  rubyX?: number;
  /** 注音区域宽度；竖排且显示音调时包含轨道内边距，音轨画在该区域内。 */
  rubyWidth?: number;
  rubyBaseline?: number;
  /** 竖排时基字区域顶部坐标。 */
  baseY?: number;
  /** 竖排时基字区域高度。 */
  baseHeight?: number;
  /** 竖排时振假名区域顶部坐标。 */
  rubyY?: number;
  /** 竖排时振假名区域高度。 */
  rubyHeight?: number;
  /** 当前分段是否按竖排几何生成。 */
  vertical?: boolean;
  kanaShown: boolean;
  moras: PlacedMora[];
  accent?: {
    topY: number;
    bottomY: number;
    polyline?: Array<[number, number]>;
    /** CSS 风格的边框矩形：[x, y, 宽度, 高度]。 */
    rails?: Array<[number, number, number, number]>;
    /** simple 模式的音拍格（[x0, x1] 与高低位），供角标式升降标记定位。 */
    simpleCells?: Array<{ x0: number; x1: number; high: boolean }>;
    /** simple 模式的短横线：升调画在起升音拍上，降调画在最后高音音拍至降调点之间。 */
    simpleLines?: Array<[number, number]>;
    /** simple 模式的升调竖杠：[x, y1, y2]，位于起升音拍左端。 */
    simpleRises?: Array<[number, number, number]>;
    /** simple 模式的降调竖杠：[x, y1, y2]，位于降调边界（低音音拍起点）。 */
    simpleDrops?: Array<[number, number, number]>;
    number?: { text: string; x: number; baseline: number; size: number; width: number };
    /**
     * 竖排惯用的音调标记。
     * `line` 模式下 `segments` 为高音傍线的纵向起止段；
     * `simple` 模式下 `segments` 为升调音拍或降调前最后高音音拍的纵向短傍线，
     * `rises` 为升调短横线的 y 坐标，`drops` 为下降短横线的 y 坐标。
     * 连线模式额外记录内侧低音轨的 x 坐标与过渡横线的 y 坐标。
     */
    verticalSideline?: {
      x: number;
      segments: Array<[number, number]>;
      rises?: number[];
      drops: number[];
      innerX?: number;
      transitions?: number[];
    };
  };
}

export interface PlacedRubyBox {
  boxId: number;
  chunkIndex: number;
  lineIndex: number;
  base: string;
  kana?: string;
  romaji: string;
  rubyMode?: "center" | "distributed" | "aligned";
  /** 外框，包含外边距、内边距和软键内边距。 */
  x: number;
  y: number;
  width: number;
  height: number;
  contentX: number;
  contentWidth: number;
  baseX: number;
  baseWidth: number;
  baseBaseline: number;
  /** 竖排时基字列的横向中心线。 */
  baseAxisX?: number;
  /** 竖排时内容区顶部坐标。 */
  contentY?: number;
  /** 竖排时内容区高度。 */
  contentHeight?: number;
  segments: PlacedRubySegment[];
  style?: AnalyzedChunk["style"];
  chunk: AnalyzedChunk;
  hitbox?: Hitbox;
}

export interface RubyTextLine {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  baseline: number;
  romajiX: number;
  romajiY: number;
  romajiBaseline: number;
  romaji: string;
  boxes: PlacedRubyBox[];
  chunks: AnalyzedChunk[];
}

export interface RubyTextLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  lines: RubyTextLine[];
  boxes: PlacedRubyBox[];
  primitives: ScenePrimitive[];
  hitboxes: Hitbox[];
  analyzed: AnalyzedText;
  metrics: RubyVerticalMetrics;
  /** 本次布局实际采用的书写方向。 */
  writingMode: WritingMode;
}

export interface RubyVerticalMetrics {
  bandActive: boolean;
  bandTop: number;
  bandHeight: number;
  rubyBaseline: number;
  topRailY: number;
  bottomRailY: number;
  mainTop: number;
  mainBaseline: number;
  mainHeight: number;
  romajiTop: number;
  romajiBaseline: number;
  romajiHeight: number;
  totalHeight: number;
  kanaSize: number;
  romajiSize: number;
  fontSize: number;
}

interface ResolvedRubyOptions {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  color: string;
  kanaFontFamily: string;
  kanaFontSize: number;
  kanaFontWeight: number;
  kanaColor: string;
  kanaLetterSpacing: number;
  romajiFontFamily: string;
  romajiFontSize: number;
  romajiFontWeight: number;
  romajiColor: string;
  showRuby: boolean;
  showRomaji: boolean;
  rubyMode: RubyMode;
  toneMode: ToneMode;
  toneColor: string;
  toneLineWidth: number;
  writingMode: WritingMode;
  maxHeight?: number;
  particleWidth: number;
  maxWidth?: number;
  align: "left" | "center" | "right";
  wrap: boolean;
  x: number;
  y: number;
  letterSpacing: number;
  lineGap: number;
  tokenGap: number;
  debugBoxes: boolean;
  useDictionary: boolean;
  dictionary?: RubyTextOptions["dictionary"];
}

/**
 * 排版引擎内部使用的版心选项。
 *
 * `maxWidth` 只由 DOM 容器（来自 CSS 内容宽度）或文章模板在内部传入；
 * `maxHeight` 只由 DOM 容器的 CSS 内容高度提供，用于竖排换列。
 * 两者均不属于公开的 `RubyTextOptions`；Node、Canvas 调用方始终按完整内容自动定尺寸。
 *
 * @internal
 */
export interface RubyTextLayoutOptions extends RubyTextOptions {
  /** 内部版心宽度（像素），用于横排换行、对齐与竖排视口。 */
  maxWidth?: number;
  /** 内部版心高度（像素），用于 CSS 约束下的竖排换列。 */
  maxHeight?: number;
}

/** 合并默认值并解析注音、罗马音、音高与排版选项，得到内部使用的完整配置。 */
function resolveOptions(options: RubyTextLayoutOptions, fontSize: number): ResolvedRubyOptions {
  const fontFamily = options.fontFamily ?? DEFAULT_SANS_FONT_STACK;
  const writingMode: WritingMode = options.writingMode === "vertical-rl" ? "vertical-rl" : "horizontal-tb";
  const kanaFontSize = Math.max(8, Math.round(fontSize * 0.48 * 10) / 10);
  const romajiFontSize = Math.max(8, Math.round(fontSize * 0.4 * 10) / 10);
  return {
    fontFamily,
    fontSize,
    fontWeight: options.fontWeight ?? 400,
    color: options.color ?? "#302e2c",
    kanaFontFamily: options.kanaFontFamily ?? fontFamily,
    kanaFontSize,
    kanaFontWeight: options.kanaFontWeight ?? options.fontWeight ?? 400,
    kanaColor: options.kanaColor ?? options.color ?? "#3e3936",
    kanaLetterSpacing: options.kanaLetterSpacing ?? 0,
    romajiFontFamily: options.romajiFontFamily ?? fontFamily,
    romajiFontSize,
    romajiFontWeight: options.romajiFontWeight ?? 400,
    romajiColor: options.romajiColor ?? "#7b7169",
    showRuby: options.showRuby !== false,
    // 竖排时罗马音会旋转 90° 画在基字左侧，仍按 showRomaji 开关控制。
    showRomaji: options.showRomaji !== false,
    rubyMode: options.rubyMode ?? "auto",
    toneMode: options.toneMode ?? "none",
    toneColor: TONE_COLORS[options.toneColor ?? "red"] ?? options.toneColor ?? TONE_COLORS.red,
    toneLineWidth: options.toneLineWidth ?? 1,
    writingMode,
    maxHeight: options.maxHeight,
    particleWidth: options.particleWidth ?? 1,
    maxWidth: options.maxWidth,
    align: options.align ?? (writingMode === "vertical-rl" ? "right" : "left"),
    wrap: options.wrap !== false,
    x: options.x ?? 0,
    y: options.y ?? 0,
    letterSpacing: options.letterSpacing ?? 0,
    lineGap: options.lineGap ?? (writingMode === "vertical-rl" ? fontSize * 0.45 : fontSize * 0.12),
    tokenGap: options.tokenGap ?? 0,
    debugBoxes: options.debugBoxes === true,
    useDictionary: options.useDictionary !== false,
    dictionary: options.dictionary,
  };
}

/** 校验显式注音分段的基字与读音是否和输入一致；一致时返回规范化分段，否则返回 `undefined`。 */
function normalizeSegments(
  base: string,
  reading: string | undefined,
  segments: RubySegment[] | undefined,
): RubySegment[] | undefined {
  if (!segments || segments.length === 0) return undefined;
  if (segments.map((segment) => segment.base).join("") !== base) return undefined;
  if (!reading) return undefined;
  if (segments.map((segment) => segment.kana).join("") !== reading) return undefined;
  return segments.map((segment) => ({
    base: segment.base,
    kana: segment.kana,
    ...(segment.rubyMode ? { rubyMode: segment.rubyMode } : {}),
  }));
}

/** 判断文本是否仅由非假名、非汉字且非字母数字的字符组成。 */
function looksLikePunctuation(text: string): boolean {
  return Array.from(text).every(
    (char) => !isKanaChar(char) && !containsKanji(char) && !/[\p{L}\p{N}]/u.test(char),
  );
}

/** 规范化单个分块的来源、读音、注音模式、音高、罗马音与词典标记。 */
function normalizeChunk(
  input: AnalyzedChunk,
  defaults: { rubyMode: RubyMode; defaultMode: "center" | "distributed" },
): AnalyzedChunk {
  const chunk: AnalyzedChunk = { ...input };
  const base = chunk.base ?? "";
  chunk.base = base;
  if (!chunk.source) {
    if (base === "\n") chunk.source = "newline";
    else if (base.length > 0 && /^\s+$/.test(base)) chunk.source = "space";
    else if (base.length > 0 && isKanaText(base)) chunk.source = "kana";
    else if (base.length > 0 && /^[\x20-\x7e]+$/.test(base)) chunk.source = "ascii";
    else if (chunk.kana) chunk.source = "word";
    else chunk.source = looksLikePunctuation(base) ? "punctuation" : "unknown";
  }

  let reading = chunk.kana;
  // 与表层文本相同的读音绝不会绘制为注音。
  if (reading === base) reading = base;
  let segments = normalizeSegments(base, reading, chunk.segments);
  if (chunk.segments && chunk.segments.length > 0 && !reading) {
    const derivedReading = chunk.segments.map((segment) => segment.kana).join("");
    segments = normalizeSegments(base, derivedReading, chunk.segments);
    if (segments) reading = derivedReading;
  }

  let mode = chunk.rubyMode;
  if (mode === ("auto" as RubyMode | undefined)) mode = undefined;
  if (!mode) mode = segments ? "aligned" : reading && reading !== base ? defaults.defaultMode : undefined;
  if (defaults.rubyMode !== "auto" && reading && reading !== base) {
    if (defaults.rubyMode === "aligned") mode = segments ? "aligned" : "center";
    else mode = defaults.rubyMode;
  }
  if (mode === "aligned" && !segments) mode = "center";
  if (reading === base) {
    // 纯假名词会保留读音用于音高/罗马音，但不显示注音框。
    chunk.rubyMode = undefined;
    delete chunk.segments;
    chunk.kana = reading;
  } else {
    chunk.kana = reading;
    chunk.rubyMode = mode;
    if (mode === "aligned" && segments) chunk.segments = segments;
    else delete chunk.segments;
  }

  if (!chunk.pitch) {
    const pitchSource =
      chunk.accent !== undefined || chunk.tone !== undefined
        ? { accent: chunk.accent, tone: chunk.tone }
        : undefined;
    const pitch = pitchSource ? parsePitch(pitchSource, countMoras(chunk.kana ?? base)) : undefined;
    if (pitch) chunk.pitch = pitch;
  }
  if (chunk.pitch && chunk.pos && NON_ACCENT_POS.has(chunk.pos) && !chunk.pitchDerived) {
    delete chunk.pitch;
  }

  if (chunk.romaji === undefined) {
    if (chunk.source === "space" || chunk.source === "newline") chunk.romaji = "";
    else if (chunk.kana) chunk.romaji = kanaToRomaji(chunk.kana);
    else if (chunk.source === "ascii") chunk.romaji = base;
    else if (chunk.source === "punctuation") {
      chunk.romaji = Array.from(base).map(punctuationToRomaji).join("");
    } else if (chunk.source === "kana") chunk.romaji = kanaToRomaji(base);
    else chunk.romaji = "";
  }

  if (!chunk.joinRomaji) {
    if (chunk.source === "space" || chunk.source === "newline" || chunk.source === "kana") {
      chunk.joinRomaji = "none";
    } else if (chunk.source === "punctuation") chunk.joinRomaji = "none";
    else chunk.joinRomaji = "space";
  }
  if (chunk.dictionary === undefined) chunk.dictionary = Boolean(chunk.kana);
  return chunk;
}

/** 将原始文本或显式分块统一为带句子音高的规范化分块，并生成对应的分析结果。 */
function normalizeInput(
  input: string | AnalyzedChunk[],
  options: ResolvedRubyOptions,
): { chunks: AnalyzedChunk[]; analyzed: AnalyzedText } {
  if (typeof input === "string") {
    const analyzed = analyze(input, {
      dictionary: options.dictionary,
      useDictionary: options.useDictionary,
    });
    const chunks = assignSentencePitch(analyzed.chunks).map((chunk) =>
      normalizeChunk(chunk, { rubyMode: options.rubyMode, defaultMode: "center" }),
    );
    return {
      chunks,
      analyzed: { ...analyzed, chunks, romaji: analyzed.romaji || joinChunksRomaji(chunks) },
    };
  }
  const chunks = assignSentencePitch(input).map((chunk) =>
    normalizeChunk(chunk, { rubyMode: options.rubyMode, defaultMode: "center" }),
  );
  const text = chunks.map((chunk) => chunk.base).join("");
  const analyzed: AnalyzedText = {
    text,
    kana: chunks
      .filter((chunk) => chunk.source !== "space" && chunk.source !== "newline")
      .map((chunk) => chunk.kana ?? chunk.base)
      .join(""),
    romaji: joinChunksRomaji(chunks),
    chunks,
    source: "raw",
    unknownKanji: [],
  };
  return { chunks, analyzed };
}

/** 根据分块是否含可见注音或音高，结合选项计算纵向布局所需的上下轨道与文本行度量。 */
function computeMetrics(
  chunks: AnalyzedChunk[],
  options: ResolvedRubyOptions,
): RubyVerticalMetrics {
  const { fontSize, kanaFontSize: kanaSize, romajiFontSize: romajiSize, showRuby, toneMode } = options;
  const hasVisibleRuby = chunks.some((chunk) => {
    if (!showRuby) return false;
    if (chunk.rubyMode === "aligned" && chunk.segments) {
      return chunk.segments.some((segment) => segment.kana !== segment.base);
    }
    return Boolean(chunk.kana && chunk.kana !== chunk.base);
  });
  const hasPitch = chunks.some((chunk) => (chunk.pitch?.moras.length ?? 0) > 0);
  const accentLine = toneMode === "line" || toneMode === "simple";
  const bandActive = showRuby && (hasVisibleRuby || (accentLine && hasPitch));
  const mainHeight = fontSize * 1.12;

  if (bandActive) {
    // `.char` 行盒：假名的 line-height 为 40、font-size 为 28。
    // 边框贴在该盒的上下边缘，过渡处使用 1px 左边框，
    // 而不是斜线或圆角折线。
    // 顶部音轨绘制在行盒上边缘上方 1px 处；为首行预留这 1px，
    // 避免 SVG/Canvas 的场景上边界把第一行的高音轨裁掉。
    const bandTop = accentLine && hasPitch ? 1 : 0;
    const bandHeight = (kanaSize * 40) / 28;
    const rubyBaseline = bandTop + bandHeight * 0.7875;
    const topRailY = bandTop;
    const bottomRailY = bandTop + bandHeight;
    const mainTop = bandTop + bandHeight + fontSize * 0.06;
    const mainBaseline = mainTop + fontSize * 0.9;
    const romajiTop = mainTop + mainHeight + fontSize * 0.02;
    const romajiBaseline = romajiTop + romajiSize * 0.88;
    const romajiHeight = romajiSize * 1.16;
    const bottomPad = fontSize * 0.06;
    const totalHeight =
      mainTop + mainHeight + (options.showRomaji ? fontSize * 0.02 + romajiHeight : 0) + bottomPad;
    return {
      bandActive,
      bandTop,
      bandHeight,
      rubyBaseline,
      topRailY,
      bottomRailY,
      mainTop,
      mainBaseline,
      mainHeight,
      romajiTop,
      romajiBaseline,
      romajiHeight,
      totalHeight,
      kanaSize,
      romajiSize,
      fontSize,
    };
  }

  const topPad = accentLine && hasPitch ? (toneMode === "line" ? fontSize * 0.32 : fontSize * 0.26) : 0;
  const mainTop = topPad;
  const mainBaseline = mainTop + fontSize * 0.9;
  const topRailY = accentLine ? mainTop - fontSize * 0.08 : mainTop;
  const bottomRailY = accentLine ? mainBaseline + fontSize * 0.14 : mainBaseline;
  const romajiTop = mainTop + mainHeight + fontSize * 0.02;
  const romajiBaseline = romajiTop + romajiSize * 0.88;
  const romajiHeight = romajiSize * 1.16;
  const bottomPad = accentLine
    ? toneMode === "line"
      ? fontSize * 0.24
      : fontSize * 0.06
    : fontSize * 0.06;
  const totalHeight =
    mainTop + mainHeight + (options.showRomaji ? fontSize * 0.02 + romajiHeight : 0) + bottomPad;
  return {
    bandActive,
    bandTop: 0,
    bandHeight: 0,
    rubyBaseline: mainBaseline,
    topRailY,
    bottomRailY,
    mainTop,
    mainBaseline,
    mainHeight,
    romajiTop,
    romajiBaseline,
    romajiHeight,
    totalHeight,
    kanaSize,
    romajiSize,
    fontSize,
  };
}

interface PlanContext {
  measure: MeasureText;
  options: ResolvedRubyOptions;
  metrics: RubyVerticalMetrics;
}

interface SubboxPlan {
  base: string;
  baseX: number;
  baseW: number;
  needsRuby: boolean;
  reading?: string;
  readingForPitch: string;
  kanaMode?: "center" | "distributed";
  width: number;
  height: number;
  moras: PlacedMora[];
  accent?: PlacedRubySegment["accent"];
  baseWeight: number;
  kanaWeight: number;
  kanaLetterSpacing: number;
}

/** 测量文本在指定字号、字体族与字重下的宽度，并计入字符间距。 */
function textWidth(
  measure: MeasureText,
  text: string,
  size: number,
  family: string,
  weight: number,
  letterSpacing = 0,
): number {
  const count = Array.from(text).length;
  const extra = count > 1 ? letterSpacing * (count - 1) : 0;
  return measure(text, { size, family, weight }) + extra;
}

/** 计算单个子框的基字、假名、音高轨道和数字徽标的尺寸与位置，生成子框布局计划。 */
function planSubbox(
  base: string,
  readingText: string | undefined,
  pitch: PitchData | undefined,
  options: {
    includeParticle: boolean;
    toneMode: ToneMode;
    keyBorder: boolean;
    baseWeight: number;
    kanaWeight: number;
    hasKana?: boolean;
    kanaMode?: "center" | "distributed";
    readingForPitch?: string;
    /** 同一句音高轨道上前一个词元的最后一个音拍的音调。 */
    pitchPreviousTone?: number;
    /** 数字模式徽标所使用的词自身音调曲线。 */
    numberPitch?: PitchData;
    /** 为此子框绘制数字徽标。 */
    showNumber?: boolean;
    /** 将数字徽标放在句子正文基线上，而不是注音行上。 */
    numberOnMain?: boolean;
  },
  ctx: PlanContext,
): SubboxPlan {
  const { measure, options: resolved, metrics } = ctx;
  const fontSize = resolved.fontSize;
  const kanaSize = resolved.kanaFontSize;
  const kanaLS = resolved.kanaLetterSpacing;
  const baseW = textWidth(
    measure,
    base,
    fontSize,
    resolved.fontFamily,
    options.baseWeight,
    resolved.letterSpacing,
  );
  const kanaShown = options.hasKana === true && Boolean(readingText);
  const reading = readingText ?? (kanaShown ? readingText : undefined);
  const moraTexts = kanaShown && reading ? splitMoras(reading) : [];
  const moraNaturalWidths = moraTexts.map((mora) =>
    textWidth(
      measure,
      mora,
      kanaSize,
      resolved.kanaFontFamily,
      options.kanaWeight,
      kanaLS,
    ),
  );
  const intraGaps = Math.max(0, moraTexts.length - 1) * kanaLS;
  const naturalKanaW = moraNaturalWidths.reduce((sum, width) => sum + width, 0) + intraGaps;
  const kanaMode = kanaShown ? (options.kanaMode ?? "center") : undefined;
  let coreW: number;
  let baseX: number;
  let kanaRegionX = 0;
  let kanaRegionW = 0;
  if (kanaShown) {
    coreW = Math.max(baseW, naturalKanaW);
    baseX = (coreW - baseW) / 2;
    if (kanaMode === "distributed") {
      kanaRegionX = 0;
      kanaRegionW = coreW;
    } else {
      kanaRegionX = (coreW - naturalKanaW) / 2;
      kanaRegionW = naturalKanaW;
    }
  } else {
    coreW = baseW;
    baseX = 0;
  }

  const toneBits = pitch?.moras ?? [];
  const hasAccent = toneBits.length > 0 && options.toneMode !== "none";
  const moras: PlacedMora[] = [];
  if (kanaShown) {
    if (kanaMode === "distributed") {
      const cellWidth = coreW / moraTexts.length;
      moraTexts.forEach((mora, index) => {
        const width = moraNaturalWidths[index]!;
        const start = index * cellWidth;
        const end = (index + 1) * cellWidth;
        moras.push({
          text: mora,
          x: start + (cellWidth - width) / 2,
          width,
          high: Boolean(toneBits[index]),
          cellStart: start,
          cellEnd: end,
        });
      });
    } else {
      let cursor = kanaRegionX;
      moraTexts.forEach((mora, index) => {
        const width = moraNaturalWidths[index]!;
        const cellStart = cursor;
        const end = cursor + width;
        const cellEnd = index < moraTexts.length - 1 ? end + kanaLS : end;
        moras.push({
          text: mora,
          x: cursor,
          width,
          high: Boolean(toneBits[index]),
          cellStart,
          cellEnd,
        });
        cursor = cellEnd;
      });
    }
  }

  // 折叠音高轮廓使用的单元格。显示假名时，它们跟随假名单元格
  // （包括小假名音拍组）；否则将基字划分为等宽单元格
  // （纯假名词的等宽效果已经足够自然）。
  const pitchCells: Array<{ x0: number; x1: number; high: boolean }> = [];
  if (toneBits.length > 0) {
    if (kanaShown && moras.length === toneBits.length) {
      for (const mora of moras) {
        pitchCells.push({ x0: mora.cellStart, x1: mora.cellEnd, high: mora.high });
      }
    } else if (kanaShown && moras.length > 0) {
      const start = moras[0]!.cellStart;
      const end = moras[moras.length - 1]!.cellEnd;
      const cell = (end - start) / toneBits.length;
      toneBits.forEach((bit, index) => {
        pitchCells.push({ x0: start + index * cell, x1: start + (index + 1) * cell, high: Boolean(bit) });
      });
    } else {
      const cell = baseW / toneBits.length;
      toneBits.forEach((bit, index) => {
        pitchCells.push({ x0: baseX + index * cell, x1: baseX + (index + 1) * cell, high: Boolean(bit) });
      });
    }
  }

  const particleW =
    hasAccent && options.toneMode === "line" && options.includeParticle && pitch
      ? kanaSize * resolved.particleWidth
      : 0;
  const accentSpanX = pitchCells[0]?.x0 ?? baseX;
  const accentSpanW = pitchCells.length > 0 ? pitchCells[pitchCells.length - 1]!.x1 - accentSpanX : baseW;
  const lineAccentEnd = accentSpanX + accentSpanW + particleW;

  const numberPitch = options.numberPitch ?? pitch;
  const numberText =
    // 在拆分（aligned）的词中，重音徽标只应附在最后一段之后；
    // 前面的各段仍属于同一段读音。
    hasAccent &&
    options.toneMode === "number" &&
    numberPitch &&
    options.includeParticle &&
    options.showNumber !== false
      ? accentGlyph(pitchToToneNumber(numberPitch))
      : "";
  const numberOnMain = options.numberOnMain === true;
  const numberSize = kanaShown && !numberOnMain ? kanaSize : fontSize * 0.56;
  const numberW = numberText
    ? measure(numberText, {
        size: numberSize,
        family: resolved.kanaFontFamily,
        weight: options.kanaWeight,
      })
    : 0;
  const numberGap = numberText
    ? numberOnMain
      ? fontSize * 0.08
      : kanaShown
        ? (kanaSize * 10) / 28
        : fontSize * 0.16
    : 0;
  const numberX =
    kanaShown && !numberOnMain
      ? kanaRegionX + kanaRegionW + numberGap
      : baseX + baseW + numberGap;

  let minX = Math.min(0, baseX, kanaShown ? kanaRegionX : 0);
  let maxX = Math.max(coreW, baseX + baseW, kanaShown ? kanaRegionX + kanaRegionW : 0);
  if (hasAccent) {
    if (options.toneMode === "line") {
      minX = Math.min(minX, accentSpanX);
      maxX = Math.max(maxX, lineAccentEnd);
    } else if (options.toneMode === "number") {
      minX = Math.min(minX, numberX);
      maxX = Math.max(maxX, numberX + numberW);
    }
  }
  const keyPad = options.keyBorder ? 4 : 0;
  const width = maxX - minX + keyPad * 2;
  const shift = -minX + keyPad;
  /** 将子框内部坐标平移为最终放置坐标。 */
  const sx = (value: number) => value + shift;

  const placedMoras: PlacedMora[] = moras.map((mora) => ({
    ...mora,
    x: sx(mora.x),
    cellStart: sx(mora.cellStart),
    cellEnd: sx(mora.cellEnd),
  }));
  const placedBaseX = sx(baseX);
  const placedPitchCells = pitchCells.map((cell) => ({
    x0: sx(cell.x0),
    x1: sx(cell.x1),
    high: cell.high,
  }));
  /**
   * 在句子中，音高线必须从一个词框一直延伸到下一个词框。注音单元格
   * 仅覆盖（可能更窄且居中的）假名区域，过去会在汉字词旁边
   * 留下可见空隙。因此将音高轨道的第一/最后一个单元格扩展到
   * 整个子框宽度；内部音调变化仍保留在其音拍边界上。
   * 对于孤立词，这也能保持边框几何尺寸，同时让末尾助词
   * 从词框边缘开始。
   *
   * @param cells 需要扩展首尾范围的音高单元格列表。
   * @returns 扩展首尾单元格后的音高单元格列表。
   */
  const extendPitchCells = (
    cells: Array<{ x0: number; x1: number; high: boolean }>,
  ): Array<{ x0: number; x1: number; high: boolean }> => {
    if (cells.length === 0) return cells;
    if (cells.length === 1) {
      const only = cells[0]!;
      cells[0] = {
        ...only,
        x0: Math.min(only.x0, sx(0)),
        x1: Math.max(only.x1, sx(coreW)),
      };
      return cells;
    }
    const first = cells[0]!;
    const last = cells[cells.length - 1]!;
    cells[0] = { ...first, x0: Math.min(first.x0, sx(0)) };
    cells[cells.length - 1] = { ...last, x1: Math.max(last.x1, sx(coreW)) };
    return cells;
  };

  let accent: SubboxPlan["accent"];
  if (hasAccent && pitch) {
    const toneMode = options.toneMode;
    const topY = metrics.topRailY;
    const bottomY = metrics.bottomRailY;
    accent = { topY, bottomY };
    if (toneMode === "line" && placedPitchCells.length > 0) {
      let cells = placedPitchCells.map((cell) => ({ x0: cell.x0, x1: cell.x1, high: cell.high }));
      cells = extendPitchCells(cells);
      if (particleW > 0 && options.includeParticle) {
        const last = cells[cells.length - 1]!;
        cells = [...cells, { x0: last.x1, x1: last.x1 + particleW, high: pitch.particle === 1 }];
      }
      // CSS 的 `.topTone` / `.bottomTone` 边框与 `.changeTone` 左边框。
      // 矩形能让 1px 边缘保持锐利、方正，与 CSS 完全一致。
      const rails: Array<[number, number, number, number]> = [];
      let previousTone = options.pitchPreviousTone;
      for (const cell of cells) {
        const width = cell.x1 - cell.x0;
        if (cell.high) rails.push([cell.x0, topY - 1, width, 1]);
        else rails.push([cell.x0, bottomY, width, 1]);
        const currentTone = cell.high ? 1 : 0;
        if (previousTone !== undefined && previousTone !== currentTone) {
          rails.push([cell.x0 - 1, topY - 1, 1, bottomY - topY + 2]);
        }
        previousTone = currentTone;
      }
      accent.rails = rails.filter(([, , width]) => width > 0);
    } else if (toneMode === "simple" && placedPitchCells.length > 0) {
      let cells = placedPitchCells.map((cell) => ({ x0: cell.x0, x1: cell.x1, high: cell.high }));
      // 虚拟的尾部单元格只对孤立词有意义。在多词元句子中，
      // 实际的助词词元会延续音高，边界过渡则绘制在
      // 后续分块上。
      if (options.includeParticle && resolved.particleWidth > 0) {
        const last = cells[cells.length - 1]!;
        cells = [...cells, { x0: last.x1, x1: last.x1, high: pitch.particle === 1 }];
      }
      // 角标式简标需要跨分块比较相邻音拍，统一到行排版阶段计算并绘制。
      accent.simpleCells = cells;
    } else if (toneMode === "number" && numberText) {
      accent.number = {
        text: numberText,
        x: sx(numberX),
        baseline:
          kanaShown && !numberOnMain
            ? metrics.rubyBaseline
            : metrics.mainBaseline - fontSize * 0.03,
        size: numberSize,
        width: numberW,
      };
    }
  }

  return {
    base,
    baseX: placedBaseX,
    baseW,
    needsRuby: kanaShown,
    reading: kanaShown ? reading : undefined,
    readingForPitch: options.readingForPitch ?? (reading ?? base),
    kanaMode,
    width,
    height: metrics.totalHeight,
    moras: placedMoras,
    accent,
    baseWeight: options.baseWeight,
    kanaWeight: options.kanaWeight,
    kanaLetterSpacing: kanaLS,
  };
}

/** 将整词音高数据按显式注音分段拆分，分配各段音拍位并标记末段助词位置。 */
function splitSegmentPitch(
  pitch: PitchData | undefined,
  segments: RubySegment[],
): Array<{ pitch?: PitchData; includeParticle: boolean; isLast: boolean }> {
  if (!pitch) return segments.map((_, index) => ({ includeParticle: index === segments.length - 1, isLast: index === segments.length - 1 }));
  let offset = 0;
  return segments.map((segment, index) => {
    const moraCount = countMoras(segment.kana);
    const isLast = index === segments.length - 1;
    const moras: number[] = [];
    for (let i = 0; i < moraCount; i++) moras.push(pitch.moras[offset + i] ?? 0);
    offset += moraCount;
    return {
      pitch: { moras, particle: isLast ? pitch.particle : moras[moras.length - 1] ?? 0, accent: pitch.accent },
      includeParticle: isLast,
      isLast,
    };
  });
}

interface ChunkPlan {
  chunkIndex: number;
  chunk: AnalyzedChunk;
  kind: "box" | "space" | "newline";
  plans: SubboxPlan[];
  contentWidth: number;
  outerWidth: number;
  marginLeft: number;
  marginRight: number;
  paddingLeft: number;
  paddingRight: number;
}

/** 根据分块类型与样式构建排版计划：换行和空白单独处理，文本分块生成一个或多个子框计划。 */
function buildChunkPlan(
  chunk: AnalyzedChunk,
  chunkIndex: number,
  ctx: PlanContext,
): ChunkPlan {
  const { measure, options, metrics } = ctx;
  const style = chunk.style ?? {};
  const marginLeft = style.marginLeft ?? 0;
  const marginRight = style.marginRight ?? 0;
  const paddingLeft = style.paddingLeft ?? 0;
  const paddingRight = style.paddingRight ?? 0;
  const baseWeight = style.fontWeight ?? options.fontWeight;
  const kanaWeight = style.fontWeight ?? options.kanaFontWeight;

  if (chunk.source === "newline" || chunk.base === "\n") {
    return {
      chunkIndex,
      chunk,
      kind: "newline",
      plans: [],
      contentWidth: 0,
      outerWidth: 0,
      marginLeft: 0,
      marginRight: 0,
      paddingLeft: 0,
      paddingRight: 0,
    };
  }
  if (chunk.source === "space" || (chunk.base.length > 0 && /^\s+$/.test(chunk.base))) {
    const width = textWidth(measure, chunk.base, options.fontSize, options.fontFamily, options.fontWeight, options.letterSpacing);
    return {
      chunkIndex,
      chunk,
      kind: "space",
      plans: [],
      contentWidth: width,
      outerWidth: width,
      marginLeft: 0,
      marginRight: 0,
      paddingLeft: 0,
      paddingRight: 0,
    };
  }

  const toneMode = options.toneMode;
  const keyBorder = style.keyBorder === true;
  const plans: SubboxPlan[] = [];
  // 数字徽标按词标注：使用词自身的音调曲线，而不是“词＋助词”的音调组曲线。
  // 助词、助动词、标点的音高是从前词推导出来的（pitchDerived），不单独标数字。
  const wordPitch = chunk.pitch;
  const showWordNumber =
    wordPitch !== undefined && chunk.pitchDerived !== true && chunk.pitchBridge !== true;

  if (chunk.rubyMode === "aligned" && chunk.segments && chunk.segments.length > 0) {
    const pitchParts = splitSegmentPitch(chunk.pitch, chunk.segments);
    let previousTone = chunk.pitchPreviousTone;
    chunk.segments.forEach((segment, index) => {
      const part = pitchParts[index]!;
      const showSegmentKana = options.showRuby && segment.kana !== segment.base;
      const segmentMode = segment.rubyMode ?? "center";
      const plan = planSubbox(
        segment.base,
        showSegmentKana ? segment.kana : undefined,
        part.pitch,
        {
          includeParticle: part.includeParticle,
          toneMode,
          keyBorder,
          baseWeight,
          kanaWeight,
          hasKana: showSegmentKana,
          kanaMode: segmentMode,
          readingForPitch: segment.kana,
          ...(previousTone !== undefined ? { pitchPreviousTone: previousTone } : {}),
          numberPitch: wordPitch,
          showNumber: part.isLast && showWordNumber,
          numberOnMain: part.isLast && showWordNumber,
        },
        ctx,
      );
      plans.push(plan);
      if (part.pitch && part.pitch.moras.length > 0) {
        previousTone = part.pitch.moras[part.pitch.moras.length - 1]!;
      }
    });
  } else {
    const reading = chunk.kana && chunk.kana !== chunk.base ? chunk.kana : undefined;
    const showKana = options.showRuby && Boolean(reading);
    const mode =
      chunk.rubyMode === "distributed" ? "distributed" : "center";
    const plan = planSubbox(
      chunk.base,
      showKana ? reading : undefined,
      chunk.pitch,
      {
        includeParticle: true,
        toneMode,
        keyBorder,
        baseWeight,
        kanaWeight,
        hasKana: showKana,
        kanaMode: mode,
        readingForPitch: chunk.kana ?? chunk.base,
        ...(chunk.pitchPreviousTone !== undefined ? { pitchPreviousTone: chunk.pitchPreviousTone } : {}),
        numberPitch: wordPitch,
        showNumber: showWordNumber,
        numberOnMain: showWordNumber,
      },
      ctx,
    );
    plans.push(plan);
  }

  const contentWidth = plans.reduce((sum, plan) => sum + plan.width, 0);
  const outerWidth = marginLeft + paddingLeft + contentWidth + paddingRight + marginRight;
  return {
    chunkIndex,
    chunk,
    kind: "box",
    plans,
    contentWidth,
    outerWidth,
    marginLeft,
    marginRight,
    paddingLeft,
    paddingRight,
  };
}

/** 在文本非空时向场景图元列表追加左对齐文本，并应用可选字间距与透明度。 */
function appendText(
  primitives: ScenePrimitive[],
  text: string,
  x: number,
  baseline: number,
  size: number,
  family: string,
  weight: number,
  color: string,
  opacity: number,
  letterSpacing?: number,
): void {
  if (!text) return;
  const primitive: TextPrimitive = {
    type: "text",
    x,
    y: baseline,
    text,
    size,
    family,
    weight,
    color,
    align: "left",
  };
  if (letterSpacing) primitive.letterSpacing = letterSpacing;
  if (opacity < 1) primitive.opacity = Math.max(0, opacity);
  primitives.push(primitive);
}

/** 根据分块计划生成背景、边框、基字、注音、音高和数字图元，并返回完整的放置框及分段记录。 */
function emitChunk(
  plan: ChunkPlan,
  placement: {
    boxX: number;
    boxY: number;
    contentX: number;
    lineIndex: number;
    boxId: number;
  },
  ctx: PlanContext,
  primitives: ScenePrimitive[],
): PlacedRubyBox {
  const { options, metrics, measure } = ctx;
  const { chunk } = plan;
  const style = chunk.style ?? {};
  const opacity = style.opacity ?? 1;
  const baseColor = style.color ?? options.color;
  const kanaColor = style.color ?? options.kanaColor;
  const accentColor = options.toneColor;
  const contentOriginX = placement.contentX;
  const segments: PlacedRubySegment[] = [];
  let cursor = contentOriginX;

  // 1. 背景覆盖假名和基字，不包含罗马音辅助行。
  if (style.background) {
    const bgLeft = placement.boxX + plan.marginLeft;
    const bgWidth = plan.paddingLeft + plan.contentWidth + plan.paddingRight;
    const bgTop =
      placement.boxY +
      (metrics.bandActive
        ? Math.max(0, Math.min(metrics.bandTop, metrics.topRailY) - 2)
        : metrics.mainTop - 2);
    const bgBottom = placement.boxY + metrics.mainTop + metrics.mainHeight + 2;
    const rect: ScenePrimitive = {
      type: "rect",
      x: bgLeft,
      y: bgTop,
      w: bgWidth,
      h: bgBottom - bgTop,
      r: 5,
      fill: style.background,
    };
    if (opacity < 1) rect.opacity = opacity;
    primitives.push(rect);
  }

  // 2. 基字文本周围的按键边框和下划线。
  for (const sub of plan.plans) {
    const segX = cursor;
    const baseX = segX + sub.baseX;
    if (style.keyBorder && sub.base.trim().length > 0) {
      const rect: ScenePrimitive = {
        type: "rect",
        x: baseX - 4,
        y: placement.boxY + metrics.mainBaseline - options.fontSize * 0.86 - 2,
        w: sub.baseW + 8,
        h: options.fontSize * 1.02 + 4,
        r: 2,
        stroke: baseColor,
        strokeWidth: 1.25,
      };
      if (opacity < 1) rect.opacity = opacity;
      primitives.push(rect);
    }
    if (style.underline) {
      const line: ScenePrimitive = {
        type: "line",
        x1: baseX,
        y1: placement.boxY + metrics.mainBaseline + options.fontSize * 0.14,
        x2: baseX + sub.baseW,
        y2: placement.boxY + metrics.mainBaseline + options.fontSize * 0.14,
        color: baseColor,
        width: 1.4,
      };
      if (opacity < 1) line.opacity = opacity;
      primitives.push(line);
    }
  }

  // 3. 文本、注音、重音、数字。
  for (const sub of plan.plans) {
    const segX = cursor;
    const baseX = segX + sub.baseX;
    const baseBaseline = placement.boxY + metrics.mainBaseline;
    appendText(
      primitives,
      sub.base,
      baseX,
      baseBaseline,
      options.fontSize,
      options.fontFamily,
      sub.baseWeight,
      baseColor,
      opacity,
      options.letterSpacing || undefined,
    );

    if (sub.needsRuby && sub.reading) {
      const rubyBaseline = placement.boxY + metrics.rubyBaseline;
      for (const mora of sub.moras) {
        appendText(
          primitives,
          mora.text,
          segX + mora.x,
          rubyBaseline,
          options.kanaFontSize,
          options.kanaFontFamily,
          sub.kanaWeight,
          kanaColor,
          opacity,
          sub.kanaLetterSpacing || undefined,
        );
      }
    }

    if (sub.accent) {
      if (sub.accent.polyline && sub.accent.polyline.length > 1) {
        const pl: ScenePrimitive = {
          type: "polyline",
          points: sub.accent.polyline.map(([x, y]) => [segX + x, placement.boxY + y] as [number, number]),
          color: accentColor,
          width: options.toneLineWidth,
        };
        if (opacity < 1) pl.opacity = opacity;
        primitives.push(pl);
      }
      if (sub.accent.rails) {
        for (const [x, y, width, height] of sub.accent.rails) {
          const rect: ScenePrimitive = {
            type: "rect",
            x: segX + x,
            y: placement.boxY + y,
            w: width,
            h: height,
            fill: accentColor,
          };
          if (opacity < 1) rect.opacity = opacity;
          primitives.push(rect);
        }
      }
      if (sub.accent.number) {
        appendText(
          primitives,
          sub.accent.number.text,
          segX + sub.accent.number.x,
          placement.boxY + sub.accent.number.baseline,
          sub.accent.number.size,
          options.kanaFontFamily,
          sub.kanaWeight,
          accentColor,
          opacity,
        );
      }
    }

    segments.push({
      base: sub.base,
      ...(sub.reading ? { kana: sub.reading } : {}),
      reading: sub.readingForPitch,
      ...(sub.kanaMode ? { mode: sub.kanaMode } : {}),
      x: segX,
      y: placement.boxY,
      width: sub.width,
      height: sub.height,
      baseX,
      baseWidth: sub.baseW,
      baseBaseline,
      ...(sub.needsRuby
        ? {
            rubyX: segX + sub.moras[0]!.cellStart,
            rubyWidth: sub.moras[sub.moras.length - 1]!.cellEnd - sub.moras[0]!.cellStart,
            rubyBaseline: placement.boxY + metrics.rubyBaseline,
          }
        : {}),
      kanaShown: sub.needsRuby,
      moras: sub.moras.map((mora) => ({
        ...mora,
        x: segX + mora.x,
        cellStart: segX + mora.cellStart,
        cellEnd: segX + mora.cellEnd,
      })),
      ...(sub.accent
        ? {
            accent: {
              topY: placement.boxY + sub.accent.topY,
              bottomY: placement.boxY + sub.accent.bottomY,
              ...(sub.accent.polyline
                ? {
                    polyline: sub.accent.polyline.map(
                      ([x, y]) => [segX + x, placement.boxY + y] as [number, number],
                    ),
                  }
                : {}),
              ...(sub.accent.rails
                ? {
                    rails: sub.accent.rails.map(
                      ([x, y, width, height]) =>
                        [segX + x, placement.boxY + y, width, height] as [number, number, number, number],
                    ),
                  }
                : {}),
              ...(sub.accent.simpleCells
                ? {
                    simpleCells: sub.accent.simpleCells.map((cell) => ({
                      x0: segX + cell.x0,
                      x1: segX + cell.x1,
                      high: cell.high,
                    })),
                    simpleLines: [],
                    simpleRises: [],
                    simpleDrops: [],
                  }
                : {}),
              ...(sub.accent.number
                ? {
                    number: {
                      text: sub.accent.number.text,
                      x: segX + sub.accent.number.x,
                      baseline: placement.boxY + sub.accent.number.baseline,
                      size: sub.accent.number.size,
                      width: sub.accent.number.width,
                    },
                  }
                : {}),
            },
          }
        : {}),
    });
    cursor += sub.width;
  }

  const first = segments[0]!;
  const last = segments[segments.length - 1]!;
  const box: PlacedRubyBox = {
    boxId: placement.boxId,
    chunkIndex: plan.chunkIndex,
    lineIndex: placement.lineIndex,
    base: chunk.base,
    ...(chunk.kana && chunk.kana !== chunk.base ? { kana: chunk.kana } : {}),
    romaji: chunk.romaji,
    ...(chunk.rubyMode ? { rubyMode: chunk.rubyMode } : {}),
    x: placement.boxX,
    y: placement.boxY,
    width: plan.outerWidth,
    height: metrics.totalHeight,
    contentX: placement.contentX,
    contentWidth: plan.contentWidth,
    baseX: first.baseX,
    baseWidth: last.baseX + last.baseWidth - first.baseX,
    baseBaseline: metrics.mainBaseline + placement.boxY,
    segments,
    ...(chunk.style ? { style: chunk.style } : {}),
    chunk,
    ...(chunk.action
      ? {
          hitbox: {
            x: placement.boxX,
            y: placement.boxY,
            w: plan.outerWidth,
            h: metrics.totalHeight,
            action: chunk.action,
          },
        }
      : {}),
  };
  return box;
}

/** 判断文本是否以允许悬挂的闭合标点开头。 */
function isHangingPunctuation(base: string): boolean {
  const first = Array.from(base)[0];
  return Boolean(first && CLOSING_PUNCTUATION.has(first));
}

/**
 * 判断两个水平框是否重叠。
 *
 * @param a 第一个框，使用 `x` 与 `width` 表示水平范围。
 * @param b 第二个框，使用 `x` 与 `width` 表示水平范围。
 * @returns 两个框在水平方向存在超过 0.001 容差的重叠时返回 `true`，否则返回 `false`。
 */
function boxesOverlap(a: { x: number; width: number }, b: { x: number; width: number }): boolean {
  return a.x + a.width > b.x + 0.001 && b.x + b.width > a.x + 0.001;
}

/**
 * 使用注音、音高重音和罗马音排版日语文本，是重载导出函数的实际实现。
 * 当 `writingMode` 为 `vertical-rl` 时切换到从右到左的竖排引擎。
 *
 * 传入字符串时使用本地词典与 IPADIC 分析，传入分块数组时使用显式标注。
 * 返回的几何信息公开每个框和分段，方便调用方检查悬出、构建命中区域
 * 或交给其他渲染器使用。
 *
 * @param input 待排版的日语文本或显式标注的分块数组。
 * @param measure 文本宽度度量函数。
 * @param options 注音、音标、罗马音、字体与换行等排版选项；省略时使用默认值。
 * @returns 包含行、框、分段、图元、命中区域、分析结果及纵向度量的排版结果。
 */
function layoutRubyTextImpl(
  input: string | AnalyzedChunk[],
  measure: MeasureText,
  options: RubyTextLayoutOptions = {},
): RubyTextLayout {
  const fontSize = options.fontSize ?? 28;
  const resolved = resolveOptions(options, fontSize);
  const { chunks, analyzed } = normalizeInput(input, resolved);
  // 虚拟的“后续助词”单元格能让孤立词上的平板型/尾高型区别可见。
  // 在句子中，它会在每个实词后面增加多余空格，
  // 因此仅对单词排版自动启用。
  const lexicalChunks = chunks.filter(
    (chunk) =>
      chunk.source !== "space" &&
      chunk.source !== "newline" &&
      chunk.source !== "punctuation" &&
      chunk.source !== "ascii",
  );
  if (options.particleWidth === undefined && lexicalChunks.length > 1) {
    resolved.particleWidth = 0;
  }
  if (resolved.writingMode === "vertical-rl") {
    return layoutVerticalRubyText(chunks, analyzed, measure, resolved);
  }
  const metrics = computeMetrics(chunks, resolved);
  const ctx: PlanContext = { measure, options: resolved, metrics };

  const chunkPlans = chunks.map((chunk, index) => buildChunkPlan(chunk, index, ctx));
  const wrap = resolved.wrap && resolved.maxWidth !== undefined;

  interface LineBucket {
    plans: Array<{ plan: ChunkPlan; gap: number }>;
    chunks: AnalyzedChunk[];
    width: number;
  }
  const buckets: LineBucket[] = [];
  let current: LineBucket = { plans: [], chunks: [], width: 0 };
  let pendingSpaceWidth = 0;
  let pendingSpaceChunks: ChunkPlan[] = [];

  /** 结束当前行，将当前行内容加入行桶并重置待处理空白。 */
  const pushCurrent = () => {
    buckets.push(current);
    current = { plans: [], chunks: [], width: 0 };
    pendingSpaceWidth = 0;
    pendingSpaceChunks = [];
  };

  for (const plan of chunkPlans) {
    if (plan.kind === "newline") {
      pushCurrent();
      continue;
    }
    if (plan.kind === "space") {
      if (current.plans.length > 0) {
        pendingSpaceWidth += plan.outerWidth;
        pendingSpaceChunks.push(plan);
      }
      continue;
    }
    const isFirst = current.plans.length === 0;
    const gap = isFirst ? 0 : resolved.tokenGap + pendingSpaceWidth;
    const needed = current.width + gap + plan.outerWidth;
    const exceeds = resolved.maxWidth !== undefined && needed > resolved.maxWidth + 0.001;
    if (wrap && !isFirst && exceeds && !isHangingPunctuation(plan.chunk.base)) {
      pushCurrent();
      current.plans.push({ plan, gap: 0 });
      current.chunks.push(plan.chunk);
      current.width = plan.outerWidth;
    } else {
      let placedGap = 0;
      if (!isFirst) {
        placedGap = gap;
        current.width += gap;
        current.chunks.push(...pendingSpaceChunks.map((space) => space.chunk));
      }
      pendingSpaceWidth = 0;
      pendingSpaceChunks = [];
      current.plans.push({ plan, gap: placedGap });
      current.chunks.push(plan.chunk);
      current.width += plan.outerWidth;
    }
  }
  // 末尾换行会让最后一个行桶为空。仅当完全没有换行时才把它加入结果
  // （空字符串仍会生成一行）。
  if (current.plans.length > 0 || current.chunks.length > 0 || buckets.length === 0) {
    buckets.push(current);
  }

  const maxLineWidth = buckets.reduce((max, bucket) => Math.max(max, bucket.width), 0);
  let containerWidth = resolved.maxWidth ?? maxLineWidth;
  if (!resolved.maxWidth && maxLineWidth > 0) containerWidth = maxLineWidth;

  const primitives: ScenePrimitive[] = [];
  const hitboxes: Hitbox[] = [];
  const lines: RubyTextLine[] = [];
  const boxes: PlacedRubyBox[] = [];
  let cursorY = resolved.y;
  let boxId = 0;

  buckets.forEach((bucket, lineIndex) => {
    const lineY = cursorY;
    const contentWidth = bucket.width;
    let lineX = resolved.x;
    if (resolved.maxWidth !== undefined) {
      if (resolved.align === "center") lineX += Math.max(0, (resolved.maxWidth - contentWidth) / 2);
      else if (resolved.align === "right") lineX += Math.max(0, resolved.maxWidth - contentWidth);
    }
    let cursorX = lineX;
    const lineBoxes: PlacedRubyBox[] = [];
    for (const entry of bucket.plans) {
      const plan = entry.plan;
      cursorX += entry.gap;
      const boxX = cursorX;
      const contentX = boxX + plan.marginLeft + plan.paddingLeft;
      const box = emitChunk(
        plan,
        { boxX, boxY: lineY, contentX, lineIndex, boxId: boxId++ },
        ctx,
        primitives,
      );
      lineBoxes.push(box);
      boxes.push(box);
      if (box.hitbox) hitboxes.push(box.hitbox);
      cursorX += plan.outerWidth;
    }

    // 调试框勾勒每个外框，包括外边距和内边距。
    if (resolved.debugBoxes) {
      for (const box of lineBoxes) {
        primitives.push({
          type: "rect",
          x: box.x,
          y: lineY,
          w: box.width,
          h: metrics.totalHeight,
          r: 2,
          stroke: "#3868a8",
          strokeWidth: 1,
          dash: [4, 3],
          opacity: 0.45,
        });
      }
    }

    if (resolved.toneMode === "simple") {
      const topY = metrics.topRailY;
      const cellBox = metrics.bandActive
        ? metrics.bandHeight
        : metrics.bottomRailY - metrics.topRailY;
      const tickHeight = cellBox * 0.3;
      const cells: Array<{
        x0: number;
        x1: number;
        high: boolean;
        prevTone?: number;
        segment: PlacedRubySegment;
      }> = [];
      for (const box of lineBoxes) {
        for (const segment of box.segments) {
          for (const cell of segment.accent?.simpleCells ?? []) {
            cells.push({ ...cell, prevTone: box.chunk.pitchPreviousTone, segment });
          }
        }
      }
      if (cells.length > 0) {
        /** 给指定分段追加一条短横线，并合并重叠或相接的区间。 */
        const addSimpleLine = (segment: PlacedRubySegment, x0: number, x1: number): void => {
          if (x1 - x0 <= 0.001) return;
          const accent = segment.accent!;
          const merged: Array<[number, number]> = [];
          const all = [...(accent.simpleLines ?? []), [x0, x1] as [number, number]].sort(
            (a, b) => a[0] - b[0],
          );
          for (const [start, end] of all) {
            const last = merged[merged.length - 1];
            if (last && start <= last[1] + 0.001) last[1] = Math.max(last[1], end);
            else merged.push([start, end]);
          }
          accent.simpleLines = merged;
        };
        let previousHigh: boolean | undefined;
        let previousCell: (typeof cells)[number] | undefined;
        for (const cell of cells) {
          if (previousHigh === undefined) previousHigh = cell.prevTone === 1;
          const accent = cell.segment.accent!;
          if (cell.high && !previousHigh) {
            // 升调：起升音拍上方短横线 + 左端竖杠（┌）。
            if (cell.x1 - cell.x0 > 0.001) {
              addSimpleLine(cell.segment, cell.x0, cell.x1);
              (accent.simpleRises ??= []).push([
                cell.x0,
                lineY + topY,
                lineY + topY + tickHeight,
              ]);
            }
          } else if (!cell.high && previousHigh && previousCell) {
            // 降调：最后高音音拍的横线延伸到降调点 + 降调点竖杠（┐）。
            addSimpleLine(previousCell.segment, previousCell.x0, cell.x0);
            (accent.simpleDrops ??= []).push([
              cell.x0,
              lineY + topY,
              lineY + topY + tickHeight,
            ]);
          }
          previousHigh = cell.high;
          previousCell = cell;
        }
        for (const box of lineBoxes) {
          const opacity = box.style?.opacity ?? 1;
          for (const segment of box.segments) {
            const accent = segment.accent;
            if (!accent) continue;
            for (const [x0, x1] of accent.simpleLines ?? []) {
              const line: ScenePrimitive = {
                type: "line",
                x1: x0,
                y1: lineY + topY - 1,
                x2: x1,
                y2: lineY + topY - 1,
                color: resolved.toneColor,
                width: resolved.toneLineWidth,
              };
              if (opacity < 1) line.opacity = opacity;
              primitives.push(line);
            }
            for (const [x, y1, y2] of [
              ...(accent.simpleRises ?? []),
              ...(accent.simpleDrops ?? []),
            ]) {
              const line: ScenePrimitive = {
                type: "line",
                x1: x,
                y1,
                x2: x,
                y2,
                color: resolved.toneColor,
                width: resolved.toneLineWidth,
              };
              if (opacity < 1) line.opacity = opacity;
              primitives.push(line);
            }
          }
        }
      }
    }

    const lineRomaji =
      buckets.length === 1 && analyzed.romaji
        ? analyzed.romaji
        : joinChunksRomaji(bucket.chunks);
    const romajiAlign = resolved.align;
    const romajiX =
      romajiAlign === "center"
        ? lineX + contentWidth / 2
        : romajiAlign === "right"
          ? lineX + contentWidth
          : lineX;
    const romajiBaseline = lineY + metrics.romajiBaseline;
    if (resolved.showRomaji) {
      // 逐词对齐：每个词的罗马音居中放在该词基字区域的下方，
      // 不再把整行罗马音连成一串、任其与日语词逐渐错开。
      for (const box of lineBoxes) {
        const romaji = box.romaji.trim();
        if (!romaji) continue;
        primitives.push({
          type: "text",
          x: box.baseX + box.baseWidth / 2,
          y: romajiBaseline,
          text: romaji,
          size: resolved.romajiFontSize,
          family: resolved.romajiFontFamily,
          weight: resolved.romajiFontWeight,
          color: resolved.romajiColor,
          align: "center",
        });
      }
    }
    lines.push({
      index: lineIndex,
      x: lineX,
      y: lineY,
      width: contentWidth,
      height: metrics.totalHeight,
      baseline: lineY + metrics.mainBaseline,
      romajiX,
      romajiY: lineY + metrics.romajiTop,
      romajiBaseline,
      romaji: lineRomaji,
      boxes: lineBoxes,
      chunks: bucket.chunks,
    });
    cursorY += metrics.totalHeight + resolved.lineGap;
  });

  // 移除末尾的行间距。
  const usedLines = Math.max(1, lines.length);
  const height = usedLines * metrics.totalHeight + (usedLines - 1) * resolved.lineGap;
  if (lines.length === 0) {
    // 防御性处理：确保每个布局至少有一行。
    lines.push({
      index: 0,
      x: resolved.x,
      y: resolved.y,
      width: 0,
      height: metrics.totalHeight,
      baseline: resolved.y + metrics.mainBaseline,
      romajiX: resolved.x,
      romajiY: resolved.y + metrics.romajiTop,
      romajiBaseline: resolved.y + metrics.romajiBaseline,
      romaji: "",
      boxes: [],
      chunks: [],
    });
  }

  return {
    x: resolved.x,
    y: resolved.y,
    width: containerWidth,
    height,
    lines,
    boxes,
    primitives,
    hitboxes,
    analyzed,
    metrics,
    writingMode: "horizontal-tb",
  };
}

/** 日语注音、音标与罗马音排版函数的重载定义。 */
export interface LayoutRubyText {
  /**
   * 对一段日语文本自动分析并排版。
   *
   * @param input 日语文本，会自动走词典与 IPADIC 分析。
   * @param measure 文本宽度度量函数。
   * @returns 包含几何、图元、热区、分块和度量的排版结果。
   */
  (input: string, measure: MeasureText): RubyTextLayout;
  /**
   * 对一段日语文本自动分析，并使用显式排版选项。
   *
   * @param input 日语文本。
   * @param measure 文本宽度度量函数。
   * @param options 注音、音标、罗马音和换行等排版选项；传入 `undefined` 时使用默认值。
   * @returns 排版结果。
   */
  (input: string, measure: MeasureText, options: RubyTextOptions | undefined): RubyTextLayout;
  /**
   * 对显式标注的分块数组进行排版，不查询词典。
   *
   * @param input 已经标注了假名、罗马音和音调的分块数组。
   * @param measure 文本宽度度量函数。
   * @returns 排版结果。
   */
  (input: AnalyzedChunk[], measure: MeasureText): RubyTextLayout;
  /**
   * 对显式标注的分块数组进行排版，并使用显式排版选项。
   *
   * @param input 已经标注了假名、罗马音和音调的分块数组。
   * @param measure 文本宽度度量函数。
   * @param options 排版选项；传入 `undefined` 时使用默认值。
   * @returns 排版结果。
   */
  (input: AnalyzedChunk[], measure: MeasureText, options: RubyTextOptions | undefined): RubyTextLayout;
}

/**
 * 从公开调用中剔除仅供内部容器使用的版心约束，保证 Canvas/Node 始终自动定尺寸。
 *
 * @param options 调用方传入的公开排版选项。
 * @returns 不包含内部 `maxWidth`、`maxHeight` 的选项副本。
 */
function withoutInternalLayoutBox(options: RubyTextOptions): RubyTextOptions {
  const { maxWidth: _maxWidth, maxHeight: _maxHeight, ...rest } = options as RubyTextLayoutOptions;
  return rest;
}

/**
 * 供 DOM 组件与文章模板在已确定容器尺寸时使用的内部排版入口。
 *
 * @param input 待排版的日语文本或显式标注的分块数组。
 * @param measure 文本宽度度量函数。
 * @param options 包含内部版心宽度与高度的排版选项。
 * @returns 排版结果。
 *
 * @internal
 */
export function layoutRubyTextInBox(
  input: string | AnalyzedChunk[],
  measure: MeasureText,
  options: RubyTextLayoutOptions = {},
): RubyTextLayout {
  return layoutRubyTextImpl(input, measure, options);
}

/**
 * 对日语文本或显式分段进行注音、音标与罗马音排版。
 *
 * 字符串与分段数组分别由运行时重载匹配，每类输入都支持省略或传入第三个选项参数。
 * 传入 `writingMode: "vertical-rl"` 时按日语竖排从右到左排成多列，使用右侧振假名，
 * 罗马音旋转 90° 显示在基字左侧，并将非 `none` 的音调模式映射为竖排轨道：`line` 为
 * 连续双轨，`simple` 用 ┌/┐ 角标标出起升与下降（持续高音不再连线）。
 *
 * @param input 待排版的日语文本，或已显式标注读音、罗马音和音调的分块数组。
 * @param measure 文本宽度度量函数。
 * @param options 注音、音标、罗马音、字体与换行等排版选项；省略或传入 `undefined` 时使用默认值。
 * @returns 包含行、框、分段、图元、命中区域、分析结果及纵向度量的排版结果。
 * @throws 参数类型或数量不匹配任何重载时，由 `overload` 运行时抛出重载匹配错误。
 */
export const layoutRubyText: LayoutRubyText = overload()
  // 重载：字符串输入，省略选项参数。
  .add([String, Function], (input, measure) =>
    layoutRubyTextImpl(String(input), measure as MeasureText, {}),
  )
  // 重载：字符串输入，选项参数显式为 undefined。
  .add([String, Function, undefined], (input, measure) =>
    layoutRubyTextImpl(String(input), measure as MeasureText, {}),
  )
  // 重载：字符串输入，传入选项对象。
  .add([String, Function, Object], (input, measure, options) =>
    layoutRubyTextImpl(
      String(input),
      measure as MeasureText,
      withoutInternalLayoutBox((options ?? {}) as RubyTextOptions),
    ),
  )
  // 重载：分块数组输入，省略选项参数。
  .add([Array, Function], (input, measure) =>
    layoutRubyTextImpl(input as AnalyzedChunk[], measure as MeasureText, {}),
  )
  // 重载：分块数组输入，选项参数显式为 undefined。
  .add([Array, Function, undefined], (input, measure) =>
    layoutRubyTextImpl(input as AnalyzedChunk[], measure as MeasureText, {}),
  )
  // 重载：分块数组输入，传入选项对象。
  .add([Array, Function, Object], (input, measure, options) =>
    layoutRubyTextImpl(
      input as AnalyzedChunk[],
      measure as MeasureText,
      withoutInternalLayoutBox((options ?? {}) as RubyTextOptions),
    ),
  )
  .compile() as LayoutRubyText;

/**
 * 为显式标注的分块创建数据结构，避免进行词典查询。
 *
 * @param base 分块的表层文本。
 * @param kana 可选读音；与基字不同时会启用居中的注音模式。
 * @param options 对分块字段的局部覆盖选项，会合并到最终结果中。
 * @returns 规范化后的已分析分块；读音与基字不同时会保留注音配置。
 */
export function makeRubyChunk(
  base: string,
  kana?: string,
  options: Partial<AnalyzedChunk> = {},
): AnalyzedChunk {
  const computed: AnalyzedChunk = {
    base,
    romaji: options.romaji ?? (kana ? kanaToRomaji(kana) : kanaToRomaji(base)),
    joinRomaji: options.joinRomaji ?? "space",
    dictionary: options.dictionary ?? false,
    source: options.source ?? "word",
    ...(kana && kana !== base ? { kana, rubyMode: options.rubyMode ?? "center" } : {}),
  };
  return {
    ...computed,
    ...options,
    ...(kana && kana !== base
      ? { kana, rubyMode: options.rubyMode ?? computed.rubyMode ?? "center" }
      : {}),
  };
}

/**
 * 分析文本并保留其评分信息，适合在内容片段内部进行注音标注。
 *
 * @param text 待分析的日语文本。
 * @param options 词典数据与是否启用词典分析的选项。
 * @returns 分析结果，包含分块、读音、罗马音与未知汉字信息。
 */
export function analyzeForRuby(
  text: string,
  options: Pick<RubyTextOptions, "dictionary" | "useDictionary"> = {},
): AnalyzedText {
  return analyze(text, {
    dictionary: options.dictionary,
    useDictionary: options.useDictionary,
  });
}

export { boxesOverlap };
