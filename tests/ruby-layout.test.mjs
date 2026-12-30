import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  analyze,
  boxesOverlap,
  layoutKanaPitch,
  layoutRubyText,
  makeRubyChunk,
  parsePitch,
  TONE_COLORS,
  sceneToSvgString,
} from "../dist/index.js";
import { createNodeMeasure } from "../dist/node.js";

/** 每个码点固定 1em 的度量函数，用于精确的几何断言。 */
const mono = (text, font) => Array.from(text).length * font.size;
const eps = 1e-6;
/** 断言实际值与期望值之差小于 0.01，并在失败提示中附带自定义说明。 */
const close = (actual, expected, message) => {
  assert.ok(Math.abs(actual - expected) < 0.01, `${message ?? ""} 期望 ${expected}，实际 ${actual}`);
};

test("public types remove legacy options while keeping fontSize only on core options", () => {
  const filename = fileURLToPath(new URL("./.ruby-public-types.mts", import.meta.url));
  const source = [
    'import type { RubyTextOptions, WebRubyTextOptions, LayoutOptions } from "../dist/index.js";',
    "type Assert<T extends true> = T;",
    'type Legacy = "maxHeight" | "kanaFontSize" | "romajiFontSize";',
    "type CoreHasNoLegacy = Assert<Extract<Legacy, keyof RubyTextOptions> extends never ? true : false>;",
    "type ArticleHasNoLegacy = Assert<Extract<Legacy, keyof LayoutOptions> extends never ? true : false>;",
    'type WebHasNoLegacyOrSize = Assert<Extract<Legacy | "fontSize", keyof WebRubyTextOptions> extends never ? true : false>;',
    'type NodeKeepsSize = Assert<"fontSize" extends keyof RubyTextOptions ? true : false>;',
    'type WebKeepsOtherOptions = Assert<"fontFamily" | "showRuby" | "writingMode" extends keyof WebRubyTextOptions ? true : false>;',
  ].join("\n");
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  };
  const host = ts.createCompilerHost(options);
  const readFile = host.readFile;
  const fileExists = host.fileExists;
  host.readFile = (file) => path.normalize(file) === filename ? source : readFile(file);
  host.fileExists = (file) => path.normalize(file) === filename || fileExists(file);
  const diagnostics = ts.getPreEmitDiagnostics(ts.createProgram([filename], options, host));
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: () => fileURLToPath(new URL("../", import.meta.url)),
    getNewLine: () => "\n",
  }));
});

test("kana-first pitch geometry keeps CSS line boxes, 1em particle and 1px borders; simple marks only rise and fall", () => {
  const pitch = parsePitch({ tone: [0, 1, 1, 1, 0, 0, 0] }, 6);
  const line = layoutKanaPitch({
    kana: "ちゅうごくじん",
    pitch,
    toneMode: "line",
    toneColor: TONE_COLORS.red,
    fontSize: 28,
    family: "Mono",
    measure: mono,
    x: 15,
    y: 100,
  });
  assert.equal(line.lineHeight, 40, "40/28 行盒");
  assert.equal(line.cells.length, 7, "6 个音拍 + 末尾的全角助词单元格");
  assert.deepEqual(line.cells.map((cell) => cell.width), [56, 28, 28, 28, 28, 28, 28]);
  assert.equal(line.width, 224, "1em 助词单元格参与 line 模式布局");
  const rails = line.primitives.filter((p) => p.type === "rect");
  assert.equal(rails.every((p) => p.fill === "#f45456"), true);
  const vertical = rails.filter((p) => p.w === 1 && p.h === 42);
  assert.deepEqual(vertical.map((p) => p.x), [15 + 56 - 1, 15 + 140 - 1], "两个贯通全高的过渡竖线");
  assert.equal(rails.filter((p) => p.w > 1).length, 7, "每个单元格各有一条上/下边框");
  assert.equal(line.baseline, 100 + 40 * 0.7875, "CSS 行盒基线");

  const simple = layoutKanaPitch({
    kana: "ちゅうごくじん",
    pitch,
    toneMode: "simple",
    toneColor: TONE_COLORS.black,
    fontSize: 28,
    family: "Mono",
    measure: mono,
    x: 15,
    y: 100,
  });
  assert.equal(simple.width, 196, "simple 模式下末尾空格宽度为 width:0");
  assert.equal(simple.cells.at(-1).width, 0);
  const simpleRects = simple.primitives.filter((p) => p.type === "rect");
  assert.ok(simpleRects.some((p) => p.h === 12 && p.x === 155), "降调点带有 30% 高度的竖杠");
  assert.ok(simpleRects.some((p) => p.h === 12 && p.x === 71), "升调音拍左端带有 30% 高度的竖杠");
  assert.equal(simpleRects.some((p) => p.h === 41), false, "simple 模式不得绘制表示升调的 changeTone 边框");
  assert.deepEqual(
    simpleRects.filter((p) => p.w === 28 && p.h === 1).map((p) => p.x),
    [71, 127],
    "升调横线在起升音拍（う），降调横线在最后一个高音音拍（く）",
  );

  const numeric = layoutKanaPitch({
    kana: "ちゅうごくじん",
    pitch,
    toneMode: "number",
    toneColor: TONE_COLORS.blue,
    fontSize: 28,
    family: "Mono",
    measure: mono,
    x: 15,
    y: 100,
  });
  assert.equal(numeric.toneNumber, 4);
  assert.equal(numeric.cells.length, 6, "number 模式下没有助词单元格");
  assert.equal(numeric.number.text, "④");
  close(numeric.number.x, 15 + 196 + 10, "假名之后留出 10/28em 的边距");
  assert.equal(numeric.primitives.some((p) => p.type === "rect"), false, "number 模式下没有边框");
});

test("center mode centres kana over the whole base and keeps box width = max(base, kana)", () => {
  const layout = layoutRubyText(
    [makeRubyChunk("漢字", "かんじ", { rubyMode: "center", romaji: "kanji" })],
    mono,
    { fontFamily: "Mono", fontSize: 40, showRomaji: false, toneMode: "none" },
  );
  assert.equal(layout.boxes.length, 1);
  const box = layout.boxes[0];
  const seg = box.segments[0];
  close(box.x, 0, "box.x");
  close(box.width, 80, "盒宽度");
  close(seg.baseX, 0, "base.x");
  close(seg.baseWidth, 80, "底字宽度");
  const kanaSize = layout.metrics.kanaSize;
  close(kanaSize, 19.2, "假名字号自动取正文的 0.48 倍");
  close(seg.rubyX, (80 - 3 * kanaSize) / 2, "注音区域 x");
  close(seg.rubyWidth, 3 * kanaSize, "注音区域宽度");
  // 注音的中点与两个汉字的中点对齐。
  close(seg.rubyX + seg.rubyWidth / 2, seg.baseX + seg.baseWidth / 2, "中心对齐");
  assert.equal(seg.moras.length, 3);
  seg.moras.forEach((mora, index) => close(mora.x, seg.rubyX + index * kanaSize));
});

test("distributed mode spreads mora cells evenly across the base width", () => {
  const layout = layoutRubyText(
    [makeRubyChunk("今日", "きょう", { rubyMode: "distributed", romaji: "kyō" })],
    mono,
    { fontFamily: "Mono", fontSize: 40, showRomaji: false, toneMode: "none" },
  );
  const seg = layout.boxes[0].segments[0];
  close(layout.boxes[0].width, 80);
  assert.equal(seg.moras.length, 2, "きょ 是一个音拍，う 是另一个");
  assert.deepEqual(seg.moras.map((mora) => mora.text), ["きょ", "う"]);
  assert.deepEqual(seg.moras.map((mora) => mora.cellStart), [0, 40]);
  assert.deepEqual(seg.moras.map((mora) => mora.cellEnd), [40, 80]);
  const kanaSize = layout.metrics.kanaSize;
  seg.moras.forEach((mora, index) => {
    close(mora.width, kanaSize * (index === 0 ? 2 : 1), "等宽字体中 きょ 占两个码点");
    close(mora.x, (index === 0 ? 20 : 60) - mora.width / 2);
  });
  assert.deepEqual(seg.moras.map((mora) => mora.x + mora.width / 2), [20, 60]);
});

test("overlong distributed ruby widens its own box and pushes both neighbours without overlap", () => {
  const chunks = [
    makeRubyChunk("前", "まえ", { romaji: "mae" }),
    makeRubyChunk("蝸牛", "かたつむり", { rubyMode: "distributed", romaji: "katatsumuri" }),
    makeRubyChunk("後", "あと", { romaji: "ato" }),
  ];
  const layout = layoutRubyText(chunks, mono, {
    fontFamily: "Mono",
    fontSize: 40,
    showRomaji: false,
    toneMode: "none",
    tokenGap: 10,
  });
  assert.equal(layout.boxes.length, 3);
  const [before, snail, after] = layout.boxes;
  close(before.width, 40);
  const rubyWidth = 5 * layout.metrics.kanaSize;
  close(snail.width, rubyWidth, "五个假名按自动字号决定宽度");
  close(after.width, 40);
  close(before.x, 0);
  close(snail.x, 50, "40px 盒宽 + 10px 间距");
  close(after.x, 50 + rubyWidth + 10, "前词、注音盒和间距依次累加");
  assert.equal(boxesOverlap(before, snail), false);
  assert.equal(boxesOverlap(snail, after), false);
  assert.equal(boxesOverlap(before, after), false);
  const snailSeg = snail.segments[0];
  close(snailSeg.baseWidth, 80);
  close(snailSeg.baseX - snail.x, (rubyWidth - 80) / 2, "底字在加宽后的盒中居中");
  close(snailSeg.baseX + snailSeg.baseWidth / 2, snail.x + snail.width / 2);
  close(snailSeg.rubyWidth, rubyWidth);
});

test("overlong center ruby also expands symmetrically and moves neighbours outward", () => {
  const chunks = [
    makeRubyChunk("前", "まえ", { romaji: "mae" }),
    makeRubyChunk("蝸牛", "かたつむり", { rubyMode: "center", romaji: "katatsumuri" }),
    makeRubyChunk("後", "あと", { romaji: "ato" }),
  ];
  const layout = layoutRubyText(chunks, mono, {
    fontFamily: "Mono",
    fontSize: 40,
    showRomaji: false,
    toneMode: "none",
    tokenGap: 10,
  });
  const [before, middle, after] = layout.boxes;
  const rubyWidth = 5 * layout.metrics.kanaSize;
  close(before.width, 40, "短读音不扩展正文宽度");
  close(middle.width, rubyWidth, "自动假名字号下的 かたつむり 超出两个 40px 汉字");
  close(middle.segments[0].baseWidth, 80);
  close(middle.segments[0].baseX - middle.x, (rubyWidth - 80) / 2);
  close(middle.segments[0].baseX + 40, middle.x + middle.width / 2);
  close(middle.x, 50, "40 + 10 间距");
  close(after.x, 50 + rubyWidth + 10, "前词、注音盒和间距依次累加");
  assert.equal(boxesOverlap(before, middle), false);
  assert.equal(boxesOverlap(middle, after), false);
});

test("system Japanese font metrics keep the overlong example non-overlapping", () => {
  const measure = createNodeMeasure();
  const layout = layoutRubyText(
    [
      makeRubyChunk("前", "まえ", { romaji: "mae" }),
      makeRubyChunk("蝸牛", "かたつむり", { rubyMode: "distributed", romaji: "katatsumuri" }),
      makeRubyChunk("後", "あと", { romaji: "ato" }),
    ],
    measure,
    {
      fontSize: 36,
      showRomaji: true,
      toneMode: "none",
      tokenGap: 12,
      debugBoxes: true,
    },
  );
  assert.equal(layout.boxes.length, 3);
  const [before, middle, after] = layout.boxes;
  assert.ok(middle.width >= middle.segments[0].baseWidth, "盒宽覆盖其底字");
  assert.ok(middle.width > middle.segments[0].baseWidth, "在此比例下五个假名比两个汉字更宽");
  assert.ok(before.x + before.width < middle.x);
  assert.ok(middle.x + middle.width < after.x);
  assert.equal(layout.primitives.filter((p) => p.type === "rect" && p.dash).length, 3, "已绘制调试框");
});

test("line pitch follows reference CSS borders and adds the 1em particle cell only for isolated words", () => {
  const isolated = layoutRubyText(
    [makeRubyChunk("きょう", undefined, { romaji: "kyō", accent: 1 })],
    mono,
    { fontFamily: "Mono", fontSize: 40, showRomaji: false, toneMode: "line" },
  );
  const noTone = layoutRubyText(
    [makeRubyChunk("きょう", undefined, { romaji: "kyō", accent: 1 })],
    mono,
    { fontFamily: "Mono", fontSize: 40, showRomaji: false, toneMode: "none" },
  );
  const box = isolated.boxes[0];
  const seg = box.segments[0];
  assert.equal(seg.accent.polyline, undefined, "line 模式不再使用折线");
  assert.ok(seg.accent.rails?.length, "line 模式输出 CSS 风格的实心边框矩形");
  assert.equal(seg.accent.rails.some(([, , width]) => Math.abs(width - 1) < eps), true);
  assert.equal(isolated.primitives.some((p) => p.type === "polyline"), false);
  const strokes = isolated.primitives.filter((p) => p.type === "rect" && p.fill === "#f45456");
  assert.ok(strokes.length >= 3, "顶部音轨、底部音轨和过渡边框均为实心矩形");
  assert.ok(strokes.every((stroke) => stroke.y >= -eps), "首行顶部音轨不得超出场景上边界而被裁切");
  assert.ok(box.width > noTone.boxes[0].width + 10, "占位助词单元格会加宽孤立词");
  const horizontalRails = seg.accent.rails.filter(([, , width, height]) => width > 1 && height === 1);
  const ys = new Set(horizontalRails.map(([, y]) => Math.round(y)));
  assert.equal(ys.size, 2, "头高型声调同时包含高音轨和低音轨");
  assert.ok(Math.min(...ys) < Math.max(...ys));
  const lastBottom = horizontalRails.at(-1);
  assert.ok(
    lastBottom &&
      lastBottom[0] >= seg.baseX + seg.baseWidth - eps &&
      lastBottom[0] + lastBottom[2] > seg.baseX + seg.baseWidth + 10,
    "音轨延伸贯穿助词单元格",
  );
  close(seg.accent.rails[0][0], seg.baseX, "音轨从读音起点开始");
});

test("sentence pitch rails cover particle continuation without a ghost spacer", () => {
  const layout = layoutRubyText(
    [
      makeRubyChunk("今日", "きょう", { romaji: "kyō", accent: 1, pos: "名词" }),
      makeRubyChunk("は", "は", { romaji: "wa", joinRomaji: "space", pos: "助词" }),
    ],
    mono,
    {
      fontFamily: "Mono",
      fontSize: 40,
      showRomaji: false,
      toneMode: "line",
    },
  );
  assert.equal(layout.boxes.length, 2);
  const [today, wa] = layout.boxes;
  const seg = today.segments[0];
  const horizontal = seg.accent.rails.filter(([, , width, height]) => width > 1 && height === 1);
  const right = Math.max(...horizontal.map(([x, , width]) => x + width));
  close(right, seg.baseX + seg.baseWidth, "音轨覆盖整个 今日 盒，因此与后接助词的边界相接");
  close(today.width, 80);
  assert.ok(wa.segments[0].accent, "は 承接后续声调");
  assert.equal(wa.segments[0].accent.rails.length, 1, "低音助词获得底部音轨");
  close(wa.width, 40, "助词盒没有占位间距");
});

test("simple mode draws rise/fall corners (┌/┐); numeric mode prints one accent glyph", () => {
  /** 以指定声调核构造单个“きょう”注音块，供不同声调模式共享测试。 */
  const chunk = (accent) => [makeRubyChunk("きょう", undefined, { romaji: "kyō", accent })];
  const common = { fontFamily: "Mono", fontSize: 40, showRomaji: false };
  const simple = layoutRubyText(chunk(1), mono, { ...common, toneMode: "simple" });
  const simpleSeg = simple.boxes[0].segments[0];
  assert.equal(simpleSeg.accent.simpleLines.length, 1);
  close(simpleSeg.accent.simpleLines[0][0], 0);
  close(simpleSeg.accent.simpleLines[0][1], 60);
  assert.equal(simpleSeg.accent.simpleRises.length, 1);
  close(simpleSeg.accent.simpleRises[0][0], 0, "升调竖杠位于起升音拍左端");
  assert.equal(simpleSeg.accent.simpleDrops.length, 1);
  close(simpleSeg.accent.simpleDrops[0][0], 60, "降调刻度恰好位于高→低音分界处");
  assert.ok(simple.primitives.some((p) => p.type === "line"));

  const heibanSimple = layoutRubyText(chunk(0), mono, { ...common, toneMode: "simple" });
  const heibanSeg = heibanSimple.boxes[0].segments[0];
  assert.equal(heibanSeg.accent.simpleLines.length, 1);
  close(heibanSeg.accent.simpleLines[0][0], 60, "平板型只在起升的第二个音拍上画短横线");
  assert.equal(heibanSeg.accent.simpleRises.length, 1);
  close(heibanSeg.accent.simpleRises[0][0], 60, "平板型升调竖杠位于起升音拍左端");
  assert.equal(heibanSeg.accent.simpleDrops.length, 0, "平板型没有下降");
  assert.equal(
    heibanSimple.primitives.filter((p) => p.type === "line").length,
    2,
    "升调词只绘制起升短横线和左端竖杠（┌）",
  );

  const numeric = layoutRubyText(chunk(1), mono, { ...common, toneMode: "number" });
  assert.equal(numeric.boxes[0].segments[0].accent.number.text, "①");
  assert.equal(numeric.primitives.filter((p) => p.type === "text" && p.text === "①").length, 1);
  const numericHeiban = layoutRubyText(chunk(0), mono, { ...common, toneMode: "number" });
  assert.equal(numericHeiban.boxes[0].segments[0].accent.number.text, "⓪");
});

test("simple mode marks each rise and fall once across horizontal and vertical sentences", () => {
  const sentence = "朝の「静かな光」の中で";
  const segmentOf = (layout, base) => {
    const box = layout.boxes.find((item) => item.base === base);
    assert.ok(box, `缺少分块 ${base}`);
    return box.segments[0];
  };
  const horizontal = layoutRubyText(sentence, mono, {
    fontFamily: "Mono",
    fontSize: 30,
    showRomaji: false,
    toneMode: "simple",
  });
  const hikari = segmentOf(horizontal, "光");
  const hikariAccent = hikari.accent;
  assert.ok(hikariAccent, "光 具有音调数据");
  assert.equal(hikariAccent.simpleLines.length, 1, "光 的持续高音只标起升一次");
  close(hikariAccent.simpleLines[0][0], hikari.moras[1].cellStart, "升调短横线从 か（第 2 音拍）开始");
  close(hikariAccent.simpleLines[0][1], hikari.moras[1].cellEnd, "升调短横线只覆盖 か，不连到 り");
  assert.equal(hikariAccent.simpleRises.length, 1, "光 的起升音拍左端有一个竖杠（┌）");
  close(hikariAccent.simpleRises[0][0], hikari.moras[1].cellStart);
  assert.equal(hikariAccent.simpleDrops.length, 0, "平板型 光 没有降调刻度");

  const naka = segmentOf(horizontal, "中");
  const nakaAccent = naka.accent;
  assert.ok(nakaAccent, "中 具有音调数据");
  assert.equal(nakaAccent.simpleLines.length, 1, "中 的降调在最后高音音拍 な 上留一段横线");
  close(nakaAccent.simpleLines[0][0], naka.moras[0].cellStart, "降调横线从 な 开始");
  close(nakaAccent.simpleLines[0][1], naka.moras[1].cellStart, "降调横线延伸到 か 的起点");
  assert.equal(nakaAccent.simpleRises.length, 0, "中 的高音承接自 光，不重复标升调");
  assert.equal(nakaAccent.simpleDrops.length, 1, "中 在声调核处标一次降调");
  close(nakaAccent.simpleDrops[0][0], naka.moras[1].cellStart, "降调刻度落在 な 与 か 之间");
  for (const box of horizontal.boxes) {
    for (const part of box.segments) {
      for (const [x0, x1] of part.accent?.simpleLines ?? []) {
        assert.ok(
          part.moras.some(
            (mora) => Math.abs(mora.cellStart - x0) < 0.01 && Math.abs(mora.cellEnd - x1) < 0.01,
          ),
          `${part.base} 的简标横线只覆盖起升音拍或降调前最后高音音拍`,
        );
      }
    }
  }

  const gaHorizontal = segmentOf(
    layoutRubyText("蚊が", mono, { fontFamily: "Mono", fontSize: 30, showRomaji: false, toneMode: "simple" }),
    "が",
  );
  assert.equal(gaHorizontal.accent?.simpleLines.length, 1, "蚊が：升调标在起升的助词 が 上");

  const vertical = layoutRubyText(sentence, mono, {
    fontFamily: "Mono",
    fontSize: 30,
    showRomaji: false,
    toneMode: "simple",
    writingMode: "vertical-rl",
  });
  const vHikari = segmentOf(vertical, "光");
  const vSideline = vHikari.accent?.verticalSideline;
  assert.ok(vSideline, "光 具有竖排音调数据");
  assert.equal(vSideline.segments.length, 1, "竖排 光 只在起升的 か 旁画短傍线");
  close(vSideline.segments[0][0], vHikari.moras[1].y, "竖排升调傍线从 か 的顶部开始");
  close(vSideline.segments[0][1], vHikari.moras[1].cellBottom, "竖排升调傍线只覆盖 か 一个音拍");
  assert.equal(vSideline.rises?.length, 1, "竖排 光 在起升音拍顶端有一个横杠");
  close(vSideline.rises[0], vHikari.moras[1].y);
  assert.equal(vSideline.drops.length, 0, "竖排平板型 光 没有降调短横线");

  const vNaka = segmentOf(vertical, "中");
  assert.ok(vNaka.accent?.verticalSideline, "中 具有竖排音调数据");
  assert.equal(vNaka.accent.verticalSideline.segments.length, 1, "竖排 中 的降调傍线覆盖最后高音音拍 な");
  close(vNaka.accent.verticalSideline.segments[0][0], vNaka.moras[0].cellTop);
  close(vNaka.accent.verticalSideline.segments[0][1], vNaka.moras[1].cellTop);
  assert.equal(vNaka.accent.verticalSideline.rises?.length, 0, "竖排 中 承接高音，不重复标升调");
  assert.equal(vNaka.accent.verticalSideline.drops.length, 1, "竖排 中 只标一次降调");
  close(vNaka.accent.verticalSideline.drops[0], vNaka.moras[1].cellTop, "竖排降调短横线落在 な 与 か 之间");
  for (const box of vertical.boxes) {
    for (const part of box.segments) {
      const sideline = part.accent?.verticalSideline;
      if (!sideline) continue;
      for (const [y1, y2] of sideline.segments) {
        assert.ok(
          part.moras.some(
            (mora) => Math.abs(mora.cellTop - y1) < 0.01 && Math.abs(mora.cellBottom - y2) < 0.01,
          ),
          `${part.base} 的竖排简标傍线只覆盖起升音拍或降调前最后高音音拍`,
        );
      }
    }
  }

  const gaVertical = segmentOf(
    layoutRubyText("蚊が", mono, {
      fontFamily: "Mono",
      fontSize: 30,
      showRomaji: false,
      toneMode: "simple",
      writingMode: "vertical-rl",
    }),
    "が",
  );
  assert.equal(
    gaVertical.accent?.verticalSideline.segments.length,
    1,
    "竖排 蚊が：升调标在起升的助词 が 旁",
  );
});

test("simple mode closes cross-word falls with a line before the vertical bar", () => {
  const text = "私は毎日日本語を勉強します。";
  const common = { fontFamily: "Mono", fontSize: 30, showRomaji: false, toneMode: "simple" };
  const segmentOf = (layout, base) => {
    const box = layout.boxes.find((item) => item.base === base);
    assert.ok(box, `缺少分块 ${base}`);
    return box.segments[0];
  };
  const horizontal = layoutRubyText(text, mono, common);
  const watashi = segmentOf(horizontal, "私");
  assert.equal(watashi.accent.simpleRises.length, 1, "私：起升音拍 た 左端有竖杠");
  close(watashi.accent.simpleRises[0][0], watashi.moras[1].cellStart);
  close(watashi.accent.simpleLines[0][0], watashi.moras[1].cellStart);
  close(watashi.accent.simpleLines[0][1], watashi.moras[1].cellEnd);

  const mainichi = segmentOf(horizontal, "毎日");
  assert.equal(mainichi.accent.simpleRises.length, 0, "毎日：ま 承接前词高音，不重复标升调");
  assert.equal(mainichi.accent.simpleLines.length, 1);
  close(mainichi.accent.simpleLines[0][0], mainichi.moras[0].cellStart);
  close(mainichi.accent.simpleLines[0][1], mainichi.moras[1].cellStart, "降调横线覆盖 ま 并到 い");
  assert.equal(mainichi.accent.simpleDrops.length, 1);
  close(mainichi.accent.simpleDrops[0][0], mainichi.moras[1].cellStart, "降调竖杠挂在 い 的起点");

  const wo = segmentOf(horizontal, "を");
  const benkyou = segmentOf(horizontal, "勉強");
  const woCell = wo.accent.simpleCells[0];
  assert.equal(wo.accent.simpleLines.length, 1, "跨词降调横线记在前一个高音音拍 を 上");
  close(wo.accent.simpleLines[0][0], woCell.x0);
  close(wo.accent.simpleLines[0][1], benkyou.moras[0].cellStart, "横线从 を 延伸到 べ 的起点");
  assert.equal(benkyou.accent.simpleDrops.length, 1, "降调竖杠画在 べ 的起点");
  close(benkyou.accent.simpleDrops[0][0], benkyou.moras[0].cellStart);
  assert.equal(benkyou.accent.simpleRises.length, 1, "勉強：ん 处升起");
  close(benkyou.accent.simpleRises[0][0], benkyou.moras[1].cellStart);
  close(benkyou.accent.simpleLines[0][0], benkyou.moras[1].cellStart);

  const shimasu = segmentOf(horizontal, "します");
  const shimasuCells = shimasu.accent.simpleCells;
  assert.equal(shimasuCells.length, 3);
  assert.equal(shimasu.accent.simpleRises.length, 1, "します：ま 处升调（┌）");
  close(shimasu.accent.simpleRises[0][0], shimasuCells[1].x0);
  assert.equal(shimasu.accent.simpleDrops.length, 2, "します：し 与 す 处各有一个降调竖杠");
  close(shimasu.accent.simpleDrops[0][0], shimasuCells[0].x0);
  close(shimasu.accent.simpleDrops[1][0], shimasuCells[2].x0);

  const vertical = layoutRubyText(text, mono, {
    ...common,
    writingMode: "vertical-rl",
  });
  const vWo = segmentOf(vertical, "を");
  const vBenkyou = segmentOf(vertical, "勉強");
  const vWoLine = vWo.accent.verticalSideline;
  const vBenkyouLine = vBenkyou.accent.verticalSideline;
  assert.ok(vWoLine && vBenkyouLine);
  assert.equal(vWoLine.segments.length, 1, "竖排跨词降调傍线覆盖最后高音音拍 を");
  close(vWoLine.segments[0][0], vWo.moras[0].cellTop);
  close(vWoLine.segments[0][1], vBenkyou.moras[0].cellTop, "傍线延伸到 べ 的顶部");
  assert.ok(
    vBenkyouLine.drops.some((y) => Math.abs(y - vBenkyou.moras[0].cellTop) < 0.01),
    "竖排降调横杠落在 べ 的顶部",
  );
  assert.equal(vBenkyouLine.rises?.length, 1, "竖排 勉強 在 ん 的顶部画升调横杠");
  close(vBenkyouLine.rises[0], vBenkyou.moras[1].cellTop);
});

test("numeric accent badge appears only once on the final segment of an aligned word", () => {
  const layout = layoutRubyText(
    [
      makeRubyChunk("お茶", "おちゃ", {
        rubyMode: "aligned",
        accent: 0,
        romaji: "ocha",
        segments: [
          { base: "お", kana: "お" },
          { base: "茶", kana: "ちゃ" },
        ],
      }),
    ],
    mono,
    { fontFamily: "Mono", fontSize: 40, showRomaji: false, toneMode: "number" },
  );
  const box = layout.boxes[0];
  assert.equal(box.segments.length, 2);
  assert.equal(box.segments[0].accent?.number, undefined, "お 之后没有数字标记");
  assert.equal(box.segments[1].accent?.number.text, "⓪");
  assert.equal(
    layout.primitives.filter((p) => p.type === "text" && p.text === "⓪").length,
    1,
  );
});

test("number mode labels each word with its own accent instead of the accent phrase", () => {
  const text = "今日はいい天気ですね。";
  const horizontal = layoutRubyText(text, mono, {
    fontFamily: "Mono",
    fontSize: 30,
    showRomaji: false,
    toneMode: "number",
  });
  const badges = horizontal.boxes.flatMap((box) =>
    box.segments.flatMap((segment) =>
      segment.accent?.number
        ? [
            {
              base: box.base,
              x: segment.accent.number.x,
              width: segment.accent.number.width,
              text: segment.accent.number.text,
            },
          ]
        : [],
    ),
  );
  assert.deepEqual(
    badges.map((badge) => badge.base + badge.text),
    ["今日①", "いい①", "天気①"],
    "数字只标在词上：今日①、いい①、天気①；は、です、ね、。 不带数字",
  );
  const today = horizontal.boxes.find((box) => box.base === "今日");
  const wa = horizontal.boxes.find((box) => box.base === "は");
  const todayBadge = badges[0];
  assert.ok(today && wa && todayBadge);
  assert.ok(
    todayBadge.x >= today.segments[0].baseX + today.segments[0].baseWidth,
    "今日的徽标紧跟在词后，而不是跟在助词后",
  );
  assert.ok(todayBadge.x + todayBadge.width <= today.x + today.width + 0.01, "徽标位于该词自己的分块内");
  assert.ok(todayBadge.x < wa.x, "徽标在后续助词之前");

  const vertical = layoutRubyText(text, mono, {
    writingMode: "vertical-rl",
    fontFamily: "Mono",
    fontSize: 30,
    showRomaji: false,
    toneMode: "number",
  });
  const verticalBadges = vertical.primitives.filter(
    (primitive) => primitive.type === "text" && /[⓪①-⑳]/.test(primitive.text),
  );
  assert.equal(verticalBadges.length, 3, "竖排同样每词一个数字：今日、いい、天気");
  const vToday = vertical.boxes.find((box) => box.base === "今日");
  const vWa = vertical.boxes.find((box) => box.base === "は");
  assert.ok(vToday && vWa);
  const firstBadge = verticalBadges[0];
  assert.ok(firstBadge.y > vToday.y + vToday.height - 30, "竖排数字位于今日词尾预留的徽标区");
  assert.ok(firstBadge.y < vWa.y, "竖排数字接在今日之后、は之前");
  assert.ok(
    firstBadge.x > vToday.x && firstBadge.x < vToday.x + vToday.width,
    "竖排数字与今日共用同一列中轴",
  );

  const sentence = layoutRubyText("朝の「静かな光」の中で", mono, {
    fontFamily: "Mono",
    fontSize: 30,
    showRomaji: false,
    toneMode: "number",
  });
  const words = sentence.boxes
    .filter((box) => box.segments.some((segment) => segment.accent?.number))
    .map((box) => {
      const number = box.segments.find((segment) => segment.accent?.number).accent.number;
      return box.base + number.text;
    });
  assert.deepEqual(
    words,
    ["朝①", "静か①", "光⓪", "中①"],
    "长句也只给实词加数字，不标在 の、な、で 等助词上",
  );
});

test("spaces advance drawing coordinates and public layout auto-sizes to full content", () => {
  const spaced = layoutRubyText("A　B", mono, {
    fontFamily: "Mono",
    fontSize: 20,
    showRuby: false,
    showRomaji: false,
  });
  assert.equal(spaced.boxes.length, 2);
  close(spaced.boxes[1].x - (spaced.boxes[0].x + spaced.boxes[0].width), 20, "表意空格宽度");
  close(spaced.boxes[0].baseX, 0);
  close(spaced.boxes[1].baseX, 40);

  // 公开排版 API 不再接受 maxWidth；即使旧调用方在 JS 中传入，也应完整排成单行并自动定宽。
  const full = layoutRubyText("今日は いい 天気です", mono, {
    fontFamily: "Mono",
    fontSize: 40,
    maxWidth: 200,
    showRomaji: false,
    toneMode: "none",
    wrap: true,
  });
  assert.equal(full.lines.length, 1, `应完整排成单行，实际 ${full.lines.length} 行`);
  assert.ok(full.width > 200, `场景宽度应自动扩展到完整内容，实际 ${full.width}`);
  for (let i = 1; i < full.boxes.length; i++) {
    assert.ok(full.boxes[i].x >= full.boxes[i - 1].x + full.boxes[i - 1].width - eps);
  }

  const explicit = layoutRubyText("今日は\nいい天気です", mono, {
    fontFamily: "Mono",
    fontSize: 40,
    showRomaji: false,
    toneMode: "none",
  });
  assert.ok(explicit.lines.length >= 2, "显式换行仍然生效");
  assert.ok(explicit.height > explicit.lines[0].height);
});

test("public layout ignores legacy box and annotation-size options for strings and explicit chunks", () => {
  for (const writingMode of ["horizontal-tb", "vertical-rl"]) {
    for (const input of ["漢字今日", [makeRubyChunk("漢字", "かんじ"), makeRubyChunk("今日", "きょう")]]) {
      const options = { fontSize: 40, writingMode, showRomaji: true, toneMode: "none" };
      const expected = layoutRubyText(input, mono, options);
      for (const legacy of [
        { maxWidth: 1 },
        { maxHeight: 1 },
        { kanaFontSize: 90 },
        { romajiFontSize: 90 },
        { maxWidth: 1, maxHeight: 1, kanaFontSize: 90, romajiFontSize: 90 },
      ]) {
        const actual = layoutRubyText(input, mono, { ...options, ...legacy });
        assert.deepEqual(actual, expected, `${writingMode} 忽略旧选项 ${Object.keys(legacy).join(", ")}`);
        assert.equal(actual.lines.length, 1, "公开 API 始终按完整内容排成一行或一列");
      }
    }
  }
});

test("annotation sizes follow body fontSize with the existing rounding and minimum", () => {
  const chunks = [makeRubyChunk("漢字", "かんじ", { romaji: "kanji" })];
  for (const writingMode of ["horizontal-tb", "vertical-rl"]) {
    for (const fontSize of [10, 32, 40, 60]) {
      const layout = layoutRubyText(chunks, mono, { fontSize, writingMode, showRomaji: true });
      assert.equal(layout.metrics.fontSize, fontSize);
      assert.equal(layout.metrics.kanaSize, Math.max(8, Math.round(fontSize * 0.48 * 10) / 10));
      assert.equal(layout.metrics.romajiSize, Math.max(8, Math.round(fontSize * 0.4 * 10) / 10));
      assert.ok(layout.primitives.some((primitive) => primitive.type === "text" && primitive.size === fontSize));
    }
  }
});

test("explicit chunks do not require the dictionary and keep text/ruby metadata", () => {
  const layout = layoutRubyText(
    [
      makeRubyChunk("漢字", "かんじ", { rubyMode: "center", romaji: "kanji" }),
      makeRubyChunk("今日", "きょう", { rubyMode: "distributed", romaji: "kyō" }),
    ],
    mono,
    { fontFamily: "Mono", fontSize: 32, showRomaji: true, toneMode: "none" },
  );
  assert.equal(layout.boxes.length, 2);
  assert.equal(layout.analyzed.romaji, "kanji kyō");
  assert.equal(layout.boxes[0].rubyMode, "center");
  assert.equal(layout.boxes[1].rubyMode, "distributed");
  assert.equal(layout.lines[0].romaji, "kanji kyō");
  assert.equal(layout.analyzed.text, "漢字今日");
});

test("romaji is centered under each word horizontally and rotated on the left in vertical", () => {
  const text = "朝の「静かな光」の中で";
  const horizontal = layoutRubyText(text, mono, {
    fontFamily: "Mono",
    fontSize: 40,
    showRomaji: true,
    toneMode: "none",
  });
  const hTexts = horizontal.primitives.filter((primitive) => primitive.type === "text");
  const hBoxes = horizontal.boxes.filter((box) => box.romaji.trim().length > 0);
  assert.ok(hBoxes.length > 0);
  for (const box of hBoxes) {
    const center = box.baseX + box.baseWidth / 2;
    const found = hTexts.some(
      (primitive) =>
        primitive.text === box.romaji &&
        primitive.align === "center" &&
        primitive.size === horizontal.metrics.romajiSize &&
        Math.abs(primitive.x - center) < 0.01 &&
        Math.abs(primitive.y - horizontal.lines[0].romajiBaseline) < 0.01,
    );
    assert.ok(found, `${box.base} 的罗马音应居中在词下方（x=${center}）`);
  }
  assert.equal(
    hTexts.some((primitive) => /asa no shizuka/i.test(primitive.text)),
    false,
    "不再绘制整行拼接的罗马音",
  );
  assert.equal(horizontal.lines[0].romaji, "asa no shizuka na hikari no naka de", "整行元数据仍保留");

  const options = {
    writingMode: "vertical-rl",
    fontFamily: "Mono",
    fontSize: 30,
    toneMode: "none",
  };
  const vertical = layoutRubyText(text, mono, { ...options, showRomaji: true });
  const vTexts = vertical.primitives.filter((primitive) => primitive.type === "text");
  const vBoxes = vertical.boxes.filter((box) => box.romaji.trim().length > 0);
  assert.equal(vertical.metrics.romajiSize, 12);
  for (const box of vBoxes) {
    const expectedX = box.x + (vertical.metrics.romajiSize * 1.16) / 2;
    const expectedY = box.y + box.height / 2 + vertical.metrics.romajiSize * 0.38;
    const found = vTexts.some(
      (primitive) =>
        primitive.text === box.romaji &&
        primitive.rotate === 90 &&
        primitive.align === "center" &&
        Math.abs(primitive.x - expectedX) < 0.01 &&
        Math.abs(primitive.y - expectedY) < 0.01,
    );
    assert.ok(found, `${box.base} 的竖排罗马音应位于左侧并按词居中`);
  }
  const base = vTexts.find((primitive) => primitive.text === "静" && primitive.size === 30);
  const ruby = vTexts.find((primitive) => primitive.text === "し" && primitive.size < 30);
  const romaji = vTexts.find((primitive) => primitive.text === "shizuka");
  assert.ok(base && ruby && romaji);
  assert.equal(romaji.rotate, 90, "竖排罗马音旋转 90°");
  assert.ok(romaji.x < base.x && base.x < ruby.x, "罗马音在左、基字居中、振假名在右");

  const noRomaji = layoutRubyText(text, mono, { ...options, showRomaji: false });
  assert.equal(
    noRomaji.primitives.some((primitive) => primitive.type === "text" && primitive.text === "asa"),
    false,
    "showRomaji:false 时不显示竖排罗马音",
  );
  assert.ok(noRomaji.width < vertical.width, "显示罗马音时列宽相应增加");
});

test("inline background, key border, underline and bold weights produce styled primitives", () => {
  const layout = layoutRubyText(
    [
      {
        ...makeRubyChunk("学生", "がくせい", { romaji: "gakusei" }),
        style: {
          background: "rgba(47, 44, 42, 0.11)",
          keyBorder: true,
          underline: true,
          fontWeight: 700,
          paddingLeft: 4,
          paddingRight: 4,
          marginLeft: 4,
          marginRight: 4,
        },
      },
    ],
    mono,
    { fontFamily: "Mono", fontSize: 32, showRomaji: false, toneMode: "none" },
  );
  const box = layout.boxes[0];
  close(box.width, box.contentWidth + 16, "外边距 + 内边距共增加 16px");
  assert.ok(layout.primitives.some((p) => p.type === "rect" && p.fill === "rgba(47, 44, 42, 0.11)"));
  assert.ok(layout.primitives.some((p) => p.type === "rect" && p.stroke && p.strokeWidth > 1));
  assert.ok(layout.primitives.some((p) => p.type === "line"));
  const baseText = layout.primitives.find((p) => p.type === "text" && p.text === "学生");
  assert.equal(baseText.weight, 700);
});

test("SVG export escapes text/attributes and strips script-bearing image URLs", () => {
  const scene = {
    width: 200,
    height: 80,
    primitives: [
      { type: "rect", x: 0, y: 0, w: 200, h: 80, fill: "#fff" },
      { type: "text", x: 10, y: 40, text: '<script>alert("x")</script>', size: 16, family: "A&B", color: "#000" },
      { type: "image", x: 0, y: 0, w: 10, h: 10, src: "javascript:alert(1)" },
      { type: "image", x: 20, y: 0, w: 10, h: 10, src: "safe.png" },
      { type: "polyline", points: [[0, 0], [10, 0], [5, 8]], color: "#c00", fill: "#c00", closed: true },
    ],
    hitboxes: [{ x: 0, y: 0, w: 50, h: 20, action: { type: "open", label: 'a"b' }, label: 'click "me"' }],
    meta: { title: "safety <check>" },
  };
  const svg = sceneToSvgString(scene, { interactive: true, responsive: true });
  assert.ok(!svg.includes("<script>alert"));
  assert.ok(svg.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;"));
  assert.ok(!svg.includes("javascript:"));
  assert.ok(svg.includes('href="safe.png"'));
  assert.ok(svg.includes("A&amp;B"));
  assert.ok(svg.includes('data-ng-hit="0"'));
  assert.ok(svg.includes('aria-label="click &quot;me&quot;"'));
  assert.ok(svg.includes('fill="#c00"'));
  assert.ok(svg.startsWith("<svg "));
});

test("vertical-rl lays explicit columns right-to-left with right-side furigana, left-side romaji and auto-sized width", () => {
  const layout = layoutRubyText(
    [
      makeRubyChunk("古い家", "ふるいいえ", { rubyMode: "center", romaji: "furuie" }),
      makeRubyChunk("\n"),
      makeRubyChunk("の窓に", "のまどに", { romaji: "nomadoni" }),
    ],
    mono,
    {
      writingMode: "vertical-rl",
      fontSize: 28,
      toneMode: "none",
      showRomaji: true,
    },
  );
  assert.equal(layout.writingMode, "vertical-rl");
  close(layout.lines[0].x + layout.lines[0].width, layout.width, "场景宽度自动包住最右列");
  assert.ok(layout.height > 0, "高度由实际内容自动决定");
  assert.equal(layout.lines.length, 2, "显式换行后换到下一列");
  assert.ok(layout.lines[0].x > layout.lines[1].x, "第一列在最右侧，后续列向左推进");
  assert.ok(layout.boxes[0].x > layout.boxes[1].x, "分块随列从右到左");
  assert.ok(layout.boxes[0].segments[0].vertical === true);

  const base = layout.primitives.find(
    (primitive) => primitive.type === "text" && primitive.text === "古",
  );
  const rubyPrimitives = layout.primitives.filter(
    (primitive) => primitive.type === "text" && primitive.size < 28,
  );
  const ruby = rubyPrimitives.find((primitive) => primitive.text === "ふ");
  assert.ok(base && ruby);
  assert.ok(ruby.x > base.x, "振假名位于基字右侧");
  assert.ok(ruby.size < base.size);
  const rubyReading = rubyPrimitives
    .filter((primitive) => ["ふ", "る", "い", "え"].includes(primitive.text))
    .slice(0, 5);
  assert.deepEqual(rubyReading.map((primitive) => primitive.text), ["ふ", "る", "い", "い", "え"]);
  assert.ok(
    rubyReading.every((primitive, index) => index === 0 || primitive.y > rubyReading[index - 1].y),
    "振假名按从上到下的顺序排列",
  );
  const furuie = layout.primitives.find(
    (primitive) => primitive.type === "text" && primitive.text === "furuie",
  );
  const nomadoni = layout.primitives.find(
    (primitive) => primitive.type === "text" && primitive.text === "nomadoni",
  );
  assert.ok(furuie && nomadoni, "竖排显示各词的罗马音");
  assert.equal(furuie.rotate, 90, "竖排罗马音旋转 90° 纵向排列");
  assert.ok(furuie.x < base.x, "罗马音位于基字左侧");
  assert.ok(furuie.x < ruby.x, "罗马音位于振假名的相反一侧");
  assert.ok(nomadoni.x < furuie.x, "后一列在左侧，其罗马音也随之向左");
});

test("vertical-rl auto-sizes scene width to include every rendered column", () => {
  const layout = layoutRubyText(Array(4).fill("今日はいい天気ですね。").join("\n"), mono, {
    writingMode: "vertical-rl",
    fontSize: 30,
    lineGap: 14,
    toneMode: "none",
    showRomaji: false,
  });
  assert.equal(layout.lines.length, 4, "显式换行保留四列");
  const xs = layout.primitives.flatMap((primitive) =>
    primitive.type === "text"
      ? [primitive.x]
      : primitive.type === "rect"
        ? [primitive.x, primitive.x + primitive.w]
        : primitive.type === "line"
          ? [primitive.x1, primitive.x2]
          : [],
  );
  assert.ok(Math.min(...xs) >= 0, "左侧列不再落到负坐标而被裁掉");
  assert.ok(layout.width > 80, "场景宽度扩展为全部列的实际宽度");
  close(layout.lines[0].x + layout.lines[0].width, layout.width, "最右列与场景右缘对齐");
  close(layout.lines[layout.lines.length - 1].x, 0, "最左列从场景左缘开始");
});

test("vertical-rl honors center and distributed ruby modes and per-segment aligned modes", () => {
  const text = "今日は天気です";
  const baseOptions = {
    writingMode: "vertical-rl",
    fontSize: 30,
    showRomaji: false,
    toneMode: "line",
  };
  const kanaStep = 14.4 * 1.08;
  const baseStep = 30 * 1.08;
  const center = layoutRubyText(text, mono, { ...baseOptions, rubyMode: "center" });
  const distributed = layoutRubyText(text, mono, { ...baseOptions, rubyMode: "distributed" });
  const centerBox = center.boxes.find((box) => box.base === "今日");
  const distBox = distributed.boxes.find((box) => box.base === "今日");
  assert.ok(centerBox && distBox);
  const centerSeg = centerBox.segments[0];
  const distSeg = distBox.segments[0];
  close(centerSeg.rubyHeight, 3 * kanaStep, "居中模式保持假名自然字距");
  close(distSeg.rubyHeight, 2 * baseStep, "均布模式把 きょう 铺满 今日 的基字高度");
  close(distSeg.rubyY, distSeg.baseY, "均布假名从基字顶部开始");
  const kanaOf = (layout, box) =>
    layout.primitives
      .filter(
        (primitive) =>
          primitive.type === "text" &&
          primitive.size < 30 &&
          primitive.y >= box.y - 0.01 &&
          primitive.y < box.y + box.height + 0.01,
      )
      .sort((a, b) => a.y - b.y);
  const centerKana = kanaOf(center, centerBox);
  const distKana = kanaOf(distributed, distBox);
  assert.deepEqual(centerKana.map((item) => item.text), ["き", "ょ", "う"]);
  assert.deepEqual(distKana.map((item) => item.text), ["き", "ょ", "う"]);
  close(centerKana[2].y - centerKana[0].y, 2 * kanaStep, "居中模式假名按自然字距排列");
  close(
    distKana[2].y - distKana[0].y,
    (4 * baseStep) / 3,
    "均布模式假名按基字高度等分（首尾相隔两个等分格）",
  );
  const centerRail = centerSeg.accent?.verticalSideline;
  const distRail = distSeg.accent?.verticalSideline;
  assert.ok(centerRail && distRail);
  close(centerRail.segments[0][0], centerSeg.rubyY, "居中模式轨道从注音带顶部开始");
  close(distRail.segments[0][0], distSeg.baseY, "均布模式轨道从基字顶部开始");
  close(distRail.transitions[0], (4 * baseStep) / 3, "均布模式的音拍边界跟随均布假名（きょ 占两格）");

  const aligned = layoutRubyText("大人しくて優しい人", mono, {
    writingMode: "vertical-rl",
    fontSize: 30,
    showRomaji: false,
    toneMode: "none",
    rubyMode: "aligned",
  });
  const otonashiku = aligned.boxes.find((box) => box.base === "大人しく");
  assert.ok(otonashiku);
  const otona = otonashiku.segments.find((segment) => segment.base === "大人");
  assert.ok(otona);
  close(otona.rubyHeight, 2 * baseStep, "逐段对齐时 大人/おとな 使用分段均布");
  close(otona.rubyY, otonashiku.y, "分段均布从分段顶部开始");
  const yasashii = aligned.boxes.find((box) => box.base === "優しい");
  assert.ok(yasashii);
  const yasa = yasashii.segments.find((segment) => segment.base === "優");
  assert.ok(yasa);
  close(yasa.rubyHeight, 2 * kanaStep, "逐段对齐时 優/やさ 保持分段居中");
});

test("vertical-rl responds to line, simple and number tone modes", () => {
  const accentChunk = makeRubyChunk("古い家", "ふるいいえ", {
    rubyMode: "center",
    pitch: parsePitch({ accent: 2 }, 5),
  });
  const simple = layoutRubyText([accentChunk], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "simple",
    showRomaji: true,
  });
  const simpleSegment = simple.boxes[0].segments[0];
  assert.ok(simpleSegment.accent?.verticalSideline, "简标存在竖排升调短傍线");
  assert.equal(simpleSegment.accent.verticalSideline.innerX, undefined);
  const simpleLines = simple.primitives.filter((primitive) => primitive.type === "line");
  const simpleSides = simpleLines.filter((primitive) => primitive.x1 === primitive.x2);
  const simpleDrops = simpleLines.filter((primitive) => primitive.y1 === primitive.y2);
  assert.ok(simpleSides.length >= 1, "简标只在起升音拍绘制纵向短傍线");
  assert.ok(simpleDrops.length >= 1, "简标在声调核后的下降处绘制短横线");
  assert.ok(
    simpleSides.every((line) => line.x1 === simpleSegment.accent.verticalSideline.x),
    "简标只有外侧一条高音轨",
  );

  const line = layoutRubyText([accentChunk], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "line",
  });
  const lineSegment = line.boxes[0].segments[0];
  assert.ok(lineSegment.accent?.verticalSideline?.innerX !== undefined, "连线包含内侧低音轨");
  const linePrimitives = line.primitives.filter((primitive) => primitive.type === "line");
  const lineSides = linePrimitives.filter((primitive) => primitive.x1 === primitive.x2);
  assert.equal(
    new Set(lineSides.map((primitive) => Math.round(primitive.x1))).size,
    2,
    "连线高低音分别占据内外两条纵向轨道",
  );
  assert.ok(
    linePrimitives.some((primitive) => primitive.y1 === primitive.y2),
    "连线在高低切换处绘制横向过渡线",
  );
  assert.equal(lineSegment.accent.verticalSideline.drops.length, 0, "连线不另画简标下降短线");
  const chained = layoutRubyText(
    [
      makeRubyChunk("古い家", "ふるいいえ", {
        rubyMode: "center",
        pitch: parsePitch({ accent: 2 }, 5),
      }),
      makeRubyChunk("の窓に", "のまどに", {
        rubyMode: "center",
        pitch: parsePitch({ accent: 0 }, 4),
      }),
    ],
    mono,
    { writingMode: "vertical-rl", toneMode: "line", fontSize: 28 },
  );
  const chainRails = chained.primitives
    .filter((primitive) => primitive.type === "line" && primitive.x1 === primitive.x2)
    .map((primitive) => [Math.min(primitive.y1, primitive.y2), Math.max(primitive.y1, primitive.y2)])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [start, end] of chainRails) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1] + 0.01) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  assert.equal(merged.length, 1, "连线在词与词的分段边界保持连续，不出现断口");

  const number = layoutRubyText([accentChunk], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "number",
  });
  assert.equal(number.primitives.some((primitive) => primitive.type === "line"), false);
  const badges = number.primitives.filter(
    (primitive) => primitive.type === "text" && /[⓪①-⑳]/.test(primitive.text),
  );
  assert.equal(badges.length, 1, "数字模式在音调组末尾显示一个圈号");
  assert.equal(badges[0].text, "②");
  const numberBase = number.primitives.find(
    (primitive) => primitive.type === "text" && primitive.text === "古",
  );
  assert.ok(numberBase);
  close(badges[0].x, numberBase.x, "竖排圈号与正文基字共用同一列中轴");
  assert.ok(badges[0].y > numberBase.y, "竖排圈号接在正文词尾之后");

  const none = layoutRubyText([accentChunk], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "none",
  });
  assert.equal(none.primitives.some((primitive) => primitive.type === "line"), false);
  assert.equal(
    none.primitives.some(
      (primitive) => primitive.type === "text" && /[⓪①-⑳]/.test(primitive.text),
    ),
    false,
  );

  const heiban = layoutRubyText(
    [
      makeRubyChunk("古い家", "ふるいいえ", {
        rubyMode: "center",
        pitch: parsePitch({ accent: 0 }, 5),
      }),
    ],
    mono,
    { writingMode: "vertical-rl", toneMode: "simple", fontSize: 28 },
  );
  assert.equal(heiban.boxes[0].segments[0].accent.verticalSideline.drops.length, 0, "平板型没有下降短横线");
  assert.ok(heiban.boxes[0].segments[0].accent.verticalSideline.segments.length > 0);
});

test("vertical-rl keeps line and simple pitch rails inside the ruby annotation band", () => {
  const chunk = makeRubyChunk("古い家", "ふるいいえ", {
    rubyMode: "center",
    pitch: parsePitch({ accent: 2 }, 5),
  });
  const baseOptions = { writingMode: "vertical-rl", fontSize: 28, showRomaji: true };
  const none = layoutRubyText([chunk], mono, { ...baseOptions, toneMode: "none" });
  const simple = layoutRubyText([chunk], mono, { ...baseOptions, toneMode: "simple" });
  const line = layoutRubyText([chunk], mono, { ...baseOptions, toneMode: "line" });
  const noneWidth = none.boxes[0].width;
  const simpleSegment = simple.boxes[0].segments[0];
  const lineSegment = line.boxes[0].segments[0];
  const rubyLeft = simpleSegment.rubyX;
  const rubyRight = simpleSegment.rubyX + simpleSegment.rubyWidth;

  for (const [name, layout, segment] of [
    ["simple", simple, simpleSegment],
    ["line", line, lineSegment],
  ]) {
    const widthDelta = layout.boxes[0].width - noneWidth;
    assert.ok(
      widthDelta > 0 && widthDelta <= 28 * 0.16,
      `${name} 只在注音带内留出轨道内边距，不另起音轨列`,
    );
    const rails = layout.primitives.filter((primitive) => primitive.type === "line");
    assert.ok(rails.length > 0);
    for (const rail of rails) {
      assert.ok(
        [rail.x1, rail.x2].every((x) => x >= rubyLeft - 0.001 && x <= rubyRight + 0.001),
        `${name} 轨线与下降短线都位于注音带内部`,
      );
    }
    const verticals = rails.filter((primitive) => primitive.x1 === primitive.x2);
    const rightmost = Math.max(...verticals.map((primitive) => primitive.x1));
    assert.equal(segment.accent?.verticalSideline?.x, rightmost, `${name} 轨道与注音片段共享同一几何`);
  }

  assert.equal(
    new Set(
      line.primitives
        .filter((primitive) => primitive.type === "line" && primitive.x1 === primitive.x2)
        .map((primitive) => Math.round(primitive.x1)),
    ).size,
    2,
    "line 的两条轨分别位于注音带左右两侧",
  );
  assert.equal(
    new Set(
      simple.primitives
        .filter((primitive) => primitive.type === "line" && primitive.x1 === primitive.x2)
        .map((primitive) => Math.round(primitive.x1)),
    ).size,
    1,
    "simple 只在注音带右缘画一条高音轨",
  );
  const lineXs = line.primitives
    .filter((primitive) => primitive.type === "line" && primitive.x1 === primitive.x2)
    .map((primitive) => primitive.x1);
  assert.ok(
    Math.max(...lineXs) - Math.min(...lineXs) >= 28 * 0.5,
    "line 双轨之间为假名保留足够空隙",
  );

  const kanaOnly = makeRubyChunk("ふるい", "ふるい", {
    pitch: parsePitch({ accent: 2 }, 3),
  });
  const kanaNone = layoutRubyText([kanaOnly], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "none",
  });
  const kanaLine = layoutRubyText([kanaOnly], mono, {
    writingMode: "vertical-rl",
    fontSize: 28,
    toneMode: "line",
  });
  assert.ok(
    kanaLine.boxes[0].width - kanaNone.boxes[0].width <= 28 * 0.42,
    "无注音时也使用紧凑音轨带",
  );
});

test("vertical-rl line steps align with ruby mora boundaries", () => {
  const options = { writingMode: "vertical-rl", fontSize: 30 };
  const line = layoutRubyText("今日はいい天気ですね。", mono, { ...options, toneMode: "line" });
  const simple = layoutRubyText("今日はいい天気ですね。", mono, { ...options, toneMode: "simple" });
  const segmentOf = (layout, base) => {
    const box = layout.boxes.find((item) => item.base === base);
    assert.ok(box, `缺少分块 ${base}`);
    return box.segments[0];
  };
  const today = segmentOf(line, "今日");
  const tenki = segmentOf(line, "天気");
  const todaySimple = segmentOf(simple, "今日");
  const tenkiSimple = segmentOf(simple, "天気");

  // きょう = きょ（2 个假名）+ う（1 个假名）；高低切换应落在 きょ 与 う 之间，
  // 而不是按“2 个汉字 ÷ 2 个音拍”把切换点放在 き 与 ょ 之间。
  const kyoBoundary = today.moras[1].y;
  close(
    kyoBoundary,
    today.rubyY + (today.rubyHeight * 2) / 3,
    "きょ 与 う 的边界对齐振假名的音拍网格",
  );
  assert.ok(
    Math.abs(kyoBoundary - (today.baseY + today.baseHeight / 2)) > 1,
    "切换点不再由基字格高度均分得到",
  );
  close(today.accent.verticalSideline.transitions[0], kyoBoundary, "今日在 きょ 结束后下降");
  const todayHigh = line.primitives
    .filter(
      (primitive) =>
        primitive.type === "line" &&
        primitive.x1 === primitive.x2 &&
        primitive.x1 === today.accent.verticalSideline.x,
    )
    .map((primitive) => [Math.min(primitive.y1, primitive.y2), Math.max(primitive.y1, primitive.y2)])
    .find(([start]) => Math.abs(start - today.rubyY) < 0.01);
  assert.ok(todayHigh, "今日的高音轨从振假名带顶部起笔");
  close(todayHigh[1], kyoBoundary, "今日的高音轨在 きょ 与 う 的边界结束");

  // てんき = て + ん + き；高音在 て 与 ん 之间下降，低音轨延续到列尾。
  const teBoundary = tenki.moras[1].y;
  close(
    teBoundary,
    tenki.rubyY + tenki.rubyHeight / 3,
    "て 与 ん 的边界对齐振假名的音拍网格",
  );
  close(tenki.accent.verticalSideline.transitions[0], teBoundary, "天気在 て 结束后下降");
  const teTransition = line.primitives.find(
    (primitive) =>
      primitive.type === "line" &&
      primitive.y1 === primitive.y2 &&
      Math.abs(primitive.y1 - teBoundary) < 0.01,
  );
  assert.ok(teTransition, "て 与 ん 的边界绘制横向过渡线");
  close(teTransition.x1, tenki.accent.verticalSideline.innerX, "过渡线连接内侧低音轨");
  close(teTransition.x2, tenki.accent.verticalSideline.x, "过渡线连接外侧高音轨");

  // 简标与连线的下降点使用同一套音拍边界。
  close(todaySimple.accent.verticalSideline.drops[0], kyoBoundary, "简标在 きょ 结束后下降");
  close(tenkiSimple.accent.verticalSideline.drops[0], teBoundary, "简标在 て 结束后下降");
});

test("vertical-rl rotates brackets and long-vowel marks in primitives and SVG", () => {
  const layout = layoutRubyText("「朝」ー。", mono, {
    writingMode: "vertical-rl",
    toneMode: "none",
  });
  const glyphs = layout.primitives.filter((primitive) => primitive.type === "text");
  assert.equal(glyphs.find((primitive) => primitive.text === "「")?.rotate, 90);
  assert.equal(glyphs.find((primitive) => primitive.text === "ー")?.rotate, 90);
  const period = glyphs.find((primitive) => primitive.text === "。");
  const base = glyphs.find((primitive) => primitive.text === "朝");
  assert.ok(period && base);
  assert.equal(period.rotate, undefined);
  assert.ok(period.x > base.x, "竖排句号移至字框右上方");
  const svg = sceneToSvgString({
    width: layout.width,
    height: layout.height,
    primitives: layout.primitives,
    hitboxes: [],
    meta: {},
  });
  assert.match(svg, /transform="rotate\(90 /);
});
