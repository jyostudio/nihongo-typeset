import path from "node:path";
import { readFile } from "node:fs/promises";
import { analyze } from "./language/analyzer";
import { parseSoundTimeline } from "./language/timeline";
import { layoutRubyText } from "./layout/ruby";
import { createNodeMeasure, renderToPng } from "./node";
import type { DictionaryData, RubyMode, Scene, ToneColor, ToneMode, WritingMode } from "./types";
import type { NodeBackend } from "./node";

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

/**
 * 解析命令行参数，支持 `--key value`、`--key=value`、布尔开关与短选项映射。
 *
 * @param argv 不含 Node 可执行文件与脚本路径的参数列表。
 * @returns 解析出的命令名、位置参数与选项映射。
 * @throws 当选项缺少参数值或出现未知短选项时抛出错误。
 */
function parseArgs(argv: string[]): ParsedArgs {
  const args = [...argv];
  let command = "help";
  if (args.length > 0 && !args[0]!.startsWith("-")) {
    command = args.shift()!;
  }
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const valueFlags = new Set([
    "out",
    "backend",
    "scale",
    "font",
    "font-family",
    "font-size",
    "tone",
    "tone-color",
    "ruby",
    "text",
    "dict",
    "width",
    "writing-mode",
    "timeline",
  ]);
  while (args.length > 0) {
    const arg = args.shift()!;
    if (arg === "--") {
      positionals.push(...args);
      break;
    }
    if (arg.startsWith("--")) {
      const body = arg.slice(2);
      if (body.includes("=")) {
        const index = body.indexOf("=");
        flags[body.slice(0, index)] = body.slice(index + 1);
        continue;
      }
      if (valueFlags.has(body)) {
        const value = args.shift();
        if (value === undefined) throw new Error(`选项 --${body} 缺少参数值`);
        flags[body] = value;
      } else {
        flags[body] = true;
      }
    } else if (arg.startsWith("-") && arg.length > 1) {
      const shortMap: Record<string, string> = {
        o: "out",
        b: "backend",
        s: "scale",
        f: "font",
        t: "text",
      };
      const key = shortMap[arg.slice(1)];
      if (key && valueFlags.has(key)) {
        const value = args.shift();
        if (value === undefined) throw new Error(`选项 ${arg} 缺少参数值`);
        flags[key] = value;
      } else {
        throw new Error(`未知选项：${arg}`);
      }
    } else {
      positionals.push(arg);
    }
  }
  return { command, positionals, flags };
}

/**
 * 读取字符串类型的选项值。
 *
 * @param flags 已解析的选项映射。
 * @param key 选项名称。
 * @returns 选项值为字符串时返回该字符串，否则返回 `undefined`。
 */
function flagString(flags: Record<string, string | boolean>, key: string): string | undefined {
  const value = flags[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * 读取布尔类型的选项值。
 *
 * @param flags 已解析的选项映射。
 * @param key 选项名称。
 * @returns 选项为 `true`、`"true"` 或 `"1"` 时返回 `true`，否则返回 `false`。
 */
function flagBool(flags: Record<string, string | boolean>, key: string): boolean {
  return flags[key] === true || flags[key] === "true" || flags[key] === "1";
}

/**
 * 将音调模式或别名规范化为受支持的音调模式。
 *
 * @param value 原始音调模式参数。
 * @returns 对应的音调模式；省略时默认为 `simple`。
 * @throws 当音调模式无法识别时抛出错误。
 */
function normalizeTone(value: string | undefined): ToneMode {
  if (!value) return "simple";
  const map: Record<string, ToneMode> = {
    none: "none",
    off: "none",
    line: "line",
    fold: "line",
    simple: "simple",
    number: "number",
  };
  const normalized = map[value.trim().toLowerCase()];
  if (!normalized) throw new Error(`未知音调模式 "${value}"。可选值为 none、line、simple 或 number。`);
  return normalized;
}

/**
 * 将注音模式规范化为受支持的注音模式。
 *
 * @param value 原始注音模式参数。
 * @returns 对应的注音模式；省略时默认为 `auto`。
 * @throws 当注音模式无法识别时抛出错误。
 */
function normalizeRuby(value: string | undefined): RubyMode {
  if (!value) return "auto";
  const normalized = value.trim().toLowerCase();
  if (normalized === "auto" || normalized === "center" || normalized === "distributed" || normalized === "aligned") {
    return normalized;
  }
  throw new Error(`未知注音模式 "${value}"。可选值为 auto、center、distributed 或 aligned。`);
}

/**
 * 将书写方向或别名规范化为受支持的书写方向。
 *
 * @param value 原始书写方向参数。
 * @returns 对应的书写方向；省略时默认横排。
 * @throws 当书写方向无法识别时抛出错误。
 */
function normalizeWritingMode(value: string | undefined): WritingMode {
  if (!value) return "horizontal-tb";
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "horizontal" ||
    normalized === "horizontal-tb" ||
    normalized === "横排" ||
    normalized === "横書き"
  ) {
    return "horizontal-tb";
  }
  if (
    normalized === "vertical" ||
    normalized === "vertical-rl" ||
    normalized === "竖排" ||
    normalized === "縦書き"
  ) {
    return "vertical-rl";
  }
  throw new Error(`未知书写方向 "${value}"。可选值为 horizontal-tb 或 vertical-rl。`);
}

/**
 * 将后端名称或别名规范化为 Node 渲染后端。
 *
 * @param value 原始后端参数。
 * @returns 对应的 Node 渲染后端；省略时默认为 `canvas2d`。
 * @throws 当后端名称无法识别时抛出错误。
 */
function normalizeBackend(value: string | undefined): NodeBackend {
  const normalized = (value ?? "canvas2d").trim().toLowerCase();
  if (normalized === "canvas2d" || normalized === "canvas") return "canvas2d";
  if (normalized === "png" || normalized === "native") return "png";
  if (normalized === "webgl") return "webgl";
  if (normalized === "webgpu") return "webgpu";
  throw new Error(`未知后端 "${value}"。可选值为 canvas2d、png、webgl 或 webgpu。`);
}

const HELP = `@jyostudio/nihongo-typeset 命令行工具

用法
  nihongo-render render <japanese text> [options]
  nihongo-render lookup <japanese text> [--dict <json>]
  nihongo-render timeline <cue-file.txt>
  nihongo-render help

渲染选项
  --out <path>            PNG 输出路径（默认：artifacts/text.png）
  --backend <backend>     canvas2d | png | webgl | webgpu（默认：canvas2d）
  --scale <number>        光栅缩放倍数（默认：2）
  --tone <mode>           none | line | simple | number（默认：simple）
  --tone-color <value>    red | black | blue | #rrggbb（默认：black）
  --ruby <mode>           auto | center | distributed | aligned
  --font-family <name>    指定系统字体族或 CSS 字体栈
  --font-size <number>    正文字号（默认：36）
  --writing-mode <mode>   horizontal-tb | vertical-rl（默认：horizontal-tb）
  --dict <json>           自定义词典 JSON，可补充读音、声调、释义与整句映射
  --text <japanese>       待渲染文本；与位置参数等效
  --no-romaji             隐藏罗马字辅助行
  --no-ruby               隐藏假名注音
  --debug-boxes           勾勒注音框

查询与时间轴选项
  --dict <json>           lookup 使用的自定义词典 JSON
  lookup 始终输出 JSON，包含假名、罗马字、未知汉字与逐块结果。
  timeline 读取 cue 文件并输出解析后的 JSON。

示例
  nihongo-render render "今日はいい天気ですね。" --out out/text.png
  nihongo-render render "今日はいい天気ですね。" --dict ./my-dictionary.json --tone line --tone-color red --out out/text.png
  nihongo-render render "朝の「静かな光」の中で、古い家の窓に小さな花が並んでいました。" --writing-mode vertical-rl --out out/vertical.png
  nihongo-render lookup "今日はいい天気ですね。" --dict ./my-dictionary.json
`;

/**
 * 将以字节为单位的大小格式化为易读的 KB 或 MB 文本。
 *
 * @param bytes 字节数。
 * @returns 保留两位小数的 MB 或保留一位小数的 KB 字符串。
 */
function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * 执行 `render` 命令：排版任意日文文本并输出 PNG 文件。
 *
 * @param parsed 已解析的命令行参数。
 * @returns 渲染成功时返回退出码 `0`。
 * @throws 当待渲染文本缺失、参数无效，或字体注册、布局及渲染失败时抛出错误。
 */
async function handleRender(parsed: ParsedArgs): Promise<number> {
  const { flags } = parsed;
  if (flagString(flags, "width") !== undefined) {
    throw new Error("render 不再支持 --width：画布尺寸会根据传入内容自动确定。");
  }
  if (flags["max-height"] !== undefined) {
    throw new Error("render 不再支持 --max-height：画布尺寸会根据传入内容自动确定。");
  }
  if (flagString(flags, "font") !== undefined) {
    throw new Error("render 不再支持 --font：请通过 --font-family 指定系统已安装字体或字体栈。");
  }
  const text = parsed.positionals.length > 0 ? parsed.positionals.join(" ") : flagString(flags, "text");
  if (!text) throw new Error('render 需要提供日文文本，例如：nihongo-render render "今日はいい天気ですね。"');
  const backend = normalizeBackend(flagString(flags, "backend"));
  const scaleRaw = flagString(flags, "scale");
  const scale = scaleRaw !== undefined ? Number(scaleRaw) : 2;
  if (!(scale > 0) || !Number.isFinite(scale)) throw new Error(`无效的 --scale 值：${scaleRaw}`);

  const padding = 32;
  const fontSizeRaw = flagString(flags, "font-size");
  const fontSize = fontSizeRaw !== undefined ? Number(fontSizeRaw) : 36;
  if (!(fontSize > 0) || !Number.isFinite(fontSize)) {
    throw new Error(`无效的 --font-size 值：${fontSizeRaw}`);
  }

  const fontFamilyInput = flagString(flags, "font-family");
  const dictionary = await loadDictionaryFlag(flags);
  const toneMode = normalizeTone(flagString(flags, "tone"));
  const toneColor = (flagString(flags, "tone-color") ?? "black") as ToneColor;
  const rubyMode = normalizeRuby(flagString(flags, "ruby"));
  const writingMode = normalizeWritingMode(flagString(flags, "writing-mode"));
  const fontFamily = fontFamilyInput;

  const layout = layoutRubyText(text, createNodeMeasure(), {
    ...(fontFamily
      ? { fontFamily, kanaFontFamily: fontFamily, romajiFontFamily: fontFamily }
      : {}),
    fontSize,
    toneMode,
    toneColor,
    rubyMode,
    showRomaji: !flagBool(flags, "no-romaji"),
    showRuby: !flagBool(flags, "no-ruby"),
    debugBoxes: flagBool(flags, "debug-boxes"),
    writingMode,
    wrap: true,
    x: padding,
    y: padding,
    ...(dictionary ? { dictionary } : {}),
  });
  // 画布尺寸由排版结果自动决定，完整容纳全部内容并保留四周留白。
  const sceneWidth = Math.ceil(layout.width + padding * 2);
  const sceneHeight = Math.ceil(layout.height + padding * 2);
  const scene: Scene = {
    width: Math.ceil(sceneWidth),
    height: sceneHeight,
    primitives: [
      { type: "rect", x: 0, y: 0, w: Math.ceil(sceneWidth), h: sceneHeight, fill: "#fbf8f4" },
      ...layout.primitives,
    ],
    hitboxes: layout.hitboxes,
    meta: { title: text },
  };
  const output = path.resolve(flagString(flags, "out") ?? "artifacts/text.png");
  const started = Date.now();
  const buffer = await renderToPng(scene, { backend, scale, output });
  console.log(
    `✓ ${backend.padEnd(7)} ${Math.round(scene.width * scale)}×${Math.round(scene.height * scale)}px  ${formatBytes(buffer.length)}  ${Date.now() - started}ms  → ${output}`,
  );
  return 0;
}

/**
 * 在指定 `--dict` 时读取并解析自定义词典 JSON 文件。
 *
 * @param flags 已解析的选项映射。
 * @returns 解析出的词典数据；未指定 `--dict` 时返回 `undefined`。
 * @throws 当词典文件读取失败、JSON 无效或缺少必要数组时抛出错误。
 */
async function loadDictionaryFlag(flags: Record<string, string | boolean>): Promise<DictionaryData | undefined> {
  const dictPath = flagString(flags, "dict");
  if (!dictPath) return undefined;
  let raw: string;
  try {
    raw = await readFile(path.resolve(dictPath), "utf8");
  } catch (error) {
    throw new Error(`无法读取词典文件 "${dictPath}"：${error instanceof Error ? error.message : String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`词典文件 "${dictPath}" 不是有效的 JSON：${error instanceof Error ? error.message : String(error)}`);
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !Array.isArray((parsed as { words?: unknown }).words) ||
    !Array.isArray((parsed as { sentences?: unknown }).sentences)
  ) {
    throw new Error(`词典文件 "${dictPath}" 格式无效：需要包含 words 与 sentences 数组。`);
  }
  return parsed as DictionaryData;
}

/**
 * 执行 `lookup` 命令：分析日文文本并以 JSON 输出假名、罗马字与分词结果。
 *
 * @param parsed 已解析的命令行参数。
 * @returns 输出成功时返回退出码 `0`。
 * @throws 当缺少待分析文本、自定义词典加载失败或文本分析失败时抛出错误。
 */
async function handleLookup(parsed: ParsedArgs): Promise<number> {
  const text = parsed.positionals.length > 0 ? parsed.positionals.join(" ") : flagString(parsed.flags, "text");
  if (!text) throw new Error("lookup 需要提供日文文本，例如：nihongo-render lookup \"今日はいい天気ですね。\"");
  const dictionary = await loadDictionaryFlag(parsed.flags);
  const analyzed = analyze(text, { dictionary });
  const output = {
    text: analyzed.text,
    kana: analyzed.kana,
    romaji: analyzed.romaji,
    source: analyzed.source,
    unknownKanji: analyzed.unknownKanji,
    chunks: analyzed.chunks
      .filter((chunk) => chunk.source !== "space" && chunk.source !== "newline")
      .map((chunk) => ({
        base: chunk.base,
        kana: chunk.kana ?? (chunk.source === "kana" ? chunk.base : undefined),
        romaji: chunk.romaji,
        rubyMode: chunk.rubyMode,
        accent: chunk.pitch?.accent,
        tone: chunk.pitch ? [...chunk.pitch.moras, chunk.pitch.particle].join("") : chunk.tone,
        pos: chunk.pos,
        chinese: chunk.chinese,
      })),
  };
  console.log(JSON.stringify(output, null, 2));
  return 0;
}

/**
 * 执行 `timeline` 命令：读取 cue 文件并将解析结果以 JSON 输出。
 *
 * @param parsed 已解析的命令行参数。
 * @returns 输出成功时返回退出码 `0`。
 * @throws 当缺少 cue 文件路径、文件读取失败或时间轴解析失败时抛出错误。
 */
async function handleTimeline(parsed: ParsedArgs): Promise<number> {
  const file = parsed.positionals[0] ?? flagString(parsed.flags, "timeline");
  if (!file) throw new Error("timeline 需要提供 cue 文件路径，例如：nihongo-render timeline words.txt");
  const text = await readFile(path.resolve(file), "utf8");
  const entries = parseSoundTimeline(text);
  console.log(JSON.stringify(entries, null, 2));
  return 0;
}

/**
 * CLI 入口：分发 help、render、lookup、timeline 等命令。
 *
 * @returns 命令执行成功时对应的退出码。
 * @throws 当命令未知或子命令执行失败时抛出错误。
 */
async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.command === "help" || parsed.command === "--help" || parsed.command === "-h" || flagBool(parsed.flags, "help")) {
    console.log(HELP);
    return 0;
  }
  if (parsed.command === "render") return handleRender(parsed);
  if (parsed.command === "lookup") return handleLookup(parsed);
  if (parsed.command === "timeline" || parsed.command === "sounds") return handleTimeline(parsed);
  throw new Error(`未知命令 "${parsed.command}"。请运行 "nihongo-render help"。`);
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(`错误：${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
