/**
 * 日语竖排（縦書き）布局。
 *
 * 列自上而下、各列从右向左推进；汉字的注音按振假名方式放在基字右侧。
 * 注音支持 center（自然字距居中）与 distributed（沿基字高度均布）；
 * 逐段对齐时沿用每个分段自带的注音排法。超长假名不再居中压缩，而是撑开基字格。
 * 竖排罗马音旋转 90° 放在基字左侧的罗马音带内（按词居中），与右侧振假名对称。
 * line/simple 音调轨道画在振假名带内（不再另起音轨列）：有音调时在注音带内侧
 * 留出少量内边距，让轨道与假名之间保持空隙。line 的高低双轨分别位于注音带左右两侧，
 * simple 用角标式标记：升调在起升音拍旁画短傍线并在顶端向左出横杠（竖排的 ┌），
 * 降调在最后高音音拍旁画短傍线并在底端（降调点）向左出横杠（竖排的 ┐），
 * 持续高音不再整段连线；两者的音拍网格都以振假名为基准（无假名时用正文），
 * 高低切换、起升与下降点都对齐假名的音拍边界。
 * number 模式则在正文列末尾接圈号。
 */
import type {
  AnalyzedChunk,
  AnalyzedText,
  Hitbox,
  MeasureText,
  PitchData,
  RubySegment,
  ScenePrimitive,
  TextPrimitive,
  ToneMode,
  WritingMode,
} from "../types";
import type {
  PlacedMora,
  PlacedRubyBox,
  PlacedRubySegment,
  RubyTextLayout,
  RubyTextLine,
  RubyVerticalMetrics,
} from "./ruby";
import { countMoras, splitMoras } from "../language/kana";
import { accentGlyph } from "../language/pitch";
import { joinChunksRomaji } from "../language/analyzer";

/** 竖排布局从共享排版选项中实际读取的字段。 */
export interface VerticalLayoutOptions {
  /** 基字字体族。 */
  fontFamily: string;
  /** 基字字号（像素）。 */
  fontSize: number;
  /** 基字字重。 */
  fontWeight: number;
  /** 基字颜色。 */
  color: string;
  /** 振假名字体族。 */
  kanaFontFamily: string;
  /** 振假名字号（像素）。 */
  kanaFontSize: number;
  /** 振假名字重。 */
  kanaFontWeight: number;
  /** 振假名颜色。 */
  kanaColor: string;
  /** 振假名字间距，竖排中计入纵向步进。 */
  kanaLetterSpacing: number;
  /** 是否显示振假名。 */
  showRuby: boolean;
  /** 是否显示竖排罗马音（旋转 90° 画在基字左侧）。 */
  showRomaji: boolean;
  /** 罗马音字体族。 */
  romajiFontFamily: string;
  /** 罗马音字号（像素），同时决定左侧罗马音带的宽度。 */
  romajiFontSize: number;
  /** 罗马音字重。 */
  romajiFontWeight: number;
  /** 罗马音颜色。 */
  romajiColor: string;
  /** 音调模式；line/simple 的轨道画在注音带内，number 在正文列尾接圈号。 */
  toneMode: ToneMode;
  /** 音调角标、傍线与短横线的颜色。 */
  toneColor: string;
  /** 音调线宽。 */
  toneLineWidth: number;
  /** 书写方向；竖排引擎固定处理 vertical-rl。 */
  writingMode: WritingMode;
  /** 竖排版心宽度（像素）。 */
  maxWidth?: number;
  /** 单列最大高度（像素）。 */
  maxHeight?: number;
  /** 版心内的横向对齐方式。 */
  align: "left" | "center" | "right";
  /** 是否在超过单列高度时向左换列。 */
  wrap: boolean;
  /** 布局左上角 x 坐标。 */
  x: number;
  /** 布局左上角 y 坐标。 */
  y: number;
  /** 基字字间距，竖排中计入纵向步进。 */
  letterSpacing: number;
  /** 列间距（像素）。 */
  lineGap: number;
  /** 分块间距（像素）。 */
  tokenGap: number;
  /** 是否绘制调试字框。 */
  debugBoxes: boolean;
}

const SMALL_KANA = new Set(Array.from("ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ"));
const SHIFTED_PUNCTUATION = new Set(Array.from("、。，．"));
const ROTATED_GLYPHS = new Set(Array.from("「」『』（）［］｛｝【】〈〉《》〔〕ー—―〜～…‥"));
const CLOSING_PUNCTUATION = new Set(Array.from("、。，．！？）」』】〕〉》”’ー"));

/** 优先使用 Intl.Segmenter 做字素切分，环境不支持时退回码点切分。 */
const SegmenterCtor = (
  Intl as unknown as {
    Segmenter?: new (
      locales?: string,
      options?: { granularity: "grapheme" },
    ) => { segment(text: string): Iterable<{ segment: string }> };
  }
).Segmenter;
const graphemeSegmenter = SegmenterCtor ? new SegmenterCtor("ja", { granularity: "grapheme" }) : null;

/**
 * 将文本切分为尽量完整的用户可见字素。
 *
 * @param text 待切分文本。
 * @returns 按书写顺序排列的字素数组。
 */
function graphemes(text: string): string[] {
  if (!text) return [];
  if (graphemeSegmenter) return Array.from(graphemeSegmenter.segment(text), (item) => item.segment);
  return Array.from(text);
}

/** 将音拍与助词的高低位序列换算为圈号音调编号。 */
function pitchToToneNumber(pitch: PitchData): number {
  const bits = [...pitch.moras, pitch.particle];
  if (bits.length === 0) return 0;
  if (bits[0] === 1 && bits[1] === 0) return 1;
  for (let index = 1; index < bits.length; index++) {
    if (bits[index] === 0) return index;
  }
  return 0;
}

/** 判断分块是否以通常允许悬挂在列尾的闭合标点开头。 */
function startsWithClosingPunctuation(text: string): boolean {
  const first = graphemes(text)[0];
  return Boolean(first && CLOSING_PUNCTUATION.has(first));
}

/** 向图元数组追加一个居中的竖排字形，可选旋转角度。 */
function appendGlyph(
  primitives: ScenePrimitive[],
  text: string,
  x: number,
  baselineY: number,
  size: number,
  family: string,
  weight: number,
  color: string,
  opacity: number,
  rotate?: number,
): void {
  const primitive: TextPrimitive = {
    type: "text",
    x,
    y: baselineY,
    text,
    size,
    family,
    weight,
    color,
    align: "center",
  };
  if (rotate) primitive.rotate = rotate;
  if (opacity < 1) primitive.opacity = Math.max(0, opacity);
  primitives.push(primitive);
}

/** 竖排字形需要的横向/纵向视觉修正；返回旋转角度与偏移量。 */
function verticalGlyphAdjustment(
  char: string,
  size: number,
): { offsetX: number; offsetY: number; rotate?: number } {
  if (SHIFTED_PUNCTUATION.has(char)) return { offsetX: size * 0.24, offsetY: -size * 0.24 };
  if (SMALL_KANA.has(char)) return { offsetX: size * 0.09, offsetY: -size * 0.09 };
  if (ROTATED_GLYPHS.has(char)) return { offsetX: 0, offsetY: 0, rotate: 90 };
  return { offsetX: 0, offsetY: 0 };
}

/** 一个竖排分段（单个词或逐字对应的一个字）的度量与读音信息。 */
interface VerticalSegmentPlan {
  base: string;
  baseChars: string[];
  reading: string;
  readingChars: string[];
  kana?: string;
  /** 本分段的注音排法：居中，或沿基字高度均布。 */
  kanaMode: "center" | "distributed";
  needsRuby: boolean;
  baseHeight: number;
  rubyHeight: number;
  height: number;
  pitch?: PitchData;
  /** 本分段第一个音拍之前的音高（承接前词、助词或前一分段）；句首时为空。 */
  previousTone?: number;
}

/** 一个输入分块在竖排中的计划，包括普通文本、空格与换行。 */
interface VerticalChunkPlan {
  chunk: AnalyzedChunk;
  index: number;
  kind: "chunk" | "space" | "newline";
  height: number;
  segments: VerticalSegmentPlan[];
  spaceHeight?: number;
  /** 数字音标模式下接在词尾的圈号。 */
  number?: { text: string; size: number; gap: number; height: number };
}

/**
 * 从完整音高曲线中截取与一个注音分段对应的部分。
 *
 * @param pitch 完整音高曲线。
 * @param segments 完整注音分段列表。
 * @param index 当前分段索引。
 * @returns 当前分段的音高曲线，或 `undefined`。
 */
function pitchForSegment(
  pitch: PitchData | undefined,
  segments: RubySegment[] | undefined,
  index: number,
): PitchData | undefined {
  if (!pitch) return undefined;
  if (!segments || segments.length === 0) return pitch;
  const counts = segments.map((segment) => countMoras(segment.kana ?? segment.base));
  const offset = counts.slice(0, index).reduce((sum, count) => sum + count, 0);
  const count = counts[index] ?? 0;
  if (count === 0) return undefined;
  const moras = pitch.moras.slice(offset, offset + count);
  const accent = pitch.accent > offset && pitch.accent <= offset + count ? pitch.accent - offset : 0;
  return { moras, particle: pitch.particle, accent };
}

/**
 * 为单个分块生成竖排计划。
 *
 * @param chunk 已规范化的分析分块。
 * @param index 分块原始顺序索引。
 * @param options 已解析的竖排选项。
 * @returns 竖排分块计划。
 */
function planChunk(chunk: AnalyzedChunk, index: number, options: VerticalLayoutOptions): VerticalChunkPlan {
  if (chunk.source === "newline" || chunk.base === "\n") {
    return { chunk, index, kind: "newline", height: 0, segments: [] };
  }
  if (chunk.source === "space" || (chunk.base.length > 0 && /^\s+$/.test(chunk.base))) {
    const chars = graphemes(chunk.base);
    const spaceHeight = chars.reduce(
      (sum, char) => sum + (char === "　" || char === "\u00a0" ? options.fontSize * 0.8 : options.fontSize * 0.35),
      0,
    );
    return { chunk, index, kind: "space", height: 0, segments: [], spaceHeight };
  }

  const baseStep = options.fontSize * 1.08 + Math.max(0, options.letterSpacing);
  const kanaStep = options.kanaFontSize * 1.08 + Math.max(0, options.kanaLetterSpacing);
  const segments: VerticalSegmentPlan[] = [];
  const sourceSegments =
    chunk.rubyMode === "aligned" && chunk.segments && chunk.segments.length > 0
      ? chunk.segments
      : undefined;
  const list: RubySegment[] = sourceSegments ?? [
    { base: chunk.base, kana: chunk.kana ?? chunk.base },
  ];
  let previousTone = chunk.pitchPreviousTone;
  list.forEach((segment, segmentIndex) => {
    const baseChars = graphemes(segment.base);
    const reading = segment.kana ?? segment.base;
    const readingChars = graphemes(reading);
    const needsRuby = options.showRuby && Boolean(segment.kana) && segment.kana !== segment.base;
    const kanaMode: "center" | "distributed" = sourceSegments
      ? (segment.rubyMode ?? "center")
      : chunk.rubyMode === "distributed"
        ? "distributed"
        : "center";
    const baseHeight = baseChars.length * baseStep;
    const rubyHeight = readingChars.length * kanaStep;
    const pitch = pitchForSegment(chunk.pitch, sourceSegments, segmentIndex);
    segments.push({
      base: segment.base,
      baseChars,
      reading,
      readingChars,
      ...(reading !== segment.base ? { kana: reading } : {}),
      kanaMode,
      needsRuby,
      baseHeight,
      rubyHeight,
      height: Math.max(baseHeight, needsRuby ? rubyHeight : 0),
      pitch,
      ...(previousTone !== undefined ? { previousTone } : {}),
    });
    if (pitch && pitch.moras.length > 0) {
      previousTone = pitch.moras[pitch.moras.length - 1];
    }
  });
  // 数字徽标按词标注：使用词自身的音调曲线；推导出音高的功能词不标数字。
  const wordPitch = chunk.pitch;
  const showNumber =
    options.toneMode === "number" &&
    wordPitch !== undefined &&
    chunk.pitchDerived !== true &&
    chunk.pitchBridge !== true;
  const numberSize = Math.max(10, Math.round(options.fontSize * 0.56 * 10) / 10);
  const number = showNumber && wordPitch
    ? {
      text: accentGlyph(pitchToToneNumber(wordPitch)),
      size: numberSize,
        gap: options.fontSize * 0.08,
        height: numberSize * 1.12,
      }
    : undefined;
  return {
    chunk,
    index,
    kind: "chunk",
    height:
      segments.reduce((sum, segment) => sum + segment.height, 0) +
      (number ? number.gap + number.height : 0),
    segments,
    ...(number ? { number } : {}),
  };
}

/**
 * 将日语文本的分析结果排版为从右到左的竖排布局。
 *
 * @param chunks 已经过词典、注音与句子音高规范化的分块。
 * @param analyzed 对应的文本分析结果。
 * @param measure 文本度量函数；竖排按字框推进，不依赖横向字宽。
 * @param options 已解析的竖排选项。
 * @returns 与横排兼容的布局结果，列、框、图元与分段使用场景绝对坐标。
 */
export function layoutVerticalRubyText(
  chunks: AnalyzedChunk[],
  analyzed: AnalyzedText,
  measure: MeasureText,
  options: VerticalLayoutOptions,
): RubyTextLayout {
  void measure;
  const plans = chunks.map((chunk, index) => planChunk(chunk, index, options));
  const hasAnyRuby = plans.some(
    (plan) => plan.kind === "chunk" && plan.segments.some((segment) => segment.needsRuby),
  );
  const hasAnyPitch =
    (options.toneMode === "line" || options.toneMode === "simple") &&
    chunks.some((chunk) => (chunk.pitch?.moras.length ?? 0) > 0 && chunk.source !== "space" && chunk.source !== "newline");
  const showRomaji =
    options.showRomaji !== false &&
    chunks.some(
      (chunk) =>
        chunk.romaji.trim().length > 0 && chunk.source !== "space" && chunk.source !== "newline",
    );

  const baseBandWidth = options.fontSize * 1.12;
  const rubyGap = options.fontSize * 0.08;
  // 竖排罗马音旋转 90° 后，字号就是它在横向占用的带宽。
  const romajiBandWidth = showRomaji ? options.romajiFontSize * 1.16 : 0;
  const romajiGap = showRomaji ? options.fontSize * 0.08 : 0;
  const romajiOffset = romajiBandWidth + romajiGap;
  const rubyBandWidth = options.kanaFontSize * 1.05;
  const railThickness = Math.max(1, options.toneLineWidth);
  const railInset = 1;
  const simpleTickLength = Math.max(3, options.fontSize * 0.2);
  // 有振假名时，音轨直接复用注音带（line 双轨位于带内左右两侧，simple 的短傍线位于带内右缘），
  // 带内两侧再留出内边距，避免轨线贴住假名；没有振假名时，才为音轨预留一条紧凑的辅助带。
  const railOnlyBandWidth = hasAnyPitch
    ? options.toneMode === "line"
      ? Math.max(options.fontSize * 0.24, railThickness * 2 + railInset * 2)
      : simpleTickLength + railThickness + railInset * 2
    : 0;
  const railPadding = hasAnyRuby && hasAnyPitch ? options.fontSize * 0.075 : 0;
  const annotationBandWidth = hasAnyRuby ? rubyBandWidth + railPadding * 2 : railOnlyBandWidth;
  const columnWidth =
    romajiOffset + baseBandWidth + (annotationBandWidth > 0 ? rubyGap + annotationBandWidth : 0);
  const romajiCenterOffset = romajiBandWidth / 2;
  const baseCenterOffset = romajiOffset + baseBandWidth / 2;
  const rubyBandLeftOffset = romajiOffset + baseBandWidth + rubyGap;
  const rubyCenterOffset = rubyBandLeftOffset + annotationBandWidth / 2;
  const railBandLeftOffset = rubyBandLeftOffset;
  const railBandWidth = annotationBandWidth;
  const outerRailOffset = railBandLeftOffset + railBandWidth - railInset - railThickness / 2;
  const innerRailOffset = railBandLeftOffset + railInset + railThickness / 2;
  const simpleTick = Math.min(
    simpleTickLength,
    Math.max(0, railBandWidth - railInset * 2 - railThickness),
  );
  const baseStep = options.fontSize * 1.08 + Math.max(0, options.letterSpacing);
  const kanaStep = options.kanaFontSize * 1.08 + Math.max(0, options.kanaLetterSpacing);

  interface ColumnEntry {
    plan: VerticalChunkPlan;
    gap: number;
  }
  interface ColumnBucket {
    entries: ColumnEntry[];
    height: number;
    chunks: AnalyzedChunk[];
  }
  const buckets: ColumnBucket[] = [];
  let current: ColumnBucket = { entries: [], height: 0, chunks: [] };
  let pendingGap = 0;
  const pushCurrent = () => {
    buckets.push(current);
    current = { entries: [], height: 0, chunks: [] };
    pendingGap = 0;
  };
  for (const plan of plans) {
    if (plan.kind === "newline") {
      pushCurrent();
      continue;
    }
    if (plan.kind === "space") {
      if (current.entries.length > 0) pendingGap += plan.spaceHeight ?? 0;
      continue;
    }
    const gap = current.entries.length === 0 ? 0 : options.tokenGap + pendingGap;
    const needed = current.height + gap + plan.height;
    const exceeds = options.maxHeight !== undefined && needed > options.maxHeight + 0.001;
    if (
      options.wrap &&
      options.maxHeight !== undefined &&
      current.entries.length > 0 &&
      exceeds &&
      !startsWithClosingPunctuation(plan.chunk.base)
    ) {
      pushCurrent();
      current.entries.push({ plan, gap: 0 });
      current.height = plan.height;
      current.chunks.push(plan.chunk);
    } else {
      const placedGap = current.entries.length === 0 ? 0 : gap;
      current.entries.push({ plan, gap: placedGap });
      current.height += placedGap + plan.height;
      current.chunks.push(plan.chunk);
      pendingGap = 0;
    }
  }
  if (current.entries.length > 0 || current.chunks.length > 0 || buckets.length === 0) {
    buckets.push(current);
  }
  const maxUsedHeight = buckets.reduce((max, bucket) => Math.max(max, bucket.height), 0);
  const contentHeight = options.maxHeight ?? maxUsedHeight;
  const blockWidth = buckets.length * columnWidth + Math.max(0, buckets.length - 1) * options.lineGap;
  // 列数超出版心宽度时，把场景宽度扩展到全部列的实际宽度，
  // 让左侧列仍落在可绘制、可滚动的范围内，而不是被放到负坐标裁掉。
  const containerWidth = Math.max(options.maxWidth ?? 0, blockWidth);
  let blockLeft = options.x;
  if (options.maxWidth !== undefined) {
    if (options.align === "center") {
      blockLeft += (containerWidth - blockWidth) / 2;
    } else if (options.align === "right") {
      // 竖排以版心右缘（超出时为场景右缘）为起点，换列向左推进。
      blockLeft += containerWidth - blockWidth;
    }
  }

  const primitives: ScenePrimitive[] = [];
  const hitboxes: Hitbox[] = [];
  const lines: RubyTextLine[] = [];
  const boxes: PlacedRubyBox[] = [];
  let boxId = 0;
  buckets.forEach((bucket, lineIndex) => {
    const columnLeft = blockLeft + (buckets.length - 1 - lineIndex) * (columnWidth + options.lineGap);
    const columnTop = options.y;
    const baseCenterX = columnLeft + baseCenterOffset;
    const rubyCenterX = columnLeft + rubyCenterOffset;
    const outerRailX = columnLeft + outerRailOffset;
    const innerRailX = columnLeft + innerRailOffset;
    const lineBoxes: PlacedRubyBox[] = [];
    /** 每个竖排分段所属词块的不透明度，用于简标角标绘制。 */
    const segmentOpacity = new Map<PlacedRubySegment, number>();
    /** 当前整列按顺序收集的连线上、下轨音拍；末尾统一画成连续轨道。 */
    const lineModeCells: Array<{ y1: number; y2: number; high: boolean }> = [];
    /** 角标式简标使用的整列音拍序列（含所属分段，便于跨分块连接降调横线）。 */
    const simpleCells: Array<{
      y1: number;
      y2: number;
      high: boolean;
      incomingTone?: number;
      opacity: number;
      segment: PlacedRubySegment;
    }> = [];
    /** 当前整列的所有分段，供角标式简标在整列排版后统一绘制。 */
    const simpleSegments: PlacedRubySegment[] = [];
    let cursorY = columnTop;
    for (const entry of bucket.entries) {
      const plan = entry.plan;
      const { chunk } = plan;
      cursorY += entry.gap;
      const boxTop = cursorY;
      const style = chunk.style ?? {};
      const opacity = style.opacity ?? 1;
      const baseColor = style.color ?? options.color;
      const kanaColor = style.color ?? options.kanaColor;
      const baseWeight = style.fontWeight ?? options.fontWeight;
      const kanaWeight = style.fontWeight ?? options.kanaFontWeight;
      const planHasRuby = plan.segments.some((segment) => segment.needsRuby);
      if (style.background) {
        const rect: ScenePrimitive = {
          type: "rect",
          x: columnLeft + romajiOffset,
          y: boxTop,
          w: baseBandWidth + (planHasRuby ? rubyGap + rubyBandWidth : 0),
          h: plan.height,
          r: 5,
          fill: style.background,
        };
        if (opacity < 1) rect.opacity = opacity;
        primitives.push(rect);
      }
      const segments: PlacedRubySegment[] = [];
      let segmentTop = boxTop;
      for (const segment of plan.segments) {
        const baseHeight = segment.baseHeight;
        const rubyHeight = segment.rubyHeight;
        const baseTop = segmentTop + (segment.height - baseHeight) / 2;
        const rubyTop = segmentTop + (segment.height - rubyHeight) / 2;
        // 均布模式把假名沿基字高度展开（与横排 distributed 沿基字宽度展开一致），
        // 每个假名在等分格内居中；居中模式保持自然字距并整体居中。
        const distributedRuby = segment.needsRuby && segment.kanaMode === "distributed";
        const rubySpanTop = distributedRuby ? segmentTop : rubyTop;
        const rubySpanHeight = distributedRuby ? segment.height : rubyHeight;
        const rubyCellHeight = rubySpanHeight / Math.max(1, segment.readingChars.length);
        const rubyBaselineOffset =
          (distributedRuby ? (rubyCellHeight - kanaStep) / 2 : 0) +
          options.kanaFontSize * 0.88;
        const baseLeft = columnLeft + romajiOffset + (baseBandWidth - options.fontSize) / 2;
        if (style.keyBorder) {
          const rect: ScenePrimitive = {
            type: "rect",
            x: baseLeft - 2,
            y: baseTop - 2,
            w: options.fontSize + 4,
            h: baseHeight + 4,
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
            x1: baseLeft - 3,
            y1: baseTop,
            x2: baseLeft - 3,
            y2: baseTop + baseHeight,
            color: baseColor,
            width: 1.4,
          };
          if (opacity < 1) line.opacity = opacity;
          primitives.push(line);
        }
        segment.baseChars.forEach((char, charIndex) => {
          const cellTop = baseTop + charIndex * baseStep;
          const adjustment = verticalGlyphAdjustment(char, options.fontSize);
          appendGlyph(
            primitives,
            char,
            baseCenterX + adjustment.offsetX,
            cellTop + options.fontSize * 0.88 + adjustment.offsetY,
            options.fontSize,
            options.fontFamily,
            baseWeight,
            baseColor,
            opacity,
            adjustment.rotate,
          );
        });
        if (segment.needsRuby) {
          segment.readingChars.forEach((char, charIndex) => {
            const cellTop = distributedRuby
              ? rubySpanTop + charIndex * rubyCellHeight
              : rubyTop + charIndex * kanaStep;
            const adjustment = verticalGlyphAdjustment(char, options.kanaFontSize);
            appendGlyph(
              primitives,
              char,
              rubyCenterX + adjustment.offsetX,
              cellTop + rubyBaselineOffset + adjustment.offsetY,
              options.kanaFontSize,
              options.kanaFontFamily,
              kanaWeight,
              kanaColor,
              opacity,
              adjustment.rotate,
            );
          });
        }

        const moraTexts = splitMoras(segment.reading);
        const anchorTop = segment.needsRuby ? rubySpanTop : baseTop;
        const anchorHeight = segment.needsRuby ? rubySpanHeight : baseHeight;
        const totalReadingChars = Math.max(1, segment.readingChars.length);
        let charOffset = 0;
        const moraCells = moraTexts.map((mora, moraIndex) => {
          const moraChars = graphemes(mora).length;
          const startChar = charOffset;
          charOffset += moraChars;
          const cellTop = anchorTop + (anchorHeight * startChar) / totalReadingChars;
          const cellBottom = anchorTop + (anchorHeight * Math.min(totalReadingChars, charOffset)) / totalReadingChars;
          const high = segment.pitch?.moras[moraIndex] === 1;
          return { text: mora, cellTop, cellBottom, high, moraIndex };
        });
        const moras: PlacedMora[] = moraCells.map((cell) => ({
          text: cell.text,
          x: segment.needsRuby ? rubyCenterX : baseCenterX,
          width: segment.needsRuby ? options.kanaFontSize : options.fontSize,
          high: cell.high,
          cellStart: cell.cellTop,
          cellEnd: cell.cellBottom,
          y: cell.cellTop,
          height: cell.cellBottom - cell.cellTop,
          cellTop: cell.cellTop,
          cellBottom: cell.cellBottom,
        }));

        let accent: PlacedRubySegment["accent"];
        if (
          options.toneMode !== "none" &&
          options.toneMode !== "number" &&
          segment.pitch &&
          moraCells.length > 0
        ) {
          if (options.toneMode === "line") {
            const sidelineSegments: Array<[number, number]> = [];
            let start: number | undefined;
            let end = 0;
            for (const cell of moraCells) {
              if (cell.high) {
                if (start === undefined) start = cell.cellTop;
                end = cell.cellBottom;
              } else if (start !== undefined) {
                sidelineSegments.push([start, end]);
                start = undefined;
              }
            }
            if (start !== undefined) sidelineSegments.push([start, end]);
            const transitions: number[] = [];
            moraCells.forEach((cell, cellIndex) => {
              // 连线与简标共用同一套音拍网格：有振假名时以注音带为基准，
              // 使高低切换落在假名的音拍边界上；无振假名时使用正文音拍。
              lineModeCells.push({ y1: cell.cellTop, y2: cell.cellBottom, high: cell.high });
              if (cellIndex > 0 && cell.high !== moraCells[cellIndex - 1]!.high) {
                transitions.push(cell.cellTop);
              }
            });
            accent = {
              topY: anchorTop,
              bottomY: anchorTop + anchorHeight,
              verticalSideline: {
                x: outerRailX,
                segments: sidelineSegments,
                drops: [],
                innerX: innerRailX,
                transitions,
              },
            };
          } else {
            // 角标式简标需要跨分块比较相邻音拍，统一在整列排版后计算并绘制。
            accent = {
              topY: anchorTop,
              bottomY: anchorTop + anchorHeight,
              verticalSideline: {
                x: outerRailX,
                segments: [],
                rises: [],
                drops: [],
              },
            };
          }
        }

        const placedSegment: PlacedRubySegment = {
          base: segment.base,
          ...(segment.kana ? { kana: segment.kana } : {}),
          reading: segment.reading,
          x: columnLeft,
          y: segmentTop,
          width: columnWidth,
          height: segment.height,
          baseX: baseLeft,
          baseWidth: options.fontSize,
          baseBaseline: baseTop + options.fontSize * 0.88,
          baseY: baseTop,
          baseHeight,
          ...(segment.needsRuby
            ? {
                rubyX: columnLeft + romajiOffset + baseBandWidth + rubyGap,
                rubyWidth: annotationBandWidth,
                rubyBaseline: rubySpanTop + rubyBaselineOffset,
                rubyY: rubySpanTop,
                rubyHeight: rubySpanHeight,
              }
            : {}),
          vertical: true,
          kanaShown: segment.needsRuby,
          moras,
          ...(accent ? { accent } : {}),
        };
        segments.push(placedSegment);
        segmentOpacity.set(placedSegment, opacity);
        simpleSegments.push(placedSegment);
        if (options.toneMode === "simple" && accent && segment.pitch) {
          moraCells.forEach((cell, cellIndex) => {
            simpleCells.push({
              y1: cell.cellTop,
              y2: cell.cellBottom,
              high: cell.high,
              ...(simpleCells.length === 0 && cellIndex === 0 && segment.previousTone !== undefined
                ? { incomingTone: segment.previousTone }
                : {}),
              opacity,
              segment: placedSegment,
            });
          });
        }
        segmentTop += segment.height;
      }
      const chunkRomaji = showRomaji ? chunk.romaji.trim() : "";
      if (chunkRomaji) {
        // 罗马音旋转 90° 竖排，放在基字左侧的罗马音带内，按词居中于该词的基字范围。
        const romajiSpan = plan.height - (plan.number ? plan.number.gap + plan.number.height : 0);
        const romajiPrimitive: TextPrimitive = {
          type: "text",
          x: columnLeft + romajiCenterOffset,
          y: boxTop + romajiSpan / 2 + options.romajiFontSize * 0.38,
          text: chunkRomaji,
          size: options.romajiFontSize,
          family: options.romajiFontFamily,
          weight: options.romajiFontWeight,
          color: options.romajiColor,
          align: "center",
          rotate: 90,
        };
        if (opacity < 1) romajiPrimitive.opacity = opacity;
        primitives.push(romajiPrimitive);
      }
      if (plan.number) {
        const numberTop = segmentTop + plan.number.gap;
        appendGlyph(
          primitives,
          plan.number.text,
          baseCenterX,
          numberTop + plan.number.size * 0.94,
          plan.number.size,
          options.kanaFontFamily,
          kanaWeight,
          options.toneColor,
          opacity,
        );
      }
      const firstSegment = segments[0];
      const box: PlacedRubyBox = {
        boxId,
        chunkIndex: plan.index,
        lineIndex,
        base: chunk.base,
        ...(chunk.kana && chunk.kana !== chunk.base ? { kana: chunk.kana } : {}),
        romaji: chunk.romaji,
        ...(chunk.rubyMode ? { rubyMode: chunk.rubyMode } : {}),
        x: columnLeft,
        y: boxTop,
        width: columnWidth,
        height: plan.height,
        contentX: columnLeft + romajiOffset,
        contentWidth: baseBandWidth,
        contentY: boxTop,
        contentHeight: plan.height,
        baseX: firstSegment?.baseX ?? columnLeft + romajiOffset,
        baseWidth: options.fontSize,
        baseBaseline: firstSegment?.baseBaseline ?? boxTop,
        baseAxisX: baseCenterX,
        segments,
        ...(chunk.style ? { style: chunk.style } : {}),
        chunk,
        ...(chunk.action
          ? {
              hitbox: {
                x: columnLeft,
                y: boxTop,
                w: columnWidth,
                h: plan.height,
                action: chunk.action,
              },
            }
          : {}),
      };
      boxes.push(box);
      lineBoxes.push(box);
      if (box.hitbox) hitboxes.push(box.hitbox);
      if (options.debugBoxes) {
        primitives.push({
          type: "rect",
          x: box.x,
          y: box.y,
          w: box.width,
          h: box.height,
          r: 2,
          stroke: "#3868a8",
          strokeWidth: 1,
          dash: [4, 3],
          opacity: 0.45,
        });
      }
      cursorY += plan.height;
      boxId++;
    }
    if (options.toneMode === "simple" && simpleCells.length > 0) {
      /** 在分段上记录一段竖排傍线，并合并重叠或相接的区间。 */
      const addVertical = (segment: PlacedRubySegment, y1: number, y2: number): void => {
        if (y2 - y1 <= 0.001) return;
        const sideline = segment.accent!.verticalSideline!;
        const merged: Array<[number, number]> = [];
        const all = [...sideline.segments, [y1, y2] as [number, number]].sort(
          (a, b) => a[0] - b[0],
        );
        for (const [start, end] of all) {
          const last = merged[merged.length - 1];
          if (last && start <= last[1] + 0.001) last[1] = Math.max(last[1], end);
          else merged.push([start, end]);
        }
        sideline.segments = merged;
      };
      /** 绘制一条简标短线，不透明度跟随所属词块。 */
      const pushSimpleLine = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        alpha: number,
      ): void => {
        const line: ScenePrimitive = {
          type: "line",
          x1,
          y1,
          x2,
          y2,
          color: options.toneColor,
          width: options.toneLineWidth,
        };
        if (alpha < 1) line.opacity = alpha;
        primitives.push(line);
      };
      let previousHigh: boolean | undefined;
      let previousCell: (typeof simpleCells)[number] | undefined;
      for (const cell of simpleCells) {
        if (previousHigh === undefined) previousHigh = cell.incomingTone === 1;
        const sideline = cell.segment.accent!.verticalSideline!;
        if (cell.high && !previousHigh) {
          // 升调：起升音拍旁短傍线 + 顶端横杠（竖排的 ┌）。
          addVertical(cell.segment, cell.y1, cell.y2);
          (sideline.rises ??= []).push(cell.y1);
        } else if (!cell.high && previousHigh && previousCell) {
          // 降调：最后高音音拍延伸到降调点的短傍线 + 底端横杠（竖排的 ┐）。
          addVertical(previousCell.segment, previousCell.y1, cell.y1);
          sideline.drops.push(cell.y1);
        }
        previousHigh = cell.high;
        previousCell = cell;
      }
      // 从合并后的分段元数据绘制：同一音拍同时承担升、降时只画一条傍线。
      for (const placedSegment of simpleSegments) {
        const sideline = placedSegment.accent?.verticalSideline;
        if (!sideline) continue;
        const alpha = segmentOpacity.get(placedSegment) ?? 1;
        for (const [y1, y2] of sideline.segments) {
          pushSimpleLine(outerRailX, y1, outerRailX, y2, alpha);
        }
        for (const y of sideline.rises ?? []) {
          pushSimpleLine(outerRailX - simpleTick, y, outerRailX, y, alpha);
        }
        for (const y of sideline.drops) {
          pushSimpleLine(outerRailX - simpleTick, y, outerRailX, y, alpha);
        }
      }
    }
    if (options.toneMode === "line" && lineModeCells.length > 0) {
      // 竖排连线：高音走外侧（右）轨、低音走内侧（左）轨；音拍边界对齐
      // 振假名（无假名时对齐正文），高低切换处画横向过渡线，整列保持连续。
      const pushTrack = (x1: number, y1: number, x2: number, y2: number) => {
        primitives.push({
          type: "line",
          x1,
          y1,
          x2,
          y2,
          color: options.toneColor,
          width: options.toneLineWidth,
        });
      };
      let runHigh = lineModeCells[0]!.high;
      let runStart = lineModeCells[0]!.y1;
      let runEnd = lineModeCells[0]!.y2;
      for (let cellIndex = 1; cellIndex < lineModeCells.length; cellIndex++) {
        const cell = lineModeCells[cellIndex]!;
        if (cell.high === runHigh) {
          runEnd = Math.max(runEnd, cell.y2);
          continue;
        }
        // 高低切换落在音拍边界；注音带短于基字格时，两个音拍之间会留下空白，
        // 切换点取前一段末尾，空白交给新的音调延续，过渡线不会悬在假名中间。
        const boundary = Math.min(runEnd, cell.y1);
        pushTrack(runHigh ? outerRailX : innerRailX, runStart, runHigh ? outerRailX : innerRailX, runEnd);
        pushTrack(innerRailX, boundary, outerRailX, boundary);
        runHigh = cell.high;
        runStart = boundary;
        runEnd = Math.max(cell.y2, boundary);
      }
      pushTrack(runHigh ? outerRailX : innerRailX, runStart, runHigh ? outerRailX : innerRailX, runEnd);
    }
    lines.push({
      index: lineIndex,
      x: columnLeft,
      y: columnTop,
      width: columnWidth,
      height: contentHeight,
      baseline: baseCenterX,
      romajiX: columnLeft + romajiCenterOffset,
      romajiY: columnTop,
      romajiBaseline: columnTop,
      romaji: joinChunksRomaji(bucket.chunks),
      boxes: lineBoxes,
      chunks: bucket.chunks,
    });
  });

  const metrics: RubyVerticalMetrics = {
    bandActive: hasAnyRuby || hasAnyPitch,
    bandTop: 0,
    bandHeight: hasAnyRuby ? rubyBandWidth : 0,
    rubyBaseline: 0,
    topRailY: 0,
    bottomRailY: 0,
    mainTop: baseCenterOffset,
    mainBaseline: baseCenterOffset,
    mainHeight: contentHeight,
    romajiTop: 0,
    romajiBaseline: 0,
    romajiHeight: romajiBandWidth,
    totalHeight: contentHeight,
    kanaSize: options.kanaFontSize,
    romajiSize: showRomaji ? options.romajiFontSize : 0,
    fontSize: options.fontSize,
  };
  return {
    x: options.x,
    y: options.y,
    width: containerWidth,
    height: contentHeight,
    lines,
    boxes,
    primitives,
    hitboxes,
    analyzed,
    metrics,
    writingMode: "vertical-rl",
  };
}
