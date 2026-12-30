/** 通用排版入口：文本、文章、音标与场景构建器。 */
export type {
  LayoutRubyText,
  PlacedMora,
  PlacedRubyBox,
  PlacedRubySegment,
  RubyTextLayout,
  RubyTextLine,
  RubyVerticalMetrics,
} from "./ruby";
export { analyzeForRuby, boxesOverlap, layoutRubyText, makeRubyChunk } from "./ruby";
export * from "./kana-pitch";
export * from "./primitives";
export * from "./article";
