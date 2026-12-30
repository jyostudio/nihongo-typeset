import test from "node:test";
import assert from "node:assert/strict";
import "../dist/node.js";
import { analyze, layoutArticle } from "../dist/index.js";
import { createNodeMeasure } from "../dist/node.js";
import { testArticle } from "./fixtures/article.mjs";

test("long-form article layout annotates complete prose with ruby and romaji", () => {
  const measure = createNodeMeasure();
  const scene = layoutArticle(testArticle, measure, {
    width: 1080,
    toneMode: "line",
    toneColor: "red",
    showRuby: true,
    showRomaji: true,
  });
  assert.equal(scene.width, 1080);
  assert.ok(scene.height > 500, `文章高度 ${scene.height}`);
  const plain = scene.primitives
    .filter((primitive) => primitive.type === "text")
    .map((primitive) => primitive.text)
    .join("");
  for (const marker of ["ESSAY", "日本語", "文章", "朝", "公園", "午後", "図書館", "発見", "明日", "01", "02", "NIHONGO TYPESET"]) {
    assert.ok(plain.includes(marker), `文章输出缺少 ${marker}`);
  }
  const paragraphs = [
    testArticle.lead,
    ...testArticle.sections.flatMap((section) => section.paragraphs),
    testArticle.closing,
  ].filter(Boolean);
  for (const paragraph of paragraphs) {
    assert.deepEqual(analyze(paragraph).unknownKanji, [], "文章各段落分析后没有未知汉字");
  }
  const plainScene = layoutArticle(testArticle, measure, {
    width: 1080,
    toneMode: "none",
    showRuby: false,
    showRomaji: false,
  });
  assert.ok(plainScene.height < scene.height, "声调/注音/罗马音图层会贡献可见高度");
  assert.equal(
    plainScene.primitives.some((primitive) => primitive.type === "rect" && primitive.fill === "#f45456"),
    false,
  );
});

test("article title, heading and body annotations use automatic font ratios", () => {
  const scene = layoutArticle({
    title: "漢字",
    sections: [{ heading: "漢字", paragraphs: ["漢字"] }],
    footerNote: "font ratio fixture",
  }, (text, font) => Array.from(text).length * font.size, {
    toneMode: "none",
    showRuby: true,
    showRomaji: true,
  });
  const texts = scene.primitives.filter((primitive) => primitive.type === "text");
  assert.deepEqual(texts.filter((primitive) => primitive.text === "漢字").map((primitive) => primitive.size), [48, 31, 23.5]);
  assert.deepEqual(texts.filter((primitive) => primitive.text === "か").map((primitive) => primitive.size), [23, 14.9, 11.3]);
  assert.deepEqual(texts.filter((primitive) => primitive.text === "kanji").map((primitive) => primitive.size), [9.4]);
});

test("article layout rejects vertical writing mode with a clear error", () => {
  const measure = createNodeMeasure();
  assert.throws(
    () => layoutArticle(testArticle, measure, { writingMode: "vertical-rl" }),
    /仅支持横排/,
    "长篇文章应明确提示使用 layoutRubyText 的竖排模式",
  );
});
