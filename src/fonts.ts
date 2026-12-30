/**
 * 各平台可直接使用的系统字体栈。
 *
 * 浏览器、Web Components 与 Node 渲染器共享这些回退栈，不加载也不注册任何字体文件。
 */

/** 日文黑体（Gothic）系统字体栈。 */
export const DEFAULT_SANS_FONT_STACK =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "YuGothic", "Meiryo", "BIZ UDPGothic", "MS PGothic", "Noto Sans JP", "Noto Sans CJK JP", sans-serif';

/** 日文明朝体（Mincho）系统字体栈。 */
export const DEFAULT_SERIF_FONT_STACK =
  '"Hiragino Mincho ProN", "Yu Mincho", "YuMincho", "BIZ UDMincho", "MS PMincho", "Noto Serif JP", "Noto Serif CJK JP", serif';

/** 中文界面系统字体栈。 */
export const DEFAULT_UI_FONT_STACK =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Noto Sans CJK SC", "Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "Segoe UI", sans-serif';
