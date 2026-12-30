import test from "node:test";
import assert from "node:assert/strict";

// 最小 DOM 驱动：直接测试发布的组件，CSS 计算值由测试显式提供。
const resizeObservers = [];
const mutationObservers = [];
class ElementStub {
  attrs = new Map();
  textContent = "";
  clientWidth = 800;
  isConnected = true;
  parentElement = null;
  events = [];
  computedStyle = {
    fontSize: "32px", fontFamily: "sans-serif", maxHeight: "none", boxSizing: "content-box",
    paddingLeft: "0px", paddingRight: "0px", paddingTop: "0px", paddingBottom: "0px",
    borderTopWidth: "0px", borderBottomWidth: "0px",
  };
  getAttribute(name) { return this.attrs.get(name) ?? null; }
  hasAttribute(name) { return this.attrs.has(name); }
  getRootNode() { return {}; }
  dispatchEvent(event) { this.events.push(event); return true; }
  attachShadow() {
    const stage = { dataset: {}, innerHTML: "", scrollWidth: 0, scrollLeft: 0 };
    const probe = {};
    return this.shadowRoot = {
      innerHTML: "", addEventListener() {},
      querySelector(selector) { return selector === ".stage" ? stage : probe; },
    };
  }
}
globalThis.HTMLElement = ElementStub;
globalThis.getComputedStyle = (element) => element.computedStyle;
globalThis.CustomEvent = class {
  constructor(type, options) { this.type = type; Object.assign(this, options); }
};
globalThis.ResizeObserver = class {
  targets = [];
  constructor(callback) { this.callback = callback; resizeObservers.push(this); }
  observe(target) { this.targets.push(target); }
  disconnect() { this.targets = []; }
};
globalThis.MutationObserver = class {
  targets = [];
  constructor(callback) { this.callback = callback; mutationObservers.push(this); }
  observe(target) { this.targets.push(target); }
  disconnect() { this.targets = []; }
};
globalThis.window = { addEventListener() {}, removeEventListener() {} };
globalThis.OffscreenCanvas = class {
  getContext() {
    return { font: "", measureText(text) {
      const size = Number.parseFloat(this.font.match(/([\d.]+)px/)[1]);
      return { width: Array.from(text).length * size };
    } };
  }
};

const { NihongoTextElement } = await import("../dist/elements.js");
const { makeRubyChunk } = await import("../dist/index.js");
function createElement() {
  const element = new NihongoTextElement();
  element.isConnected = false;
  element.chunks = [makeRubyChunk("漢", "かん", { romaji: "kan", rubyMode: "center" })];
  element.isConnected = true;
  return element;
}
function sizes(element) {
  assert.ok(element.scene, element.events.find((event) => event.type === "nihongo-error")?.detail.error?.stack);
  const text = element.scene.primitives.filter((primitive) => primitive.type === "text");
  return ["漢", "か", "kan"].map((value) => text.find((primitive) => primitive.text === value)?.size);
}
async function flushRender() {
  // scheduleRender 的微任务及字体就绪 Promise 都在下一个事件循环前完成。
  await new Promise((resolve) => setImmediate(resolve));
}

test("Web 移除四个自定义属性，CSS 正文字号决定自动注音字号", async () => {
  for (const name of ["font-size", "kana-font-size", "romaji-font-size", "max-height"]) {
    assert.ok(!NihongoTextElement.observedAttributes.includes(name));
  }
  const element = createElement();
  for (const name of ["font-size", "kana-font-size", "romaji-font-size", "max-height"]) {
    element.attrs.set(name, "999");
  }
  element.isConnected = false;
  element.options = { fontSize: 100, kanaFontSize: 100, romajiFontSize: 100, maxHeight: 1 };
  element.isConnected = true;
  element.computedStyle.fontSize = "40px";
  await element.render();
  assert.deepEqual(sizes(element), [40, 19.2, 16]);
  element.computedStyle.fontSize = "20px";
  await element.render();
  assert.deepEqual(sizes(element), [20, 9.6, 8]);
});

test("继承字号改变时，即使容器宽度不变也会触发重排，断开时清理监听", async () => {
  const element = createElement();
  element.parentElement = new ElementStub();
  element.connectedCallback();
  await flushRender();
  assert.deepEqual(sizes(element), [32, 15.4, 12.8]);
  const resize = resizeObservers.at(-1);
  const styleObserver = mutationObservers.at(-1);
  assert.equal(resize.targets.length, 2, "同时监听宿主和 em 探针");
  assert.ok(styleObserver.targets.includes(element.parentElement));
  element.computedStyle.fontSize = "50px";
  resize.callback([]);
  await flushRender();
  assert.deepEqual(sizes(element), [50, 24, 20]);
  const count = element.events.length;
  resize.callback([]);
  await flushRender();
  assert.equal(element.events.length, count, "自身排版高度变化不引起循环");
  element.computedStyle.fontSize = "30px";
  styleObserver.callback([]);
  await flushRender();
  assert.deepEqual(sizes(element), [30, 14.4, 12]);
  element.disconnectedCallback();
  assert.deepEqual(resize.targets, []);
  assert.deepEqual(styleObserver.targets, []);
});

test("竖排列高由 CSS max-height 的内容盒决定，而不是旧选项", async () => {
  const element = createElement();
  element.isConnected = false;
  element.chunks = Array.from({ length: 8 }, () => makeRubyChunk("漢", "かん", { romaji: "kan" }));
  element.options = { writingMode: "vertical-rl", showRomaji: false, maxHeight: 1 };
  element.isConnected = true;
  await element.render();
  const fullHeight = element.scene.height;
  element.computedStyle.maxHeight = "160px";
  element.computedStyle.boxSizing = "border-box";
  element.computedStyle.paddingTop = "10px";
  element.computedStyle.paddingBottom = "10px";
  element.computedStyle.borderTopWidth = "2px";
  element.computedStyle.borderBottomWidth = "2px";
  await element.render();
  assert.equal(element.scene.height, 136);
  assert.ok(fullHeight > element.scene.height);
  const columns = new Set(element.scene.primitives.filter((p) => p.type === "text" && p.text === "漢").map((p) => p.x));
  assert.ok(columns.size > 1, "超出 CSS 限高后从右往左换列");
});
