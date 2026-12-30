import test from "node:test";
import assert from "node:assert/strict";
import "../dist/node.js";
import {
  JSONSchema,
  analyze,
  compressGZip,
  decompressGZip,
  layoutArticle,
  layoutRubyText,
  lookupSentence,
  lookupWord,
  overload,
} from "../dist/index.js";
import {
  createNodeMeasure,
  renderToPng,
} from "../dist/node.js";
import { testArticle } from "./fixtures/article.mjs";

/**
 * 构造测试用的最小自定义词典，不依赖任何内置数据。
 * @returns 包含「今日」词条与一个整句映射的词典对象。
 */
function createCustomDictionary() {
  const text = "今日はいい天気ですね。";
  return {
    version: 1,
    title: "测试自定义词典",
    source: "ja",
    target: "zh",
    words: [{ surface: "今日", kana: "きょう", romaji: "kyō", accent: 1, ruby: "distributed" }],
    sentences: [{ surface: text, kana: "きょうはいいてんきですね。", romaji: "kyō wa ii tenki desu ne." }],
  };
}

test("基于 @jyostudio/io 的 GZip 压缩与解压可无损往返", () => {
  const encoder = new TextEncoder();
  for (const text of ["", "短文本", "日本語の圧縮テスト。".repeat(1500)]) {
    const original = encoder.encode(text);
    const compressed = compressGZip(original);
    assert.equal(compressed[0], 0x1f);
    assert.equal(compressed[1], 0x8b);
    const restored = decompressGZip(compressed);
    assert.equal(Buffer.compare(Buffer.from(original), Buffer.from(restored)), 0);
  }
  // “不压缩”级别用于在浏览器中快速重新封装已解压的字典字节。
  const data = encoder.encode("浏览器字典重新封装测试".repeat(80));
  const stored = compressGZip(data, { level: "none" });
  assert.equal(stored[0], 0x1f);
  assert.equal(stored[1], 0x8b);
  assert.equal(Buffer.compare(Buffer.from(data), Buffer.from(decompressGZip(stored))), 0);
  // 文本重载与 utf8 解压重载。
  const text = "日本語の圧縮テキスト。".repeat(3);
  const compressedText = compressGZip(text, { level: "fastest" });
  assert.equal(decompressGZip(compressedText, "utf8"), text);
  assert.throws(() => decompressGZip(compressedText, "utf-16"), /不支持的解压文本编码/);
});

test("analyze 支持文本、选项与词典的运行时重载", () => {
  const text = "今日はいい天気ですね。";
  const defaultResult = analyze(text);
  const optionsResult = analyze(text, { showRomaji: true });
  const dictionary = createCustomDictionary();
  const dictionaryResult = analyze(text, dictionary);
  for (const result of [defaultResult, optionsResult, dictionaryResult]) {
    assert.equal(result.kana, "きょうはいいてんきですね。");
  }
  assert.equal(defaultResult.romaji, optionsResult.romaji);
  assert.ok(dictionaryResult.chunks[0].pitch, "自定义词典的声调生效");
  assert.equal(analyze(text, undefined).kana, defaultResult.kana);
  assert.ok(analyze(text, { useTokenizer: false }).chunks.length > 0);
  assert.throws(() => analyze(text, "不是选项或词典"), /调用错误/);
  assert.throws(() => analyze(text, 123), /调用错误/);
});

test("layoutRubyText 支持字符串与显式分段数组的运行时重载", () => {
  const measure = createNodeMeasure();
  const fromText = layoutRubyText("今日", measure, { toneMode: "line", dictionary: createCustomDictionary() });
  assert.equal(fromText.boxes.length, 1);
  assert.ok(fromText.boxes[0].segments[0].accent);
  const fromChunks = layoutRubyText(
    [
      {
        base: "今日",
        kana: "きょう",
        romaji: "kyō",
        joinRomaji: "space",
        dictionary: true,
        source: "word",
      },
    ],
    measure,
  );
  assert.equal(fromChunks.boxes.length, 1);
  assert.equal(fromChunks.boxes[0].base, "今日");
  assert.throws(() => layoutRubyText(123, measure), /调用错误/);
  assert.throws(() => layoutRubyText("今日", "不是度量函数"), /调用错误/);
});

test("再导出的 overload 与 JSONSchema 可用于自定义重载", () => {
  const describe = overload()
    .add([String], (value) => `文本：${value}`)
    .add([Number], (value) => `数字：${value}`)
    .compile();
  assert.equal(describe("日语"), "文本：日语");
  assert.equal(describe(2026), "数字：2026");
  assert.throws(() => describe(true), /调用错误/);

  const userSchema = new JSONSchema({
    type: "object",
    required: ["name"],
    properties: { name: { type: "string" } },
    additionalProperties: true,
  });
  const readName = overload()
    .add([userSchema], (value) => value.name)
    .compile();
  assert.equal(readName({ name: "森田" }), "森田");
  assert.throws(() => readName({}), /调用错误/);
});

test("查询、文章与 Node 渲染的重载形态均可正确分派", async () => {
  const measure = createNodeMeasure();
  const dictionary = createCustomDictionary();
  const text = "今日はいい天気ですね。";
  assert.equal(lookupWord("今日"), undefined);
  assert.equal(lookupSentence(text), undefined);
  assert.equal(lookupWord("今日", dictionary)?.kana, "きょう");
  assert.equal(lookupSentence(text, dictionary)?.kana, "きょうはいいてんきですね。");

  const articleScene = layoutArticle(testArticle, measure);
  assert.ok(articleScene.primitives.length > 20);

  const layout = layoutRubyText("今日は", measure, { showRomaji: false });
  assert.ok(layout.width > 0, "排版结果自动包含完整内容宽度");
  const png = await renderToPng({
    width: layout.width,
    height: layout.height,
    primitives: layout.primitives,
    hitboxes: layout.hitboxes,
    meta: { title: "今日は" },
  });
  assert.equal(png[0], 0x89);
  assert.equal(png[1], 0x50);
});
