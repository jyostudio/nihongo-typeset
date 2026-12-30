import type {
  AnalyzedChunk,
  MeasureText,
  RubyMode,
  WebRubyTextOptions,
  Scene,
  SceneAction,
  ToneColor,
  ToneMode,
  WritingMode,
} from "./types";
import { layoutRubyTextInBox, makeRubyChunk } from "./layout/ruby";
import type { RubyTextLayoutOptions } from "./layout/ruby";
import { resolveLayoutFonts } from "./layout/primitives";
import { kanaToRomaji } from "./language/kana";
import { sceneToSvgString, escapeXml } from "./render/svg";
import { createBrowserMeasure, ensureWebFontsReady } from "./web";

const TEXT_ATTRIBUTES = [
  "text",
  "kana",
  "font-family",
  "ruby-mode",
  "show-ruby",
  "show-romaji",
  "tone-mode",
  "tone-color",
  "tone-line-width",
  "writing-mode",
  "debug-boxes",
  "particle-width",
] as const;

const TEXT_STYLE = `
:host { display: block; color: inherit; }
.font-size-probe { position: absolute; width: 0; height: 1em; visibility: hidden; pointer-events: none; }
.stage { display: block; }
.stage[data-writing-mode="vertical-rl"] { overflow-x: auto; overflow-y: hidden; }
.stage svg { display: block; max-width: 100%; height: auto; }
.stage[data-writing-mode="vertical-rl"] svg { max-width: none; }
.ng-hit { cursor: pointer; outline: none; }
.ng-hit:focus-visible { stroke: rgba(195, 74, 54, 0.85); stroke-width: 2; fill: rgba(195, 74, 54, 0.08); }
.ng-error { box-sizing: border-box; padding: 12px 14px; border: 1px solid #d9b6ad; border-radius: 10px; background: #fbefe9; color: #7f2f21; font: 13px/1.6 ui-sans-serif, system-ui, sans-serif; }
`;

/**
 * 读取布尔属性；`"false"` 与 `"0"` 视为 `false`，其余存在值视为 `true`。
 *
 * @param el 目标元素。
 * @param name 属性名称。
 * @returns 属性不存在时返回 `undefined`，否则返回解析后的布尔值。
 */
function boolAttr(el: Element, name: string): boolean | undefined {
  if (!el.hasAttribute(name)) return undefined;
  const value = el.getAttribute(name);
  return value !== "false" && value !== "0";
}

/**
 * 读取数值属性。
 *
 * @param el 目标元素。
 * @param name 属性名称。
 * @returns 属性缺失、为空或不是有限数时返回 `undefined`，否则返回解析后的数值。
 */
function numberAttr(el: Element, name: string): number | undefined {
  const value = el.getAttribute(name);
  if (value === null || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * 将属性值或别名规范化为音调模式。
 *
 * @param value 原始属性值。
 * @returns 匹配的音调模式；为空或无法识别时返回 `undefined`。
 */
function toneModeValue(value: string | null | undefined): ToneMode | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "none" || normalized === "line" || normalized === "simple" || normalized === "number") {
    return normalized;
  }
  const aliases: Record<string, ToneMode> = {
    off: "none",
    "不显示": "none",
    "折线": "line",
    fold: "line",
    "连线": "line",
    "简标": "simple",
    "数字": "number",
  };
  return aliases[normalized];
}

/**
 * 将属性值规范化为音调颜色；支持 `red`、`black`、`blue` 或 CSS 颜色字符串。
 *
 * @param value 原始属性值。
 * @returns 规范化的颜色值；为空或无法识别时返回 `undefined`。
 */
function toneColorValue(value: string | null | undefined): ToneColor | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "red" || normalized === "black" || normalized === "blue") return normalized;
  if (normalized.startsWith("#") || normalized.startsWith("rgb") || normalized.startsWith("hsl")) {
    return value.trim();
  }
  return undefined;
}

/**
 * 为指定的点击区域派发可冒泡、可穿透 Shadow DOM 的 `nihongo-action` 自定义事件。
 *
 * @param host 派发事件的自定义元素宿主。
 * @param hitboxes 当前场景的点击区域列表。
 * @param index 被激活的点击区域索引。
 */
function emitSceneAction(host: HTMLElement, hitboxes: Scene["hitboxes"], index: number): void {
  const hitbox = hitboxes[index];
  if (!hitbox) return;
  const action: SceneAction = hitbox.action;
  if (!action || action.type === "noop") return;
  host.dispatchEvent(
    new CustomEvent("nihongo-action", {
      detail: action,
      bubbles: true,
      composed: true,
    }),
  );
}

/**
 * 在 Shadow DOM 根节点上绑定点击与键盘（Enter/空格）事件，用于激活带 `data-ng-hit` 标记的点击目标。
 *
 * @param root 组件的 Shadow DOM 根节点。
 * @param host 派发动作事件的自定义元素宿主。
 * @param getHitboxes 返回当前场景点击区域列表的函数。
 */
function attachHitListeners(root: ShadowRoot, host: HTMLElement, getHitboxes: () => Scene["hitboxes"]): void {
  /**
   * 根据事件目标上的 `data-ng-hit` 索引触发对应的场景动作。
   *
   * @param event 触发激活的点击或键盘事件。
   */
  const activate = (event: Event): void => {
    const target = event.target as Element | null;
    const hit = target?.closest?.("[data-ng-hit]");
    if (!hit) return;
    const index = Number(hit.getAttribute("data-ng-hit"));
    if (!Number.isInteger(index)) return;
    emitSceneAction(host, getHitboxes(), index);
  };
  root.addEventListener("click", activate);
  root.addEventListener("keydown", (event) => {
    const key = (event as KeyboardEvent).key;
    if (key !== "Enter" && key !== " ") return;
    const target = event.target as Element | null;
    if (!target?.closest?.("[data-ng-hit]")) return;
    event.preventDefault();
    activate(event);
  });
}

/**
 * 构造用于在组件中展示错误信息的提示标记。
 *
 * @param message 需要转义并展示的错误信息。
 * @returns 包含错误文本的 HTML 字符串。
 */
function errorMarkup(message: string): string {
  return `<div class="ng-error" role="alert">${escapeXml(message)}</div>`;
}

/**
 * `<jyo-nihongo>` 是一个轻量的注音文本组件，正文直接写在标签内容中：
 *
 * ```html
 * <jyo-nihongo tone-mode="line" tone-color="red">今日はいい天気ですね。</jyo-nihongo>
 * ```
 *
 * 修改 `textContent` 会自动触发重新排版；为兼容旧写法，也仍可回退使用 `text` 属性。
 * 如需显式标注或传入自定义词典，请使用 `.chunks` 或 `.options` 属性。
 */
export class NihongoTextElement extends HTMLElement {
  /**
   * 返回组件需要监听变化的属性名列表。
   *
   * @returns 文本元素的可观察属性名只读数组。
   */
  static get observedAttributes(): readonly string[] {
    return TEXT_ATTRIBUTES;
  }

  private root: ShadowRoot | null = null;
  private stage: HTMLDivElement | null = null;
  private chunksValue: AnalyzedChunk[] | null = null;
  private optionsValue: WebRubyTextOptions = {};
  private currentScene: Scene | null = null;
  private currentHitboxes: Scene["hitboxes"] = [];
  private renderToken = 0;
  private scheduled = false;
  private resizeObserver: ResizeObserver | null = null;
  private textObserver: MutationObserver | null = null;
  private styleObserver: MutationObserver | null = null;
  private fontSizeProbe: HTMLSpanElement | null = null;
  private lastObservedWidth = 0;
  private lastFontSize = 0;
  private lastMaxHeight: number | undefined;
  private widthReady = false;
  private readonly onWindowResize = (): void => this.checkLayoutStyle();

  /** 创建 `<jyo-nihongo>` 元素实例。 */
  constructor() {
    super();
  }

  /**
   * 显式标注。省略时会分析 `text` 属性中的文本。
   *
   * @returns 当前显式标注数组；未设置时为 `null`。
   */
  get chunks(): AnalyzedChunk[] | null {
    return this.chunksValue;
  }

  /**
   * 设置显式标注并调度一次渲染；传入空值时清除标注。
   *
   * @param value 新的标注数组，可为 `null` 或 `undefined`。
   */
  set chunks(value: AnalyzedChunk[] | null | undefined) {
    this.chunksValue = value ?? null;
    this.scheduleRender();
  }

  /**
   * 获取注音文本布局选项。
   *
   * @returns 当前注音文本布局选项。
   */
  get options(): WebRubyTextOptions {
    return this.optionsValue;
  }

  /**
   * 设置注音文本布局选项并调度一次渲染；传入空值时重置为空对象。
   *
   * @param value 新的注音文本选项，可为 `null` 或 `undefined`。
   */
  set options(value: WebRubyTextOptions | null | undefined) {
    this.optionsValue = value ?? {};
    this.scheduleRender();
  }

  /**
   * 获取最近一次完成布局的场景。
   *
   * @returns 当前场景；尚未渲染或渲染出错时为 `null`。
   */
  get scene(): Scene | null {
    return this.currentScene;
  }

  /** 元素插入文档时初始化 Shadow DOM、监听正文与宽度变化，并开始异步渲染。 */
  connectedCallback(): void {
    this.ensureShadow();
    if (typeof MutationObserver !== "undefined" && !this.textObserver) {
      this.textObserver = new MutationObserver(() => this.scheduleRender());
      this.textObserver.observe(this, { childList: true, subtree: true, characterData: true });
    }
    if (typeof MutationObserver !== "undefined" && !this.styleObserver) {
      this.styleObserver = new MutationObserver(() => this.checkLayoutStyle());
      // 继承样式可能由任意祖先的 class/style 改变，不能仅监听宿主自身。
      for (let element: Element | null = this; element; element = element.parentElement ??
        ((element.getRootNode() as ShadowRoot).host ?? null)) {
        this.styleObserver.observe(element, { attributes: true, attributeFilter: ["style", "class"] });
      }
    }
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver?.disconnect();
      this.resizeObserver = new ResizeObserver(() => this.checkLayoutStyle());
      this.resizeObserver.observe(this);
      // 即使宿主宽高固定，继承字号改变仍会改变 1em 探针的高度。
      if (this.fontSizeProbe) this.resizeObserver.observe(this.fontSizeProbe);
    }
    window.addEventListener("resize", this.onWindowResize);
    void this.render();
  }

  /** 元素从文档移除时使进行中的异步渲染失效，并断开尺寸监听。 */
  disconnectedCallback(): void {
    this.renderToken += 1;
    this.textObserver?.disconnect();
    this.textObserver = null;
    this.styleObserver?.disconnect();
    this.styleObserver = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener("resize", this.onWindowResize);
  }

  /**
   * 响应属性变化并调度重新渲染。
   *
   * @param _name 发生变化的属性名（当前不区分属性）。
   * @param oldValue 变化前的属性值。
   * @param newValue 变化后的属性值。
   */
  attributeChangedCallback(_name: string, oldValue: string | null, newValue: string | null): void {
    if (oldValue === newValue) return;
    this.scheduleRender();
  }

  /** 惰性创建 Shadow DOM 结构并绑定点击事件监听。 */
  private ensureShadow(): void {
    if (!this.root) {
      this.root = this.attachShadow({ mode: "open" });
      this.root.innerHTML = `<style>${TEXT_STYLE}</style><span class="font-size-probe" aria-hidden="true"></span><div class="stage" part="stage"></div>`;
      this.stage = this.root.querySelector(".stage") as HTMLDivElement;
      this.fontSizeProbe = this.root.querySelector(".font-size-probe") as HTMLSpanElement;
      attachHitListeners(this.root, this, () => this.currentHitboxes);
    }
  }

  /** 在微任务中合并多次变更并调度一次渲染。 */
  private scheduleRender(): void {
    if (!this.isConnected || this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      if (this.isConnected) void this.render();
    });
  }

  /**
   * 从元素的 HTML 属性解析注音文本选项；未设置的属性不会出现在结果中。
   *
   * @returns 由当前属性解析出的注音文本选项。
   */
  private attributeRubyOptions(): WebRubyTextOptions {
    const options: WebRubyTextOptions = {};
    const tone = toneModeValue(this.getAttribute("tone-mode"));
    if (tone) options.toneMode = tone;
    const color = toneColorValue(this.getAttribute("tone-color"));
    if (color) options.toneColor = color;
    const lineWidth = numberAttr(this, "tone-line-width");
    if (lineWidth !== undefined) options.toneLineWidth = lineWidth;
    const particleWidth = numberAttr(this, "particle-width");
    if (particleWidth !== undefined) options.particleWidth = particleWidth;
    const writingMode = this.getAttribute("writing-mode");
    if (writingMode) {
      const normalized = writingMode.trim().toLowerCase();
      if (
        normalized === "vertical-rl" ||
        normalized === "vertical" ||
        normalized === "縦書き" ||
        normalized === "竖排"
      ) {
        options.writingMode = "vertical-rl" satisfies WritingMode;
      } else if (
        normalized === "horizontal-tb" ||
        normalized === "horizontal" ||
        normalized === "横書き" ||
        normalized === "横排"
      ) {
        options.writingMode = "horizontal-tb" satisfies WritingMode;
      }
    }
    const rubyMode = this.getAttribute("ruby-mode");
    if (rubyMode) options.rubyMode = rubyMode as RubyMode;
    const showRuby = boolAttr(this, "show-ruby");
    if (showRuby !== undefined) options.showRuby = showRuby;
    const showRomaji = boolAttr(this, "show-romaji");
    if (showRomaji !== undefined) options.showRomaji = showRomaji;
    const debug = boolAttr(this, "debug-boxes");
    if (debug !== undefined) options.debugBoxes = debug;
    const fontFamily = this.getAttribute("font-family");
    if (fontFamily) options.fontFamily = fontFamily;
    return options;
  }

  /**
   * 读取要排版的原文：优先使用标签内容，内容为空时回退到 `text` 属性。
   *
   * @returns 去除首尾空白后的原文。
   */
  private sourceText(): string {
    const content = (this.textContent ?? "").trim();
    if (content) return content;
    return this.getAttribute("text") ?? "";
  }

  /**
   * 读取元素 CSS 内容盒的可用宽度，不包含左右内边距。
   *
   * @returns 内容盒宽度（像素）；元素隐藏或尚未布局时可能为 `0`。
   */
  private contentWidth(): number {
    const style = getComputedStyle(this);
    const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(style.paddingRight) || 0;
    return Math.max(0, this.clientWidth - paddingLeft - paddingRight);
  }

  /** CSS max-height 限定竖排列高；border-box 时扣除内边距与边框。 */
  private contentMaxHeight(style: CSSStyleDeclaration): number | undefined {
    let height = Number.parseFloat(style.maxHeight);
    if (!Number.isFinite(height) || height <= 0 || !style.maxHeight.endsWith("px")) return undefined;
    if (style.boxSizing === "border-box") {
      for (const value of [style.paddingTop, style.paddingBottom, style.borderTopWidth, style.borderBottomWidth]) {
        height -= Number.parseFloat(value) || 0;
      }
    }
    return height > 0 ? height : undefined;
  }

  /** 仅在影响布局的 CSS 值改变时重排，避免输出高度变化引发渲染循环。 */
  private checkLayoutStyle(): void {
    if (!this.widthReady) return;
    const style = getComputedStyle(this);
    const fontSize = Number.parseFloat(style.fontSize);
    if (Math.abs(this.contentWidth() - this.lastObservedWidth) > 1 ||
      fontSize !== this.lastFontSize || this.contentMaxHeight(style) !== this.lastMaxHeight) {
      this.scheduleRender();
    }
  }

  /**
   * 将注音文本布局并绘制到 Shadow DOM + SVG。
   * 优先使用显式标注，其次使用标签内容（或 `text` 属性）与 `kana` 属性，否则直接分析文本；
   * 出错时展示错误信息并派发 `nihongo-error` 事件。
   *
   * @returns 在本次渲染完成（无论成功或已处理错误）后完成的 Promise。
   */
  async render(): Promise<void> {
    this.ensureShadow();
    const token = ++this.renderToken;
    try {
      await ensureWebFontsReady();
      if (token !== this.renderToken) return;
      const merged: WebRubyTextOptions = { ...this.attributeRubyOptions(), ...this.optionsValue };
      // 未显式传入字体选项时，直接采用宿主元素由 CSS 计算出的 font-family（含继承）。
      const computedStyle = getComputedStyle(this);
      const computedFamily = computedStyle.fontFamily.trim();
      const cssFontSize = Number.parseFloat(computedStyle.fontSize);
      const fontSize = Number.isFinite(cssFontSize) && cssFontSize >= 0 ? cssFontSize : 16;
      const maxHeight = this.contentMaxHeight(computedStyle);
      const fonts = resolveLayoutFonts({
        fontFamily: merged.fontFamily ?? (computedFamily || undefined),
      });
      const text = this.sourceText();
      const kana = this.getAttribute("kana");
      let input: string | AnalyzedChunk[];
      if (this.chunksValue && this.chunksValue.length > 0) {
        input = this.chunksValue;
      } else if (text && kana) {
        input = [
          makeRubyChunk(text, kana, {
            romaji: kanaToRomaji(kana),
            ...(merged.rubyMode && merged.rubyMode !== "auto" ? { rubyMode: merged.rubyMode } : {}),
          }),
        ];
      } else {
        input = text || kana || "";
      }

      // 宽度完全由宿主元素的 CSS 盒决定；忽略调用方在 JS 中遗留传入的 maxWidth。
      const observed = this.contentWidth();
      this.lastObservedWidth = observed;
      this.lastFontSize = fontSize;
      this.lastMaxHeight = maxHeight;
      this.widthReady = true;
      const maxWidth = observed > 0 ? observed : undefined;
      const measure: MeasureText = createBrowserMeasure();
      const options: RubyTextLayoutOptions = {
        fontFamily: fonts.sans,
        kanaFontFamily: fonts.sans,
        romajiFontFamily: fonts.sans,
        fontWeight: 500,
        color: "#2f2c2a",
        kanaFontWeight: 600,
        kanaColor: "#4a4541",
        romajiFontWeight: 500,
        romajiColor: "#7d746c",
        showRuby: true,
        showRomaji: true,
        rubyMode: "auto",
        toneMode: "none",
        toneColor: "red",
        lineGap: 12,
        tokenGap: 0,
        ...merged,
        // Web 的字号和尺寸只读 CSS，旧版 JS 选项也不得覆盖。
        fontSize,
        maxWidth,
        maxHeight,
        x: 0,
        y: 0,
        align: merged.align ?? (merged.writingMode === "vertical-rl" ? "right" : "left"),
        wrap: merged.wrap !== false,
      };
      const layout = layoutRubyTextInBox(input, measure, options);
      if (token !== this.renderToken) return;
      const scene: Scene = {
        width: Math.max(1, layout.width),
        height: Math.max(1, layout.height),
        primitives: layout.primitives,
        hitboxes: layout.hitboxes,
        meta: { title: text || kana || "Nihongo ruby text" },
      };
      this.currentScene = scene;
      this.currentHitboxes = scene.hitboxes;
      const vertical = options.writingMode === "vertical-rl";
      this.stage!.dataset.writingMode = vertical ? "vertical-rl" : "horizontal-tb";
      this.stage!.innerHTML = sceneToSvgString(scene, {
        interactive: true,
        responsive: false,
        className: "ng-svg",
      });
      if (vertical) {
        // 竖排从右向左阅读：默认滚到最右侧，显示第一列。
        this.stage!.scrollLeft = this.stage!.scrollWidth;
      }
      this.dispatchEvent(
        new CustomEvent("nihongo-rendered", {
          detail: { scene, layout },
          bubbles: true,
          composed: true,
        }),
      );
    } catch (error) {
      if (token !== this.renderToken) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      this.currentScene = null;
      this.currentHitboxes = [];
      if (this.stage) this.stage.innerHTML = errorMarkup(failure.message);
      this.dispatchEvent(
        new CustomEvent("nihongo-error", { detail: { error: failure }, bubbles: true, composed: true }),
      );
    }
  }
}

/**
 * 注册 `<jyo-nihongo>` 自定义元素（幂等）。
 *
 * @param registry 自定义元素注册表，默认为全局 `customElements`。
 */
export function defineNihongoElements(registry: CustomElementRegistry = customElements): void {
  if (!registry) return;
  if (!registry.get("jyo-nihongo")) registry.define("jyo-nihongo", NihongoTextElement);
}

if (typeof customElements !== "undefined") {
  defineNihongoElements();
}
