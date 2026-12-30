import test, { after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PNG } from "pngjs";
import {
  createNodeMeasure,
  listNodeFonts,
  loadNodeAssets,
  renderSceneToSvg,
  renderToPng,
} from "../dist/node.js";
import { layoutRubyText } from "../dist/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const tempDir = await mkdtemp(path.join(os.tmpdir(), "nihongo-typeset-test-"));
/** 全部测试结束后删除本次运行创建的临时目录。 */
after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

const require = createRequire(import.meta.url);
/** 检查指定依赖包能否从当前模块解析，用于决定可选后端测试是否跳过。 */
function hasDependency(name) {
  try {
    require.resolve(name);
    return true;
  } catch {
    return false;
  }
}
const hasGL = hasDependency("gl");
const hasWebGPU = hasDependency("webgpu");

/** 将 PNG 缓冲区同步解码为可读取宽高与像素数据的对象。 */
function decodePng(buffer) {
  return PNG.sync.read(buffer);
}

/** 逐像素比较两张已解码图片，汇总最大通道差、平均差与变化像素数。 */
function pixelDiff(a, b) {
  assert.equal(a.width, b.width);
  assert.equal(a.height, b.height);
  let max = 0;
  let sum = 0;
  let changed = 0;
  for (let index = 0; index < a.data.length; index += 4) {
    let pixelMax = 0;
    for (let channel = 0; channel < 4; channel++) {
      const diff = Math.abs(a.data[index + channel] - b.data[index + channel]);
      sum += diff;
      if (diff > pixelMax) pixelMax = diff;
    }
    if (pixelMax > max) max = pixelMax;
    if (pixelMax > 0) changed += 1;
  }
  return { max, mean: sum / (a.width * a.height * 4), changed, total: a.width * a.height };
}

/** 为排版结果补上场景外壳，供原生渲染测试使用。 */
function sceneFromLayout(layout, title = "") {
  return {
    width: layout.width,
    height: layout.height,
    primitives: layout.primitives,
    hitboxes: layout.hitboxes,
    meta: { title },
  };
}

const measure = createNodeMeasure();

const fixtureText = "朝の「静かな光」の中で、古い家の窓に小さな花が並んでいました。今日はいい天気ですね。";
const fixtureDictionary = {
  version: 1,
  source: "ja",
  target: "zh",
  words: [
    { surface: "今日", kana: "きょう", accent: 1, ruby: "distributed" },
    { surface: "いい", kana: "いい", accent: 1 },
    { surface: "天気", kana: "てんき", accent: 1, ruby: "distributed" },
  ],
  sentences: [],
};
const fixtureLayout = layoutRubyText(fixtureText, measure, {
  fontSize: 30,
  showRuby: true,
  showRomaji: true,
  toneMode: "line",
  toneColor: "red",
  dictionary: fixtureDictionary,
});
const fixtureScene = sceneFromLayout(fixtureLayout, fixtureText);
const baselinePng = await renderToPng(fixtureScene, { backend: "canvas2d", scale: 1 });
const baseline = decodePng(baselinePng);

test("native Canvas2D and native PNG produce valid, pixel-identical PNGs", async () => {
  assert.deepEqual([...baselinePng.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(baseline.width, Math.round(fixtureScene.width));
  assert.equal(baseline.height, Math.round(fixtureScene.height));
  assert.equal(fixtureLayout.lines.length, 1, "Node 排版按完整内容自动排成单行");
  assert.ok(fixtureLayout.width > 720, `自动宽度应覆盖完整内容，实际 ${fixtureLayout.width}`);
  assert.ok(baseline.height > 50, "单行内容的高度仍然有效");
  const pngBuffer = await renderToPng(fixtureScene, { backend: "png", scale: 1 });
  const decoded = decodePng(pngBuffer);
  assert.deepEqual(pixelDiff(baseline, decoded), { max: 0, mean: 0, changed: 0, total: baseline.width * baseline.height });
});

test(
  "native WebGL compositor matches Canvas2D pixels and orientation",
  { skip: hasGL ? false : "未安装可选的 'gl' 包" },
  async () => {
    const glPng = await renderToPng(fixtureScene, { backend: "webgl", scale: 1 });
    const gl = decodePng(glPng);
    assert.equal(gl.width, baseline.width);
    assert.equal(gl.height, baseline.height);
    const diff = pixelDiff(baseline, gl);
    assert.equal(diff.changed, 0, `WebGL 与 Canvas2D 不一致：${JSON.stringify(diff)}`);
    assert.equal(diff.max, 0);
  },
);

test(
  "native WebGPU (Dawn + WGSL) matches Canvas2D pixels and orientation",
  { skip: hasWebGPU ? false : "未安装可选的 'webgpu' 包" },
  async () => {
    const gpuPng = await renderToPng(fixtureScene, { backend: "webgpu", scale: 1 });
    const gpu = decodePng(gpuPng);
    assert.equal(gpu.width, baseline.width);
    assert.equal(gpu.height, baseline.height);
    const diff = pixelDiff(baseline, gpu);
    assert.equal(diff.changed, 0, `WebGPU 与 Canvas2D 不一致：${JSON.stringify(diff)}`);
    assert.equal(diff.max, 0);
  },
);

test(
  "scaled WebGL and WebGPU outputs are identical to each other at fractional scale",
  { skip: hasGL && hasWebGPU ? false : "未安装可选的 GPU 依赖包" },
  async () => {
    const [glPng, gpuPng] = await Promise.all([
      renderToPng(fixtureScene, { backend: "webgl", scale: 0.75 }),
      renderToPng(fixtureScene, { backend: "webgpu", scale: 0.75 }),
    ]);
    const glDecoded = decodePng(glPng);
    const gpuDecoded = decodePng(gpuPng);
    assert.equal(glDecoded.width, gpuDecoded.width);
    assert.equal(glDecoded.height, gpuDecoded.height);
    assert.deepEqual(glDecoded.data, gpuDecoded.data);
    const expectedWidth = Math.round(fixtureScene.width * 0.75);
    assert.equal(decodePng(glPng).width, expectedWidth);
  },
);

test("system fonts are discovered, measured and rendered without registering font files", async () => {
  const families = listNodeFonts();
  assert.ok(families.length > 0, "应能发现系统已安装的字体");
  const probe = createNodeMeasure();
  const baseOptions = {
    fontSize: 36,
    showRomaji: false,
    toneMode: "none",
  };
  const defaultLayout = layoutRubyText("Nihongo Typography 123", probe, baseOptions);
  const serifLayout = layoutRubyText("Nihongo Typography 123", probe, {
    ...baseOptions,
    fontFamily: '"Yu Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", serif',
  });
  assert.ok(defaultLayout.width > 0, "默认系统字体可以测量文本");
  assert.ok(serifLayout.width > 0, "显式系统字体族可以测量文本");
  const png = await renderToPng(sceneFromLayout(defaultLayout), { scale: 0.75, backend: "canvas2d" });
  assert.ok(decodePng(png).height > 30, "使用系统字体可以完成 PNG 渲染");
});

test("Node fontSize still controls body and automatic annotation sizes", async () => {
  const text = "漢字今日";
  const layouts = [30, 60].map((fontSize) => layoutRubyText(text, measure, {
    fontSize,
    showRuby: true,
    showRomaji: true,
    toneMode: "none",
  }));
  for (const [index, layout] of layouts.entries()) {
    const fontSize = index === 0 ? 30 : 60;
    assert.equal(layout.metrics.fontSize, fontSize);
    assert.equal(layout.metrics.kanaSize, Math.round(fontSize * 0.48 * 10) / 10);
    assert.equal(layout.metrics.romajiSize, Math.round(fontSize * 0.4 * 10) / 10);
    assert.ok(layout.primitives.some((primitive) => primitive.type === "text" && primitive.text === "漢字" && primitive.size === fontSize));
  }
  assert.ok(layouts[1].width > layouts[0].width, "更大字号仍增加 Node 布局宽度");
  const images = await Promise.all(layouts.map(async (layout) => decodePng(await renderToPng(sceneFromLayout(layout), {
    backend: "canvas2d",
    scale: 1,
  }))));
  assert.ok(images[1].width > images[0].width && images[1].height > images[0].height, "Node PNG 的尺寸随 fontSize 增加");
});

test("renderToPng writes output paths, renders SVG scenes and rejects invalid options", async () => {
  const output = path.join(tempDir, "nested", "scene.png");
  const buffer = await renderToPng(fixtureScene, { backend: "canvas2d", scale: 1, output });
  assert.equal(existsSync(output), true);
  assert.deepEqual(await readFile(output), buffer);

  const svg = renderSceneToSvg(fixtureScene);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("今日"));

  await assert.rejects(
    () => renderToPng(fixtureScene, { backend: "not-a-backend", scale: 1 }),
    /未知的 Node 渲染后端/,
  );
  await assert.rejects(
    () => renderToPng(fixtureScene, { backend: "canvas2d", scale: 0 }),
    /无效的渲染缩放比例/,
  );
});

test("Node asset resolution loads local images and reports missing files", async () => {
  const imagePath = path.join(tempDir, "sample.png");
  const imageBuffer = await renderToPng(
    {
      width: 60,
      height: 40,
      primitives: [{ type: "rect", x: 0, y: 0, w: 60, h: 40, fill: "#c34a36" }],
      hitboxes: [],
      meta: {},
    },
    { backend: "canvas2d", scale: 1 },
  );
  await writeFile(imagePath, imageBuffer);
  const assets = await loadNodeAssets([imagePath], { strict: true });
  assert.equal(assets[imagePath].width, 60);
  assert.equal(assets[imagePath].height, 40);
  await assert.rejects(
    () => loadNodeAssets([path.join(tempDir, "definitely-missing.png")], { strict: true }),
    /未找到图片资源/,
  );
  const loose = await loadNodeAssets([path.join(tempDir, "definitely-missing.png")]);
  assert.deepEqual(Object.keys(loose), []);
});

test("CLI lookup, custom dictionary rendering and timeline work", async () => {
  const run = promisify(execFile);
  const cli = path.join(repo, "dist/cli.js");
  const { stdout: helpOut } = await run(process.execPath, [cli, "help"], { cwd: repo, encoding: "utf8" });
  assert.match(helpOut, /--dict <json>/, "帮助说明自定义词典选项");
  assert.doesNotMatch(helpOut, /\[--json\]/, "帮助不再声明未实现的 --json 用法");
  assert.match(helpOut, /render <japanese text>/, "帮助说明通用文本渲染用法");
  assert.match(helpOut, /--font-size <number>/, "Node CLI 保留正文字号选项");
  assert.doesNotMatch(helpOut, /--max-height/, "帮助不再公开最大高度选项");
  for (const args of [["--max-height", "120"], ["--max-height=120"]]) {
    await assert.rejects(
      () => run(process.execPath, [cli, "render", "今日", ...args], { cwd: repo, encoding: "utf8" }),
      /不再支持 --max-height/,
      "旧的最大高度参数应明确报错，而不是当作待渲染文本",
    );
  }
  const { stdout: lookupOut } = await run(process.execPath, [cli, "lookup", "今日はいい天気ですね。"], {
    cwd: repo,
    encoding: "utf8",
  });
  const lookup = JSON.parse(lookupOut);
  assert.equal(lookup.kana, "きょうはいいてんきですね。");
  assert.equal(lookup.romaji, "kyō wa ī tenki desu ne.");
  assert.equal(lookup.source, "mixed");
  assert.deepEqual(lookup.chunks.map((chunk) => chunk.base), ["今日", "は", "いい", "天気", "です", "ね", "。"]);
  assert.equal(lookup.chunks[0].rubyMode, "distributed");
  assert.equal(lookup.chunks[0].accent, 1, "lookup 输出内嵌音调");
  assert.equal(lookup.chunks[0].tone, "100");

  const cue = path.join(tempDir, "words.txt");
  await writeFile(cue, "# 中国人\n0:01.000\n0:02.000\n", "utf8");
  const { stdout: timelineOut } = await run(process.execPath, [cli, "timeline", cue], { cwd: repo, encoding: "utf8" });
  assert.deepEqual(JSON.parse(timelineOut), [{ label: "中国人", start: 1, end: 2, duration: 1 }]);

  const text = "今日はいい天気ですね。";
  const dictionaryPath = path.join(tempDir, "cli-dictionary.json");
  await writeFile(
    dictionaryPath,
    JSON.stringify({
      version: 1,
      title: "CLI 测试词典",
      source: "ja",
      target: "zh",
      words: [
        { surface: "今日", kana: "きょう", romaji: "kyō", accent: 1, ruby: "distributed", chinese: "今天" },
        { surface: "いい", kana: "いい", accent: 1 },
        { surface: "天気", kana: "てんき", accent: 2, ruby: "distributed" },
      ],
      sentences: [],
    }),
    "utf8",
  );
  const { stdout: customOut } = await run(
    process.execPath,
    [cli, "lookup", text, "--dict", dictionaryPath],
    { cwd: repo, encoding: "utf8" },
  );
  const custom = JSON.parse(customOut);
  assert.equal(custom.chunks[0].accent, 1, "lookup 读取自定义词典的声调");
  assert.equal(custom.chunks[0].tone, "100");
  assert.equal(custom.chunks[0].chinese, "今天");

  const customPng = path.join(tempDir, "cli-custom.png");
  const padding = 32;
  await run(
    process.execPath,
    [
      cli,
      "render",
      text,
      "--tone",
      "line",
      "--tone-color",
      "red",
      "--scale",
      "1",
      "--backend",
      "canvas2d",
      "--dict",
      dictionaryPath,
      "--out",
      customPng,
    ],
    { cwd: repo, encoding: "utf8" },
  );
  const cliLayout = layoutRubyText(text, measure, {
    fontSize: 36,
    toneMode: "line",
    toneColor: "red",
    rubyMode: "auto",
    showRomaji: true,
    showRuby: true,
    writingMode: "horizontal-tb",
    x: padding,
    y: padding,
  });
  const cliWidth = Math.ceil(cliLayout.width + padding * 2);
  const cliHeight = Math.ceil(cliLayout.height + padding * 2);
  const baselineCliPng = await renderToPng(
    {
      width: cliWidth,
      height: cliHeight,
      primitives: [
        { type: "rect", x: 0, y: 0, w: cliWidth, h: cliHeight, fill: "#fbf8f4" },
        ...cliLayout.primitives,
      ],
      hitboxes: cliLayout.hitboxes,
      meta: { title: text },
    },
    { backend: "canvas2d", scale: 1 },
  );
  const customBuffer = await readFile(customPng);
  assert.equal(customBuffer[0], 0x89, "传入词典时可渲染 PNG");
  assert.equal(customBuffer.equals(baselineCliPng), false, "自定义词典会影响渲染结果");
});

test("package metadata and bundled assets are present", async () => {
  const nodeApi = await import("../dist/node.js");
  assert.equal("initJapaneseDictionaryNode" in nodeApi, false, "Node 入口不暴露重复初始化接口");
  const pkg = JSON.parse(await readFile(path.join(repo, "package.json"), "utf8"));
  assert.equal(pkg.name, "@jyostudio/nihongo-typeset");
  assert.ok(pkg.exports["."], "核心导出入口");
  assert.ok(pkg.exports["./web"], "Web 导出入口");
  assert.ok(pkg.exports["./elements"], "elements 导出入口");
  assert.ok(pkg.exports["./node"], "node 导出入口");
  assert.ok(existsSync(path.join(repo, "dist/index.js")));
  assert.ok(existsSync(path.join(repo, "dist/web.js")));
  assert.ok(existsSync(path.join(repo, "dist/elements.js")));
  assert.ok(existsSync(path.join(repo, "dist/node.js")));
  assert.ok(existsSync(path.join(repo, "dist/ipadic-data.js")), "IPADIC 以内嵌 JS 模块随包分发");
  assert.ok(existsSync(path.join(repo, "dist/pitch-data.js")), "音调数据以内嵌 JS 模块随包分发");
  assert.equal(existsSync(path.join(repo, "assets/fonts")), false, "不再携带字体文件");
  assert.ok(existsSync(path.join(repo, "src/language/ipadic-data.js")), "源码分发携带 IPADIC 数据模块");
  assert.ok(existsSync(path.join(repo, "src/language/pitch-data.js")), "源码分发携带音调数据模块");
  assert.ok(existsSync(path.join(repo, "src/language/extra-lexicon.ts")), "源码分发携带现代词补充表");
  assert.equal(pkg.exports["./ipadic/*"], undefined, "调用方不再需要自行部署 IPADIC 文件");
  assert.ok(pkg.files.includes("assets/ipadic/LICENSE-2.0.txt"), "保留 IPADIC 许可文件");
  assert.ok(pkg.files.includes("assets/ipadic/NOTICE.md"), "保留 IPADIC NOTICE");
  assert.ok(pkg.files.includes("assets/pitch"), "随包发布音调数据许可文件");
  assert.ok(existsSync(path.join(repo, "assets/pitch/NOTICE.md")));
  assert.ok(existsSync(path.join(repo, "assets/pitch/UNIDIC-BSD.txt")));
  assert.ok(existsSync(path.join(repo, "assets/pitch/NAIST-JDIC-COPYING.txt")));
  assert.ok(existsSync(path.join(repo, "assets/pitch/KANJIUM-LICENSE.txt")));
  assert.ok(existsSync(path.join(repo, "assets/pitch/TDMELODIC-LICENSE.txt")));
  assert.ok(existsSync(path.join(repo, "assets/pitch/PREDICTED.tsv")));
  assert.equal(pkg.files.includes("assets/fonts"), false, "npm 包不再包含字体目录");
});
