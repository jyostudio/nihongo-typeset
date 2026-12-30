import type { RubyMode, RubyTextLayout, Scene, ToneColor, ToneMode, WritingMode } from "@jyostudio/nihongo-typeset";
import type { NihongoTextElement } from "@jyostudio/nihongo-typeset/elements";
import "@jyostudio/nihongo-typeset/elements";
import "./style.css";

/** Demo 使用的示例文本。 */
const EXAMPLES = [
  { label: "天气", text: "今日はいい天気ですね。" },
  { label: "日常", text: "私は毎日日本語を勉強します。" },
  { label: "长句", text: "朝の「静かな光」の中で、古い家の窓に小さな花が並んでいました。" },
];

/** 演示用系统字体栈；直接通过 CSS font-family 交给组件读取。 */
const FONT_STACKS = {
  sans: '"Hiragino Sans", "Yu Gothic", "Meiryo", "Noto Sans JP", "Noto Sans CJK JP", sans-serif',
  serif: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Serif CJK JP", serif',
} as const;

interface DemoState {
  text: string;
  toneMode: ToneMode;
  toneColor: ToneColor;
  rubyMode: RubyMode;
  writingMode: WritingMode;
  fontFamily: string;
  showRuby: boolean;
  showRomaji: boolean;
}

/** 查找必需的界面元素。 */
function $<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少界面元素：${selector}`);
  return element;
}

const input = $<HTMLTextAreaElement>("#input");
const display = $<NihongoTextElement>("#display");
const stage = $<HTMLDivElement>("#stage");
const status = $<HTMLSpanElement>("#status");
const kanaOutput = $<HTMLParagraphElement>("#kana");
const romajiOutput = $<HTMLParagraphElement>("#romaji");
const readingWarning = $<HTMLParagraphElement>("#reading-warning");
const examplesContainer = $<HTMLDivElement>("#examples");
const toneMode = $<HTMLSelectElement>("#tone-mode");
const toneColor = $<HTMLSelectElement>("#tone-color");
const rubyMode = $<HTMLSelectElement>("#ruby-mode");
const writingMode = $<HTMLSelectElement>("#writing-mode");
const fontFamily = $<HTMLSelectElement>("#font-family");
const showRuby = $<HTMLInputElement>("#show-ruby");
const showRomaji = $<HTMLInputElement>("#show-romaji");

const state: DemoState = {
  text: input.value,
  toneMode: "line",
  toneColor: "red",
  rubyMode: "auto",
  writingMode: "horizontal-tb",
  fontFamily: FONT_STACKS.sans,
  showRuby: true,
  showRomaji: true,
};

let timer: number | undefined;

/** 将当前状态同步到注音组件；读音区在组件完成排版后一起更新。 */
function render(): void {
  window.clearTimeout(timer);
  timer = undefined;
  status.textContent = "正在排版…";
  document.body.dataset.ready = "pending";
  stage.dataset.writingMode = state.writingMode;
  display.textContent = state.text;
  // 字体直接走 CSS：组件会读取宿主元素计算后的 font-family 与 font-size。
  display.style.fontFamily = state.fontFamily;
  display.options = {
    toneMode: state.toneMode,
    toneColor: state.toneColor,
    rubyMode: state.rubyMode,
    showRuby: state.showRuby,
    showRomaji: state.showRomaji,
    writingMode: state.writingMode,
    lineGap: 14,
    tokenGap: 0,
  };
}

/** 延迟合并短时间内的连续输入，避免每次按键都立即重排。 */
function scheduleRender(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(render, 80);
}

/** 将表单控件与示例按钮绑定到状态更新。 */
function bindControls(): void {
  input.addEventListener("input", (event) => {
    if ((event as InputEvent).isComposing) return;
    state.text = input.value;
    scheduleRender();
  });
  input.addEventListener("compositionend", () => {
    state.text = input.value;
    scheduleRender();
  });
  toneMode.addEventListener("change", () => {
    state.toneMode = toneMode.value as ToneMode;
    render();
  });
  toneColor.addEventListener("change", () => {
    state.toneColor = toneColor.value as ToneColor;
    render();
  });
  rubyMode.addEventListener("change", () => {
    state.rubyMode = rubyMode.value as RubyMode;
    render();
  });
  writingMode.addEventListener("change", () => {
    state.writingMode = writingMode.value as WritingMode;
    render();
  });
  fontFamily.addEventListener("change", () => {
    state.fontFamily = FONT_STACKS[fontFamily.value as keyof typeof FONT_STACKS] ?? FONT_STACKS.sans;
    render();
  });
  showRuby.addEventListener("change", () => {
    state.showRuby = showRuby.checked;
    render();
  });
  showRomaji.addEventListener("change", () => {
    state.showRomaji = showRomaji.checked;
    render();
  });
}

/** 生成快捷示例按钮，点击后替换输入文本。 */
function renderExamples(): void {
  for (const example of EXAMPLES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "example-button";
    button.textContent = example.label;
    button.title = example.text;
    button.addEventListener("click", () => {
      state.text = example.text;
      input.value = example.text;
      render();
    });
    examplesContainer.appendChild(button);
  }
}

/** 使用组件实际排版的分析结果，避免重复分词以及读音与预览不同步。 */
function main(): void {
  display.addEventListener("nihongo-rendered", (event) => {
    const { layout } = (event as CustomEvent<{ scene: Scene; layout: RubyTextLayout }>).detail;
    kanaOutput.textContent = layout.analyzed.kana || "—";
    romajiOutput.textContent = layout.analyzed.romaji || "—";
    const unknown = [...new Set(layout.analyzed.unknownKanji)];
    readingWarning.hidden = unknown.length === 0;
    readingWarning.textContent = unknown.length
      ? `以下文本缺少读音：${unknown.join("、")}。可通过自定义词典补充。`
      : "";
    status.textContent = state.text.trim() ? "排版完成" : "请输入日文";
    document.body.dataset.ready = "true";
  });
  display.addEventListener("nihongo-error", (event) => {
    const detail = (event as CustomEvent<{ error?: Error }>).detail;
    status.textContent = detail?.error?.message ?? "渲染失败";
    kanaOutput.textContent = "—";
    romajiOutput.textContent = "—";
    readingWarning.hidden = true;
    readingWarning.textContent = "";
    document.body.dataset.ready = "error";
  });

  bindControls();
  renderExamples();
  render();
}

main();
