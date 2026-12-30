/**
 * 长篇日语文章排版。
 *
 * 它展示同一套语言、注音和音高引擎如何从单个词扩展到
 * 完整标注的日语文章。每个段落都经过
 * `layoutRubyText`，因此句子级音高、读音注音、罗马音与换行
 * 均来自同一套共享处理流程。
 */
import type {
  ArticleData,
  LayoutOptions,
  MeasureText,
  Scene,
} from "../types";
import { layoutRubyTextInBox } from "./ruby";
import { createBuilder, SceneBuilder } from "./primitives";
import overload from "@jyostudio/overload";

const BODY_SIZE = 23.5;
const LEAD_SIZE = 25.5;
const HEADING_SIZE = 31;

/** 使用共享注音排版引擎绘制文本块，将图元与热区加入场景并返回块高度。 */
function drawRubyBlock(
  b: SceneBuilder,
  measure: MeasureText,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  options: LayoutOptions,
  style: {
    fontSize: number;
    family: string;
    weight?: number;
    color?: string;
    kanaColor?: string;
    showRomaji?: boolean;
    toneMode?: LayoutOptions["toneMode"];
    toneColor?: LayoutOptions["toneColor"];
    lineGap?: number;
  },
): number {
  const { theme } = b;
  const layout = layoutRubyTextInBox(text, measure, {
    fontFamily: style.family,
    fontSize: style.fontSize,
    fontWeight: style.weight ?? 400,
    color: style.color ?? theme.ink,
    kanaFontFamily: style.family,
    kanaFontWeight: 500,
    kanaColor: style.kanaColor ?? "#8d7466",
    romajiFontFamily: options.fontFamily ?? b.fonts.sans,
    romajiFontWeight: 400,
    romajiColor: "#8d8076",
    showRuby: options.showRuby !== false,
    showRomaji: options.showRomaji !== false && style.showRomaji !== false,
    rubyMode: options.rubyMode ?? "auto",
    toneMode: style.toneMode ?? options.toneMode ?? "line",
    toneColor: style.toneColor ?? options.toneColor ?? "red",
    dictionary: options.dictionary,
    useDictionary: options.useDictionary !== false,
    maxWidth,
    x,
    y,
    wrap: true,
    lineGap: style.lineGap ?? 13,
    tokenGap: 0,
    debugBoxes: options.debugBoxes === true,
  });
  b.primitives.push(...layout.primitives);
  b.hitboxes.push(...layout.hitboxes);
  return layout.height;
}

/**
 * 将带标注的长篇日语文章排版为一个场景。
 *
 * 默认宽度为 1080px，正文栏宽 860px。标题、副标题、
 * 章节标题、正文段落和结尾均带有注音；正文还会
 * 应用音高（由所选 `toneMode` 控制）和罗马音。
 *
 * @param data 文章数据，包括标题、导语、小节和结尾。
 * @param measure 文本宽度度量函数。
 * @param options 主题、字体、注音、音标与罗马音等排版选项；省略时使用默认值。
 * @returns 与渲染后端无关的文章场景。
 * @throws 尝试用固定文章模板排版竖排，或重载参数不匹配时抛出错误。
 */
function layoutArticleImpl(
  data: ArticleData,
  measure: MeasureText,
  options: LayoutOptions = {},
): Scene {
  if ((options as { writingMode?: string }).writingMode === "vertical-rl") {
    throw new Error("长篇文章模板仅支持横排；请用 layoutRubyText 的 writingMode 选项逐段排版竖排文本。");
  }
  const width = options.width ?? 1080;
  const b = createBuilder(width, 2400, measure, options);
  const { theme, fonts } = b;
  const contentWidth = Math.min(860, width - 160);
  const left = (width - contentWidth) / 2;
  const right = left + contentWidth;
  const bodyFamily = options.fontFamily ?? fonts.sans;
  const displayFamily = options.displayFontFamily ?? fonts.serif;

  // 报头区域。
  b.rect(left, 66, 34, 3, { fill: theme.accent });
  b.text(data.kicker ?? "ESSAY · 随筆", left + 46, 76, {
    size: 12.5,
    family: fonts.ui,
    weight: 700,
    color: theme.accent,
    letterSpacing: 2.2,
  });
  b.text("NIHONGO TYPESET  ·  読み物", right, 76, {
    size: 11.5,
    family: fonts.ui,
    weight: 600,
    color: theme.muted,
    letterSpacing: 1.4,
    align: "right",
  });

  // 标题带注音，但不显示罗马音/音高。
  let y = 108;
  const titleHeight = drawRubyBlock(b, measure, data.title, left, y, contentWidth, options, {
    fontSize: 48,
    family: displayFamily,
    weight: 700,
    kanaColor: theme.accent,
    showRomaji: false,
    toneMode: "none",
    lineGap: 6,
  });
  y += titleHeight + 8;
  if (data.subtitle) {
    const subHeight = drawRubyBlock(b, measure, data.subtitle, left, y, contentWidth, options, {
      fontSize: 19,
      family: fonts.ui,
      weight: 400,
      color: theme.inkSoft,
      kanaColor: theme.muted,
      showRomaji: false,
      toneMode: "none",
      lineGap: 5,
    });
    y += subHeight + 10;
  }

  const meta = [data.author, data.date].filter(Boolean).join("　·　");
  if (meta) {
    b.text(meta, left, y + 18, {
      size: 13,
      family: fonts.ui,
      weight: 500,
      color: theme.muted,
      letterSpacing: 0.5,
    });
    y += 36;
  }
  b.line(left, y + 8, right, y + 8, theme.line, 1.1);
  y += 34;

  // 导语段落；字号稍大、字重稍重。
  if (data.lead) {
    const leadHeight = drawRubyBlock(b, measure, data.lead, left, y, contentWidth, options, {
      fontSize: LEAD_SIZE,
      family: bodyFamily,
      weight: 500,
      lineGap: 15,
    });
    y += leadHeight + 28;
    b.line(left, y, left + 48, y, theme.accent, 2);
    y += 34;
  }

  data.sections.forEach((section, index) => {
    if (section.heading) {
      const numberText = String(index + 1).padStart(2, "0");
      const headingX = left + 62;
      const headingLayout = layoutRubyTextInBox(section.heading, measure, {
        fontFamily: displayFamily,
        fontSize: HEADING_SIZE,
        fontWeight: 700,
        color: theme.ink,
        kanaFontFamily: displayFamily,
        kanaFontWeight: 600,
        kanaColor: theme.accent,
        showRuby: options.showRuby !== false,
        showRomaji: false,
        toneMode: "none",
        rubyMode: "auto",
        maxWidth: contentWidth - 62,
        x: headingX,
        y,
        wrap: true,
        lineGap: 7,
      });
      b.primitives.push(...headingLayout.primitives);
      b.text(numberText, left, y + headingLayout.metrics.mainBaseline, {
        size: 38,
        family: fonts.serif,
        weight: 700,
        color: theme.accent,
        opacity: 0.92,
        letterSpacing: 1,
      });
      y += headingLayout.height + 8;
      b.line(left, y, right, y, theme.softLine, 1);
      y += 18;
    }

    section.paragraphs.forEach((paragraph, paragraphIndex) => {
      const h = drawRubyBlock(b, measure, paragraph, left, y, contentWidth, options, {
        fontSize: BODY_SIZE,
        family: bodyFamily,
        weight: 400,
        lineGap: 13,
      });
      y += h + (paragraphIndex === section.paragraphs.length - 1 ? 32 : 22);
    });
    y += 4;
  });

  if (data.closing) {
    b.line(left, y + 2, right, y + 2, theme.line, 1.1);
    y += 26;
    const closingHeight = drawRubyBlock(b, measure, data.closing, left, y, contentWidth, options, {
      fontSize: BODY_SIZE,
      family: bodyFamily,
      weight: 500,
      lineGap: 13,
    });
    y += closingHeight + 12;
  }

  // 页脚分隔线与版本说明。
  y += 34;
  b.line(left, y, right, y, theme.line, 1.1);
  b.text("NIHONGO TYPESET  ·  日本語組版", left, y + 28, {
    size: 11.5,
    family: fonts.ui,
    weight: 600,
    color: theme.muted,
    letterSpacing: 1.4,
  });
  b.text(data.footerNote ?? data.title, right, y + 28, {
    size: 11.5,
    family: fonts.ui,
    weight: 500,
    color: theme.muted,
    letterSpacing: 0.8,
    align: "right",
  });
  y += 66;
  b.resize(y);
  return b.finish({
    title: data.title,
    description: `长篇文章 · ${data.title} · 句子级音标 / 假名 / 罗马音`,
  });
}

/** 长篇文章排版函数的重载定义。 */
export interface LayoutArticle {
  /**
   * 使用默认排版选项排版长篇文章。
   *
   * @param data 文章数据，包括标题、导语、小节和结尾。
   * @param measure 文本宽度度量函数。
   * @returns 与渲染后端无关的文章场景。
   */
  (data: ArticleData, measure: MeasureText): Scene;
  /**
   * 使用显式排版选项排版长篇文章。
   *
   * @param data 文章数据。
   * @param measure 文本宽度度量函数。
   * @param options 字体、音标、注音与罗马音等排版选项；传入 `undefined` 时使用默认值。
   * @returns 与渲染后端无关的文章场景。
   */
  (data: ArticleData, measure: MeasureText, options: LayoutOptions | undefined): Scene;
}

/**
 * 将带标注的长篇日语文章排版为一个场景，支持省略或传入选项参数的两个重载。
 *
 * @param data 文章数据，包括标题、副标题、导语、章节正文与结尾。
 * @param measure 文本宽度度量函数。
 * @param options 主题、字体、注音、音标与罗马音等排版选项；省略或传入 `undefined` 时使用默认值。
 * @returns 与渲染后端无关的文章场景。
 * @throws 长篇文章模板被要求竖排，或参数类型/数量不匹配任何重载时抛出错误。
 */
export const layoutArticle: LayoutArticle = overload()
  // 重载：文章数据与度量函数，省略选项参数。
  .add([Object, Function], (data, measure) =>
    layoutArticleImpl(data as ArticleData, measure as MeasureText, {}),
  )
  // 重载：文章数据、度量函数与显式 undefined 选项。
  .add([Object, Function, undefined], (data, measure) =>
    layoutArticleImpl(data as ArticleData, measure as MeasureText, {}),
  )
  // 重载：文章数据、度量函数与选项对象。
  .add([Object, Function, Object], (data, measure, options) =>
    layoutArticleImpl(data as ArticleData, measure as MeasureText, (options ?? {}) as LayoutOptions),
  )
  .compile() as LayoutArticle;
