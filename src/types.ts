/**
 * @jyostudio/nihongo-typeset 的共享、与运行时无关的类型定义。
 *
 * 渲染场景刻意由少量 2D 图元构成。
 * 每个后端（DOM/SVG、Canvas2D、WebGL、WebGPU 以及原生 PNG）都消费
 * 同一个场景，因此换行与注音几何不会在不同运行时
 * 目标之间发生漂移。
 */

export type RubyMode = "auto" | "center" | "distributed" | "aligned";
export type ResolvedRubyMode = "center" | "distributed" | "aligned";
/** 日语书写方向：横排从左到右，或竖排从右到左。 */
export type WritingMode = "horizontal-tb" | "vertical-rl";
export type ToneMode = "none" | "line" | "simple" | "number";
export type ToneColorName = "red" | "black" | "blue";
export type ToneColor = ToneColorName | string;

export interface FontSpec {
  size: number;
  family: string;
  weight?: number | string;
  style?: "normal" | "italic";
}

/**
 * 以 CSS 像素为单位测量文本的前进宽度。
 *
 * @param text 要测量宽度的文本。
 * @param font 描述字号、字体族、字重和字形的字体规格。
 * @returns 文本在 CSS 像素下的前进宽度。
 */
export type MeasureText = (text: string, font: FontSpec) => number;

export interface RubySegment {
  base: string;
  kana: string;
  rubyMode?: "center" | "distributed";
}

/** 表示一段表层文字与读音对应关系的注音片段。 */
export interface SoundmarkPart {
  /** 基础字符。为空表示这一部分在表层形式中已经是假名。 */
  char?: string;
  /** 标注在基础字符上方（或用以替代基础字符）的读音。 */
  kana?: string;
}

export interface PitchData {
  /** 每个拍一位：1 = 高，0 = 低。 */
  moras: number[];
  /** 后续助词的音调。用于区分平板型（heiban）与尾高型（odaka）。 */
  particle: number;
  /** 0 = 平板型，1 = 头高型，N = 第 N 拍后下降。 */
  accent: number;
  /** 提供时的原始数字字符串。 */
  rawTone?: string;
}

export interface DictionaryWord {
  surface: string;
  kana: string;
  romaji?: string;
  ruby?: ResolvedRubyMode;
  segments?: RubySegment[];
  accent?: number;
  tone?: string | number[];
  soundmark?: SoundmarkPart[];
  kind?: "word" | "phrase";
  pos?: string;
  chinese?: string;
  notes?: string;
  fallback?: boolean;
  tags?: string[];
}

export interface DictionaryToken {
  surface: string;
  kana?: string;
  romaji?: string;
  ruby?: ResolvedRubyMode;
  segments?: RubySegment[];
  accent?: number;
  tone?: string | number[];
  pos?: string;
  chinese?: string;
  joinRomaji?: "space" | "none";
}

export interface DictionarySentence {
  surface: string;
  kana: string;
  romaji: string;
  chinese?: string;
  tokens?: DictionaryToken[];
  accent?: number;
  tone?: string | number[];
  notes?: string;
  tags?: string[];
}

export interface DictionaryData {
  version: number;
  title?: string;
  source?: string;
  target?: string;
  words: DictionaryWord[];
  sentences: DictionarySentence[];
}

export interface ChunkStyle {
  fontWeight?: number;
  background?: string;
  keyBorder?: boolean;
  underline?: boolean;
  paddingLeft?: number;
  paddingRight?: number;
  marginLeft?: number;
  marginRight?: number;
  color?: string;
  opacity?: number;
}

export type ChunkSource =
  | "word"
  | "sentence"
  | "kana"
  | "ascii"
  | "punctuation"
  | "space"
  | "newline"
  | "unknown";

export interface AnalyzedChunk {
  base: string;
  /** 用于注音、音高重音和罗马音的读音。仅假名文本会省略此项。 */
  kana?: string;
  rubyMode?: ResolvedRubyMode;
  segments?: RubySegment[];
  romaji: string;
  pitch?: PitchData;
  /**
   * 当音高是为功能词（助词／助动词）推导得出，或作为句子级回退值填充，
   * 而非由词条提供时为 true。推导出的音高不得当作占位符剥离。
   */
  pitchDerived?: boolean;
  /** 同一句轨道中紧邻的前一个词元的末拍音调。 */
  pitchPreviousTone?: number;
  /**
   * 完整的重音短语音高轮廓（词及其后续助词／助动词的合并曲线），供调用方参考。
   * 数字模式的徽标按词标注，使用词自身音调，不再使用该短语曲线。
   */
  pitchGroup?: PitchData;
  /** 该词元是否结束其重音短语；保留用于兼容，数字徽标不再依赖此标记。 */
  pitchGroupEnd?: boolean;
  /** 仅用于延续轨道的标点／符号词元，绝不显示徽标。 */
  pitchBridge?: boolean;
  accent?: number;
  tone?: string | number[];
  pos?: string;
  chinese?: string;
  joinRomaji: "space" | "none";
  dictionary: boolean;
  source: ChunkSource;
  unknown?: boolean;
  breakable?: boolean;
  style?: ChunkStyle;
  /** 复制到场景命中区域的可选交互元数据。 */
  action?: SceneAction;
  meta?: Record<string, unknown>;
}

export interface AnalyzedText {
  text: string;
  kana: string;
  romaji: string;
  chunks: AnalyzedChunk[];
  source: "sentence" | "dictionary" | "mixed" | "raw";
  unknownKanji: string[];
  sentence?: DictionarySentence;
}

export interface RubyTextOptions {
  fontFamily?: string;
  /** 正文字号（像素）；Web 组件改用宿主元素的 CSS font-size。 */
  fontSize?: number;
  fontWeight?: number;
  color?: string;
  kanaFontFamily?: string;
  kanaFontWeight?: number;
  kanaColor?: string;
  kanaLetterSpacing?: number;
  romajiFontFamily?: string;
  romajiFontWeight?: number;
  romajiColor?: string;
  showRuby?: boolean;
  showRomaji?: boolean;
  /** 当值不是 "auto" 时覆盖所有词典注音模式。 */
  rubyMode?: RubyMode;
  toneMode?: ToneMode;
  toneColor?: ToneColor;
  toneLineWidth?: number;
  /**
   * 书写方向，默认 `horizontal-tb`（横排）。
   * 设为 `vertical-rl` 时列自上而下、各列从右向左排列，汉字注音改为右侧振假名。
   */
  writingMode?: WritingMode;
  /** 虚拟助词单元格的宽度，以假名字号为单位。 */
  particleWidth?: number;
  align?: "left" | "center" | "right";
  wrap?: boolean;
  x?: number;
  y?: number;
  letterSpacing?: number;
  lineGap?: number;
  tokenGap?: number;
  dictionary?: DictionaryData;
  useDictionary?: boolean;
  style?: ChunkStyle;
  debugBoxes?: boolean;
}

/** Web 组件使用 CSS font-size 决定正文字号，不接受独立的字号选项。 */
export type WebRubyTextOptions = Omit<RubyTextOptions, "fontSize">;

export interface BasePrimitive {
  type: string;
  opacity?: number;
}

export interface RectPrimitive extends BasePrimitive {
  type: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  dash?: number[];
}

export interface CirclePrimitive extends BasePrimitive {
  type: "circle";
  cx: number;
  cy: number;
  r: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
}

export interface LinePrimitive extends BasePrimitive {
  type: "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width?: number;
  dash?: number[];
}

export interface PolylinePrimitive extends BasePrimitive {
  type: "polyline";
  points: Array<[number, number]>;
  color: string;
  width?: number;
  closed?: boolean;
  /** 闭合折线的可选内部填充（例如标记三角形）。 */
  fill?: string;
}

export interface TextPrimitive extends BasePrimitive {
  type: "text";
  x: number;
  /** 字母基线，与 SVG 和 Canvas2D 保持一致。 */
  y: number;
  text: string;
  size: number;
  family: string;
  weight?: number;
  style?: "normal" | "italic";
  color: string;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
  /** 绕字形近似中心顺时针旋转的角度（度）；用于竖排中的括号、长音符等。 */
  rotate?: number;
}

export interface ImagePrimitive extends BasePrimitive {
  type: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  src?: string;
  /** 预加载的平台图像。可选：SVG 渲染器可以仅使用 src。 */
  image?: unknown;
  fit?: "fill" | "contain" | "cover";
}

export type ScenePrimitive =
  | RectPrimitive
  | CirclePrimitive
  | LinePrimitive
  | PolylinePrimitive
  | TextPrimitive
  | ImagePrimitive;

export interface SceneAction {
  type: string;
  [key: string]: unknown;
}

export interface Hitbox {
  x: number;
  y: number;
  w: number;
  h: number;
  action: SceneAction;
  radius?: number;
  label?: string;
}

export interface Scene {
  width: number;
  height: number;
  primitives: ScenePrimitive[];
  hitboxes: Hitbox[];
  meta: {
    title?: string;
    description?: string;
    [key: string]: unknown;
  };
}

export interface Theme {
  paper: string;
  paperLight: string;
  card: string;
  ink: string;
  inkSoft: string;
  muted: string;
  faint: string;
  line: string;
  softLine: string;
  accent: string;
  accentSoft: string;
  blue: string;
  blueSoft: string;
  green: string;
  greenSoft: string;
  dark: string;
  white: string;
  yellow: string;
  shadow: string;
}

/** 在同步布局期间预留图像空间所需的资源元数据。 */
export interface AssetInfo {
  src: string;
  width: number;
  height: number;
  image?: unknown;
}

export type AssetMap = Record<string, AssetInfo>;

export interface LayoutOptions extends Omit<RubyTextOptions, "writingMode"> {
  width?: number;
  theme?: Partial<Theme>;
  /** 日文＋罗马音字体族。设置后，除非设置了 displayFontFamily，否则显示标题也会使用该字体族。 */
  fontFamily?: string;
  displayFontFamily?: string;
  /** 中文界面字体族。 */
  uiFontFamily?: string;
  assets?: AssetMap;
}

/* -------------------------------------------------------------------------- */
/* 长篇文章                                                                   */
/* -------------------------------------------------------------------------- */

export interface ArticleSection {
  heading?: string;
  paragraphs: string[];
}

export interface ArticleData {
  kicker?: string;
  title: string;
  subtitle?: string;
  author?: string;
  date?: string;
  lead?: string;
  sections: ArticleSection[];
  closing?: string;
  footerNote?: string;
}
