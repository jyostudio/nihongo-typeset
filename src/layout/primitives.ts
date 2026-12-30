import type {
  AssetMap,
  FontSpec,
  ImagePrimitive,
  LayoutOptions,
  MeasureText,
  RectPrimitive,
  Scene,
  SceneAction,
  ScenePrimitive,
  TextPrimitive,
  Theme,
} from "../types";
import {
  DEFAULT_SANS_FONT_STACK,
  DEFAULT_SERIF_FONT_STACK,
  DEFAULT_UI_FONT_STACK,
} from "../fonts";

export const DEFAULT_THEME: Theme = {
  paper: "#f2ede9",
  paperLight: "#fbf8f4",
  card: "#f8f3ed",
  ink: "#2f2c2a",
  inkSoft: "#4a4541",
  muted: "#7d746c",
  faint: "#a49a90",
  line: "#d9cfc5",
  softLine: "#e8dfd6",
  accent: "#c34a36",
  accentSoft: "#f2dfd8",
  blue: "#325d91",
  blueSoft: "#dfe8f1",
  green: "#2f6b56",
  greenSoft: "#dceae2",
  dark: "#494542",
  white: "#fffdf9",
  yellow: "#e6b34d",
  shadow: "rgba(47, 44, 42, 0.10)",
};

export const PAGE_WIDTH = 1080;
export const PAGE_PADDING = 72;
export const CONTENT_WIDTH = PAGE_WIDTH - PAGE_PADDING * 2;

export interface ResolvedFonts {
  /** 日文 + 罗马音正文字体栈，会尊重用户提供的自定义字体。 */
  sans: string;
  /** 展示字体栈（默认明朝体，提供自定义字体时改用自定义字体）。 */
  serif: string;
  /** 中文界面字体栈。 */
  ui: string;
  sansName: string;
  serifName: string;
}

/**
 * 为字体族名称按需添加引号，带逗号的字体栈则原样保留。
 *
 * @param name - 字体族名称或字体栈。
 * @returns 适合写入 CSS `font-family` 的字体族字符串。
 */
function quoteFamily(name: string): string {
  if (name.includes(",")) return name;
  return /\s/.test(name) ? `"${name.replace(/"/g, '\\"')}"` : name;
}

/**
 * 解析正文、展示与界面字体栈，并合并用户自定义字体与回退字体。
 *
 * @param options - 布局选项中的字体族配置。
 * @returns 包含正文、展示、界面字体栈及字体名称的解析结果。
 */
export function resolveLayoutFonts(options: Pick<LayoutOptions, "fontFamily" | "displayFontFamily" | "uiFontFamily">): ResolvedFonts {
  const sansName = options.fontFamily ?? DEFAULT_SANS_FONT_STACK;
  const serifName = options.displayFontFamily ?? options.fontFamily ?? DEFAULT_SERIF_FONT_STACK;
  const uiName = options.uiFontFamily ?? DEFAULT_UI_FONT_STACK;
  const jpCore = options.fontFamily
    ? `${quoteFamily(sansName)}, ${DEFAULT_SANS_FONT_STACK}`
    : DEFAULT_SANS_FONT_STACK;
  const minchoCore = options.displayFontFamily || options.fontFamily
    ? `${quoteFamily(serifName)}, ${DEFAULT_SERIF_FONT_STACK}`
    : DEFAULT_SERIF_FONT_STACK;
  const uiCore = options.uiFontFamily ? `${quoteFamily(uiName)}, ${DEFAULT_UI_FONT_STACK}` : DEFAULT_UI_FONT_STACK;
  return {
    sans: jpCore,
    serif: minchoCore,
    ui: uiCore,
    sansName,
    serifName,
  };
}

/**
 * 合并默认主题与局部主题覆盖项。
 *
 * @param partial - 可选的主题局部覆盖配置。
 * @returns 完整的页面主题。
 */
export function resolveTheme(partial?: Partial<Theme>): Theme {
  return partial ? { ...DEFAULT_THEME, ...partial } : DEFAULT_THEME;
}

/**
 * 计算文本在指定字体与字距下的排版宽度。
 *
 * @param measure - 文本测量函数。
 * @param text - 待测量文本。
 * @param font - 字体规格。
 * @param letterSpacing - 字符间距，默认为 0。
 * @returns 文本总宽度，包含字符间距。
 */
export function textAdvance(
  measure: MeasureText,
  text: string,
  font: FontSpec,
  letterSpacing = 0,
): number {
  const count = Array.from(text).length;
  return measure(text, font) + (count > 1 ? letterSpacing * (count - 1) : 0);
}

const CLOSING_PUNCT = new Set(Array.from("，。、；：？！）】」』》”’…—.,;:!?)]}"));
const OPENING_PUNCT = new Set(Array.from("（【「『《“‘([{"));

/**
 * 将文本切分为换行单元，连续空白与连续拉丁字符分别保持为完整单元。
 *
 * @param text - 待切分的单段文本。
 * @returns 换行处理使用的文本单元数组。
 */
function tokenizeForWrap(text: string): string[] {
  const units: string[] = [];
  const chars = Array.from(text);
  let index = 0;
  const latinWord = /[A-Za-z0-9@#_+\-./%]/;
  while (index < chars.length) {
    const char = chars[index]!;
    if (/\s/.test(char)) {
      let end = index + 1;
      while (end < chars.length && /\s/.test(chars[end]!)) end++;
      units.push(chars.slice(index, end).join(""));
      index = end;
    } else if (latinWord.test(char)) {
      let end = index + 1;
      while (end < chars.length && latinWord.test(chars[end]!)) end++;
      units.push(chars.slice(index, end).join(""));
      index = end;
    } else {
      units.push(char);
      index += 1;
    }
  }
  return units;
}

export interface WrapOptions {
  maxWidth: number;
  size: number;
  family: string;
  weight?: number;
  letterSpacing?: number;
  style?: "normal" | "italic";
}

/**
 * 按最大宽度对文本进行贪心换行，兼顾中日韩文字与拉丁文，并处理基本的避头尾标点规则。
 *
 * @param measure - 文本测量函数。
 * @param text - 待换行的原始文本，可包含多段与换行符。
 * @param options - 换行的宽度、字号、字体、字重、字距与字形选项。
 * @returns 按顺序排列的文本行数组；空文本返回包含一个空字符串的数组。
 */
export function wrapTextLines(measure: MeasureText, text: string, options: WrapOptions): string[] {
  const { maxWidth, size, family, weight = 400, letterSpacing = 0, style = "normal" } = options;
  const font: FontSpec = { size, family, weight, style };
  const paragraphs = text.replace(/\r\n/g, "\n").split("\n");
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph === "") {
      lines.push("");
      continue;
    }
    const units = tokenizeForWrap(paragraph);
    let line = "";
    let lineWidth = 0;
    let pendingSpace = "";
    for (const unit of units) {
      if (/^\s+$/.test(unit)) {
        if (line.length > 0) pendingSpace += unit;
        continue;
      }
      const spaceWidth = pendingSpace ? textAdvance(measure, pendingSpace, font, 0) : 0;
      const unitWidth = textAdvance(measure, unit, font, letterSpacing);
      const forceHang = line.length > 0 && CLOSING_PUNCT.has(unit[0]!);
      if (line.length > 0 && lineWidth + spaceWidth + unitWidth > maxWidth + 0.01 && !forceHang) {
        lines.push(line.replace(/\s+$/g, ""));
        line = unit;
        lineWidth = unitWidth;
        pendingSpace = "";
      } else {
        if (line.length > 0 && pendingSpace) {
          line += pendingSpace;
          lineWidth += spaceWidth;
        }
        // 在可以将两个字符一起移到下一行时，避免开括号孤立留在行尾。
        if (
          line.length > 0 &&
          OPENING_PUNCT.has(line[line.length - 1]!) &&
          lineWidth + unitWidth > maxWidth + 0.01 &&
          lines.length > 0
        ) {
          const opener = line[line.length - 1]!;
          line = line.slice(0, -1);
          lines.push(line.replace(/\s+$/g, ""));
          line = opener + unit;
          lineWidth = textAdvance(measure, line, font, letterSpacing);
        } else {
          line += unit;
          lineWidth += unitWidth;
        }
        pendingSpace = "";
      }
    }
    lines.push(line.replace(/\s+$/g, ""));
  }
  return lines.length > 0 ? lines : [""];
}

export interface BuilderInit {
  width: number;
  height: number;
  measure: MeasureText;
  theme: Theme;
  fonts: ResolvedFonts;
  assets?: AssetMap;
  background?: string;
}

export interface TextDrawOptions {
  size: number;
  family: string;
  weight?: number;
  color: string;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
  opacity?: number;
  style?: "normal" | "italic";
}

export interface ParagraphOptions {
  size: number;
  family: string;
  weight?: number;
  color: string;
  maxWidth: number;
  lineHeight?: number;
  align?: "left" | "center" | "right";
  letterSpacing?: number;
  opacity?: number;
}

/** 场景构建器：累积图元与点击热区，并在内容排版完成后生成页面场景。 */
export class SceneBuilder {
  width: number;
  height: number;
  measure: MeasureText;
  theme: Theme;
  fonts: ResolvedFonts;
  assets?: AssetMap;
  primitives: ScenePrimitive[] = [];
  hitboxes: Scene["hitboxes"] = [];

  /**
   * 创建场景构建器，并添加覆盖整张画布的初始背景矩形。
   *
   * @param init - 构建器初始化配置，包含尺寸、测量函数、主题、字体与背景等。
   */
  constructor(init: BuilderInit) {
    this.width = init.width;
    this.height = init.height;
    this.measure = init.measure;
    this.theme = init.theme;
    this.fonts = init.fonts;
    this.assets = init.assets;
    this.primitives.push({
      type: "rect",
      x: 0,
      y: 0,
      w: init.width,
      h: init.height,
      fill: init.background ?? this.theme.paper,
    });
  }

  /**
   * 在动态内容确定总高度后调整画布高度与背景矩形尺寸。
   *
   * @param height - 调整后的画布高度。
   */
  resize(height: number): void {
    this.height = height;
    const background = this.primitives[0];
    if (background && background.type === "rect") background.h = height;
  }

  /**
   * 添加矩形图元。
   *
   * @param x - 左上角横坐标。
   * @param y - 左上角纵坐标。
   * @param w - 矩形宽度。
   * @param h - 矩形高度。
   * @param style - 可选的填充、描边、圆角与透明度等样式。
   * @returns 创建的矩形图元对象。
   */
  rect(
    x: number,
    y: number,
    w: number,
    h: number,
    style: Omit<RectPrimitive, "type" | "x" | "y" | "w" | "h"> = {},
  ): RectPrimitive {
    const primitive: RectPrimitive = { type: "rect", x, y, w, h, ...style };
    this.primitives.push(primitive);
    return primitive;
  }

  /**
   * 添加圆形图元。
   *
   * @param cx - 圆心横坐标。
   * @param cy - 圆心纵坐标。
   * @param r - 半径。
   * @param style - 可选的填充、描边、线宽与透明度样式。
   */
  circle(
    cx: number,
    cy: number,
    r: number,
    style: { fill?: string; stroke?: string; strokeWidth?: number; opacity?: number } = {},
  ): void {
    this.primitives.push({ type: "circle", cx, cy, r, ...style });
  }

  /**
   * 添加直线图元。
   *
   * @param x1 - 起点横坐标。
   * @param y1 - 起点纵坐标。
   * @param x2 - 终点横坐标。
   * @param y2 - 终点纵坐标。
   * @param color - 线条颜色。
   * @param width - 线条宽度，默认为 1。
   * @param dash - 可选的虚线分段长度数组。
   * @param opacity - 可选的透明度。
   */
  line(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: string,
    width = 1,
    dash?: number[],
    opacity?: number,
  ): void {
    this.primitives.push({
      type: "line",
      x1,
      y1,
      x2,
      y2,
      color,
      width,
      ...(dash ? { dash } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
    });
  }

  /**
   * 添加折线图元。
   *
   * @param points - 折线顶点坐标数组。
   * @param color - 折线颜色。
   * @param width - 线宽，默认为 1.5。
   * @param opacity - 可选的透明度。
   * @param closed - 是否闭合折线，默认为 false。
   */
  polyline(
    points: Array<[number, number]>,
    color: string,
    width = 1.5,
    opacity?: number,
    closed = false,
  ): void {
    this.primitives.push({
      type: "polyline",
      points,
      color,
      width,
      ...(closed ? { closed } : {}),
      ...(opacity !== undefined ? { opacity } : {}),
    });
  }

  /**
   * 添加文本图元。
   *
   * @param text - 文本内容。
   * @param x - 文本锚点横坐标。
   * @param baselineY - 文本基线纵坐标。
   * @param options - 字号、字体、颜色、对齐与字距等文本样式。
   * @returns 创建的文本图元对象。
   */
  text(text: string, x: number, baselineY: number, options: TextDrawOptions): TextPrimitive {
    const primitive: TextPrimitive = {
      type: "text",
      text,
      x,
      y: baselineY,
      size: options.size,
      family: options.family,
      weight: options.weight ?? 400,
      color: options.color,
      align: options.align ?? "left",
      ...(options.letterSpacing ? { letterSpacing: options.letterSpacing } : {}),
      ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
      ...(options.style ? { style: options.style } : {}),
    };
    this.primitives.push(primitive);
    return primitive;
  }

  /**
   * 添加图片图元，并从已注册资源中关联图片数据。
   *
   * @param src - 可选的图片资源标识。
   * @param x - 左上角横坐标。
   * @param y - 左上角纵坐标。
   * @param w - 图片宽度。
   * @param h - 图片高度。
   * @param options - 可选的透明度与填充方式。
   * @returns 是否提供了图片资源标识。
   */
  image(
    src: string | undefined,
    x: number,
    y: number,
    w: number,
    h: number,
    options: { opacity?: number; fit?: "fill" | "contain" | "cover" } = {},
  ): boolean {
    const asset = src ? this.assets?.[src] : undefined;
    const primitive: ImagePrimitive = {
      type: "image",
      x,
      y,
      w,
      h,
      ...(src ? { src } : {}),
      ...(asset?.image !== undefined ? { image: asset.image } : {}),
      fit: options.fit ?? "contain",
      ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
    };
    this.primitives.push(primitive);
    return Boolean(src);
  }

  /**
   * 添加可点击热区。
   *
   * @param x - 热区左上角横坐标。
   * @param y - 热区左上角纵坐标。
   * @param w - 热区宽度。
   * @param h - 热区高度。
   * @param action - 点击热区时触发的场景动作。
   * @param label - 可选的无障碍标签。
   */
  hit(x: number, y: number, w: number, h: number, action: SceneAction, label?: string): void {
    this.hitboxes.push({ x, y, w, h, action, ...(label ? { label } : {}) });
  }

  /**
   * 测量文本在指定字号、字体、字重与字距下的宽度。
   *
   * @param text - 待测量文本。
   * @param size - 字号。
   * @param family - 字体族。
   * @param weight - 字重，默认为 400。
   * @param letterSpacing - 字符间距，默认为 0。
   * @returns 文本宽度。
   */
  measureText(
    text: string,
    size: number,
    family: string,
    weight = 400,
    letterSpacing = 0,
  ): number {
    return textAdvance(this.measure, text, { size, family, weight }, letterSpacing);
  }

  /**
   * 使用当前构建器的测量函数对文本进行换行。
   *
   * @param text - 待换行文本。
   * @param options - 换行选项。
   * @returns 换行后的文本行数组。
   */
  wrap(text: string, options: WrapOptions): string[] {
    return wrapTextLines(this.measure, text, options);
  }

  /**
   * 绘制自动换行的段落；`y` 为段落行框顶部，返回段落总高度。
   *
   * @param text - 段落文本。
   * @param x - 段落起始横坐标或对齐锚点。
   * @param y - 段落行框顶部纵坐标。
   * @param options - 字号、字体、颜色、最大宽度、行高、对齐等选项。
   * @returns 段落占用的总高度。
   */
  paragraph(text: string, x: number, y: number, options: ParagraphOptions): number {
    const lineHeight = options.lineHeight ?? options.size * 1.62;
    const lines = this.wrap(text, {
      maxWidth: options.maxWidth,
      size: options.size,
      family: options.family,
      weight: options.weight,
      letterSpacing: options.letterSpacing,
    });
    const align = options.align ?? "left";
    const anchorX = align === "center" ? x + options.maxWidth / 2 : align === "right" ? x + options.maxWidth : x;
    lines.forEach((line, index) => {
      if (!line) return;
      const lineTop = y + index * lineHeight;
      const baseline = lineTop + (lineHeight - options.size) / 2 + options.size * 0.86;
      this.text(line, anchorX, baseline, {
        size: options.size,
        family: options.family,
        weight: options.weight,
        color: options.color,
        align,
        letterSpacing: options.letterSpacing,
        opacity: options.opacity,
      });
    });
    return lines.length * lineHeight;
  }

  /**
   * 使用最终尺寸、图元与点击热区生成页面场景。
   *
   * @param meta - 场景元数据，包含视图、标题、描述等。
   * @returns 生成的页面场景对象。
   */
  finish(meta: Scene["meta"]): Scene {
    return {
      width: this.width,
      height: this.height,
      primitives: this.primitives,
      hitboxes: this.hitboxes,
      meta,
    };
  }
}

export interface PillOptions {
  size?: number;
  family: string;
  weight?: number;
  color: string;
  background?: string;
  stroke?: string;
  strokeWidth?: number;
  paddingX?: number;
  height?: number;
  radius?: number;
  letterSpacing?: number;
  opacity?: number;
}

/**
 * 绘制药丸形标签，返回其实际尺寸。
 *
 * @param b - 场景构建器。
 * @param x - 标签左上角横坐标。
 * @param y - 标签左上角纵坐标。
 * @param label - 标签文字。
 * @param options - 字号、字体、颜色、背景、描边、内边距与圆角等选项。
 * @returns 标签的宽度与高度。
 */
export function drawPill(
  b: SceneBuilder,
  x: number,
  y: number,
  label: string,
  options: PillOptions,
): { width: number; height: number } {
  const size = options.size ?? 15;
  const height = options.height ?? 32;
  const paddingX = options.paddingX ?? 15;
  const weight = options.weight ?? 500;
  const width =
    b.measureText(label, size, options.family, weight, options.letterSpacing ?? 0) + paddingX * 2;
  b.rect(x, y, width, height, {
    r: options.radius ?? height / 2,
    ...(options.background ? { fill: options.background } : {}),
    ...(options.stroke ? { stroke: options.stroke, strokeWidth: options.strokeWidth ?? 1.2 } : {}),
    ...(options.opacity !== undefined ? { opacity: options.opacity } : {}),
  });
  b.text(label, x + width / 2, y + height / 2 + size * 0.35, {
    size,
    family: options.family,
    weight,
    color: options.color,
    align: "center",
    letterSpacing: options.letterSpacing,
  });
  return { width, height };
}

/**
 * 绘制带左箭头的返回按钮，可选绑定点击动作。
 *
 * @param b - 场景构建器。
 * @param x - 按钮左上角横坐标。
 * @param y - 按钮左上角纵坐标。
 * @param label - 按钮文字，默认为“返回”。
 * @param action - 可选的点击动作。
 * @returns 按钮宽度。
 */
export function drawBackButton(
  b: SceneBuilder,
  x: number,
  y: number,
  label = "返回",
  action?: SceneAction,
): number {
  const width = 80;
  const height = 34;
  b.rect(x, y, width, height, { r: 17, fill: b.theme.paperLight, stroke: b.theme.line, strokeWidth: 1 });
  // 左箭头
  const cx = x + 19;
  const cy = y + height / 2;
  b.line(cx + 5, cy, cx - 5, cy, b.theme.ink, 1.6);
  b.polyline(
    [
      [cx - 1, cy - 5],
      [cx - 6, cy],
      [cx - 1, cy + 5],
    ],
    b.theme.ink,
    1.6,
  );
  b.text(label, x + 33, y + height / 2 + 5.3, {
    size: 15,
    family: b.fonts.ui,
    weight: 500,
    color: b.theme.inkSoft,
  });
  if (action) b.hit(x - 4, y - 4, width + 8, height + 8, action, label);
  return width;
}

/**
 * 绘制齿轮图标。
 *
 * @param b - 场景构建器。
 * @param cx - 图标中心横坐标。
 * @param cy - 图标中心纵坐标。
 * @param size - 图标尺寸。
 * @param color - 图标颜色。
 */
export function drawGearIcon(b: SceneBuilder, cx: number, cy: number, size: number, color: string): void {
  const outer = size * 0.42;
  const inner = size * 0.17;
  b.circle(cx, cy, outer, { stroke: color, strokeWidth: 1.8 });
  b.circle(cx, cy, inner, { fill: color });
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI / 4) * i;
    const x1 = cx + Math.cos(angle) * outer;
    const y1 = cy + Math.sin(angle) * outer;
    const x2 = cx + Math.cos(angle) * (outer + size * 0.15);
    const y2 = cy + Math.sin(angle) * (outer + size * 0.15);
    b.line(x1, y1, x2, y2, color, 2.1);
  }
}

/**
 * 绘制向右的播放三角图标。
 *
 * @param b - 场景构建器。
 * @param cx - 图标中心横坐标。
 * @param cy - 图标中心纵坐标。
 * @param size - 图标尺寸。
 * @param color - 图标颜色。
 */
export function drawPlayIcon(b: SceneBuilder, cx: number, cy: number, size: number, color: string): void {
  const r = size * 0.42;
  b.polyline(
    [
      [cx - r * 0.55, cy - r],
      [cx + r * 0.95, cy],
      [cx - r * 0.55, cy + r],
    ],
    color,
    size * 0.16,
    undefined,
    true,
  );
}

/**
 * 绘制向右的尖角箭头。
 *
 * @param b - 场景构建器。
 * @param cx - 箭头中心横坐标。
 * @param cy - 箭头中心纵坐标。
 * @param size - 箭头尺寸。
 * @param color - 箭头颜色。
 * @param width - 线宽，默认为 1.8。
 */
export function drawChevronRight(b: SceneBuilder, cx: number, cy: number, size: number, color: string, width = 1.8): void {
  b.polyline(
    [
      [cx - size * 0.24, cy - size * 0.5],
      [cx + size * 0.26, cy],
      [cx - size * 0.24, cy + size * 0.5],
    ],
    color,
    width,
  );
}

/**
 * 绘制勾选标记。
 *
 * @param b - 场景构建器。
 * @param cx - 标记中心横坐标。
 * @param cy - 标记中心纵坐标。
 * @param size - 标记尺寸。
 * @param color - 标记颜色。
 * @param width - 线宽，默认为 2。
 */
export function drawCheck(b: SceneBuilder, cx: number, cy: number, size: number, color: string, width = 2): void {
  b.polyline(
    [
      [cx - size * 0.42, cy],
      [cx - size * 0.08, cy + size * 0.32],
      [cx + size * 0.48, cy - size * 0.34],
    ],
    color,
    width,
  );
}

/**
 * 绘制由十字与斜线组成的星芒装饰。
 *
 * @param b - 场景构建器。
 * @param cx - 中心横坐标。
 * @param cy - 中心纵坐标。
 * @param r - 星芒半径。
 * @param color - 星芒颜色。
 * @param width - 线宽，默认为 1.4。
 */
export function drawSpark(b: SceneBuilder, cx: number, cy: number, r: number, color: string, width = 1.4): void {
  b.line(cx - r, cy, cx + r, cy, color, width);
  b.line(cx, cy - r, cx, cy + r, color, width);
  const d = r * 0.42;
  b.line(cx - d, cy - d, cx + d, cy + d, color, width * 0.75, undefined, 0.65);
  b.line(cx + d, cy - d, cx - d, cy + d, color, width * 0.75, undefined, 0.65);
}

export interface HeaderOptions {
  title: string;
  eyebrow: string;
  subtitle?: string;
  sectionLabel?: string;
  kanjiWatermark?: string;
  back?: SceneAction;
  backLabel?: string;
  rightLabel?: string;
  rightAction?: SceneAction;
}

/**
 * 绘制编辑风格页面刊头，包含品牌标识、引题、主标题、副标题与可选返回按钮等。
 *
 * @param b - 场景构建器。
 * @param options - 页眉标题、副标题、水印、返回按钮与右侧标签等配置。
 * @returns 页眉下方的内容起始纵坐标。
 */
export function drawPageHeader(b: SceneBuilder, options: HeaderOptions): number {
  const { theme, fonts } = b;
  const left = PAGE_PADDING;
  const right = b.width - PAGE_PADDING;

  // 标题区域背后的汉字水印。
  if (options.kanjiWatermark) {
    b.text(options.kanjiWatermark, right + 4, 208, {
      size: 172,
      family: fonts.serif,
      weight: 700,
      color: theme.ink,
      align: "right",
      opacity: 0.045,
    });
  }

  // 品牌标识：带“日”字的朱红印章与加宽字距的文字标志。
  b.rect(left, 40, 36, 36, { r: 9, fill: theme.accent });
  b.text("日", left + 18, 65.5, {
    size: 21,
    family: fonts.serif,
    weight: 700,
    color: theme.white,
    align: "center",
  });
  b.text("NIHONGO TYPESET", left + 48, 56.5, {
    size: 13.5,
    family: fonts.ui,
    weight: 700,
    color: theme.ink,
    letterSpacing: 2.2,
  });
  b.text("日本語組版ライブラリ", left + 48, 73, {
    size: 11.5,
    family: fonts.ui,
    weight: 500,
    color: theme.muted,
    letterSpacing: 0.8,
  });

  if (options.back) {
    drawBackButton(b, right - 80, 41, options.backLabel ?? "返回", options.back);
  } else if (options.rightLabel) {
    const size = 13.5;
    const width = b.measureText(options.rightLabel, size, fonts.ui, 600, 1.2) + 30;
    const x = right - width;
    drawPill(b, x, 40, options.rightLabel, {
      family: fonts.ui,
      size,
      weight: 600,
      color: theme.inkSoft,
      background: theme.paperLight,
      stroke: theme.line,
      height: 32,
      paddingX: 15,
      letterSpacing: 1.2,
    });
    if (options.rightAction) b.hit(x, 36, width, 40, options.rightAction, options.rightLabel);
  }

  // 标题上方的小引题。
  b.line(left, 112, left + 24, 112, theme.accent, 2.2);
  b.text(options.eyebrow.toUpperCase(), left + 34, 117, {
    size: 12.5,
    family: fonts.ui,
    weight: 700,
    color: theme.accent,
    letterSpacing: 2.1,
  });

  // 主标题。
  b.text(options.title, left - 2, 182, {
    size: 56,
    family: fonts.serif,
    weight: 700,
    color: theme.ink,
    letterSpacing: 1.5,
  });
  if (options.subtitle) {
    b.paragraph(options.subtitle, left, 202, {
      size: 18,
      family: fonts.ui,
      weight: 400,
      color: theme.muted,
      maxWidth: 700,
      lineHeight: 28,
    });
  }

  const headerBottom = options.subtitle ? 246 : 226;
  b.line(left, headerBottom, right, headerBottom, theme.line, 1.1);
  return headerBottom + 32;
}

/**
 * 绘制页面页脚，包含品牌文字与可选的标题、页码。
 *
 * @param b - 场景构建器。
 * @param label - 页脚左侧的标题标签。
 * @param page - 右侧显示的页码文本。
 */
export function drawFooter(
  b: SceneBuilder,
  label: string,
  page?: string,
): void {
  const { theme, fonts } = b;
  const left = PAGE_PADDING;
  const right = b.width - PAGE_PADDING;
  const y = b.height - 54;
  b.line(left, y, right, y, theme.line, 1);
  b.text("NIHONGO TYPESET  ·  日本語組版", left, y + 26, {
    size: 11.5,
    family: fonts.ui,
    weight: 600,
    color: theme.muted,
    letterSpacing: 1.4,
  });
  b.text(page ? `${label}  /  ${page}` : label, right, y + 26, {
    size: 11.5,
    family: fonts.ui,
    weight: 500,
    color: theme.muted,
    align: "right",
    letterSpacing: 1,
  });
}

/**
 * 根据布局选项解析字体与主题，并创建配置完整的场景构建器。
 *
 * @param width - 画布宽度。
 * @param height - 画布高度。
 * @param measure - 文本测量函数。
 * @param options - 布局选项。
 * @param background - 可选的画布背景色；缺省时使用主题纸张色。
 * @returns 新创建的场景构建器。
 */
export function createBuilder(
  width: number,
  height: number,
  measure: MeasureText,
  options: LayoutOptions,
  background?: string,
): SceneBuilder {
  const fonts = resolveLayoutFonts(options);
  const theme = resolveTheme(options.theme);
  return new SceneBuilder({
    width,
    height,
    measure,
    theme,
    fonts,
    assets: options.assets,
    background: background ?? theme.paper,
  });
}

/**
 * 将数值限制在指定区间内。
 *
 * @param value - 待限制的数值。
 * @param min - 最小值。
 * @param max - 最大值。
 * @returns 限制后的数值。
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
