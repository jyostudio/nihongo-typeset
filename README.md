# NIHONGO TYPESET · 日语排版

为日语文本添加假名、Hepburn 罗马音和音调标记，支持横排与竖排。浏览器可使用 `<jyo-nihongo>` 或 Canvas，Node.js 可导出 PNG、SVG。

## 安装

```bash
npm install @jyostudio/nihongo-typeset
```

使用 ES Modules。Node.js 需要 20 或以上版本；浏览器需要支持 ES2022、顶层 `await` 和 `DecompressionStream`，使用 Vite 等工具打包时请将构建目标设为 `es2022` 或更新版本。

## 网页中显示日语

在前端入口导入组件：

```ts
import "@jyostudio/nihongo-typeset/elements";
```

正文直接写在标签内，用 CSS 控制宽度和字体：

```html
<style>
  jyo-nihongo {
    width: 100%;
    max-width: 480px;
    font-family: "Yu Gothic", "Hiragino Sans", "Noto Sans JP", sans-serif;
    font-size: 30px;
  }
</style>

<jyo-nihongo tone-mode="line" tone-color="red">今日はいい天気ですね。</jyo-nihongo>
```

组件会随容器宽度自动换行；修改 `textContent` 会重新排版。正文字号支持 CSS 继承，字号改变时会自动重新排版，并同步调整假名和罗马音。默认显示假名与罗马音，不显示音调。用 `show-romaji="false"` 或 `show-ruby="false"` 关闭对应标注。

竖排时，用 CSS `max-height` 约束每列的内容高度。列从右向左排列，超出宽度时可横向滚动：

```html
<jyo-nihongo
  writing-mode="vertical-rl"
  style="max-height: 380px"
  tone-mode="simple"
  show-romaji="false"
>朝の「静かな光」の中で、小さな花が咲いていました。</jyo-nihongo>
```

### 常用选项

Web 组件的正文字号通过 CSS `font-size` 设置，不使用同名组件属性或 `.options.fontSize`；Node 布局函数继续使用 `fontSize`。假名字号自动取正文字号的 0.48 倍，罗马音字号取 0.4 倍，四舍五入到 0.1px，两者最小均为 8px，不提供独立字号选项。例如，正文字号为 30px 时，假名为 14.4px，罗马音为 12px。

| Web 组件属性 / CSS | Node 函数选项 | 用途 |
| --- | --- | --- |
| CSS `font-size` | `fontSize` | 正文字号；Node 单位为 px |
| `show-ruby` | `showRuby` | 显示假名，默认 `true` |
| `show-romaji` | `showRomaji` | 显示罗马音，默认 `true` |
| `ruby-mode` | `rubyMode` | `auto` 自动选择、`center` 居中、`distributed` 均布、`aligned` 按分段对齐 |
| `tone-mode` | `toneMode` | `none` 关闭、`line` 高低连线、`simple` 升降简标、`number` 词调圈号 |
| `tone-color` | `toneColor` | `red`、`black`、`blue` 或十六进制、RGB、HSL 颜色 |
| `writing-mode` | `writingMode` | `horizontal-tb` 横排、`vertical-rl` 竖排 |
| CSS `max-height` | — | Web 竖排单列内容高度约束 |

组件属性使用连字符写法，`.options` 和 Node 函数选项使用驼峰写法；字号与高度按上表单独配置。自定义词典通过组件的 `.options = { dictionary }` 传入；已标注的 `AnalyzedChunk[]` 可赋给 `.chunks`。Node／核心布局选项见 [RubyTextOptions](src/types.ts)，组件的 `.options` 使用不含 `fontSize` 的 `WebRubyTextOptions`。

### 从旧属性迁移

- 删除 `kana-font-size` / `kanaFontSize` 和 `romaji-font-size` / `romajiFontSize`：Web 与 Node 均自动计算注音字号。
- Web 的 `font-size="30"` 或 `.options = { fontSize: 30 }` 改为 CSS `font-size: 30px`；Node 的 `{ fontSize: 30 }` 保留。
- 删除组件的 `max-height="380"` 或 `.options.maxHeight`，改用 CSS `max-height: 380px`。这是标准 CSS 属性，不是组件属性。
- Node 不再接受 `maxHeight`，命令行不再支持 `--max-height`。需要指定竖排分列位置时，在文本中插入换行符。

旧的组件属性和 JS 字号／高度选项不会覆盖 CSS 或自动字号规则；请移除这些旧配置。

## 分析文本

只需要读音或分词结果时，调用 `analyze()`：

```ts
import { analyze } from "@jyostudio/nihongo-typeset";

const result = analyze("今日はいい天気ですね。");
console.log(result.kana);         // きょうはいいてんきですね。
console.log(result.romaji);       // kyō wa ī tenki desu ne.
console.log(result.chunks);       // 逐词读音、音调、词性与注音分段
console.log(result.unknownKanji); // 无法确定读音的汉字
```

### 补充读音、音调与释义

专名、新词或需要纠正的读音可以用自定义词典覆盖。中文释义也由调用方提供：

```ts
import { analyze, type DictionaryData } from "@jyostudio/nihongo-typeset";

const dictionary: DictionaryData = {
  version: 1,
  words: [
    { surface: "初音ミク", kana: "はつねみく", accent: 0, chinese: "初音未来" },
  ],
  sentences: [],
};

const result = analyze("初音ミクの曲を聞く。", dictionary);
console.log(result.chunks.find((chunk) => chunk.base === "初音ミク")?.chinese);
```

- `accent: 0` 表示平板型，`accent: N` 表示第 N 拍后下降；省略时使用可匹配的内置音调。
- 需要精确指定汉字与假名的对应关系时，给词条添加 `segments: [{ base: "…", kana: "…" }]`。
- `sentences` 可提供整句的 `kana`、`romaji`、`chinese`；需要控制逐词标注时再提供 `tokens`。
- 排版时将同一词典传入 `{ dictionary }`。类型定义见 [DictionaryData](src/types.ts)。

## Node.js 导出 PNG

```ts
import { layoutRubyText } from "@jyostudio/nihongo-typeset";
import { createNodeMeasure, renderToPng } from "@jyostudio/nihongo-typeset/node";

const layout = layoutRubyText("今日はいい天気ですね。", createNodeMeasure(), {
  fontSize: 30,
  toneMode: "line",
  toneColor: "red",
});

await renderToPng(
  { ...layout, meta: {} },
  { scale: 2, output: "out/text.png" },
);
```

`renderToPng()` 返回 PNG Buffer；指定 `output` 时同时写入文件并创建父目录。Node 的正文字号使用 `fontSize`，注音字号自动跟随正文。竖排可在布局选项中设置 `writingMode: "vertical-rl"`，列高按内容自动确定，文本中的换行符会开始左侧下一列。

`layoutRubyText()` 横排按完整内容确定尺寸，支持显式换行符，但不按指定宽度自动换行。网页自适应文本用组件；固定宽度的文章用 `layoutArticle()`。

### 固定宽度文章

```ts
import { layoutArticle } from "@jyostudio/nihongo-typeset";
import { createNodeMeasure, renderToPng } from "@jyostudio/nihongo-typeset/node";

const scene = layoutArticle(
  {
    title: "朝の公園",
    sections: [
      { heading: "朝の時間", paragraphs: ["今日はいい天気ですね。私は公園を歩きました。"] },
    ],
  },
  createNodeMeasure(),
  { width: 1080, toneMode: "line", toneColor: "red" },
);

await renderToPng(scene, { scale: 2, output: "out/article.png" });
```

`layoutArticle()` 支持标题、导语、小节和段落，仅支持横排。

## 浏览器 Canvas 与 SVG

```ts
import { layoutRubyText, type Scene } from "@jyostudio/nihongo-typeset";
import {
  createBrowserMeasure,
  ensureWebFontsReady,
  renderCanvas2D,
} from "@jyostudio/nihongo-typeset/web";

await ensureWebFontsReady();
const layout = layoutRubyText("今日はいい天気ですね。", createBrowserMeasure(), {
  toneMode: "line",
});
const scene: Scene = { ...layout, meta: {} };
const canvas = document.createElement("canvas");
renderCanvas2D(canvas, scene);
canvas.style.width = `${scene.width}px`;
canvas.style.height = `${scene.height}px`;
document.body.append(canvas);
```

同一份 `Scene` 可交给不同渲染器：

| 输出 | 入口与函数 |
| --- | --- |
| 浏览器 Canvas2D | `/web` → `renderCanvas2D()` |
| 浏览器 WebGL / WebGPU | `/web` → `renderWebGL()` / `await renderWebGPU()` |
| Node PNG | `/node` → `renderToPng()`，`backend` 可选 `canvas2d`（默认）、`png`、`webgl`、`webgpu` |
| SVG 字符串 | 主入口 → `sceneToSvgString()` |

Node 的 WebGL、WebGPU 分别依赖可选包 `gl`、`webgpu`，还需要可用的图形环境。浏览器 WebGPU 需要安全上下文和可用适配器；GPU 渲染失败时不会自动切换后端。WebGL / WebGPU 在 2D 栅格化之后合成，不提供逐字 GPU 排版加速。

## 命令行

安装后可通过 `npx nihongo-render` 调用：

```bash
npx nihongo-render render "今日はいい天気ですね。" --font-size 30 --out out/text.png
npx nihongo-render render "朝の公園を歩く。" --writing-mode vertical-rl --out out/vertical.png
npx nihongo-render lookup "今日はいい天気ですね。"
npx nihongo-render help
```

`render` 和 `lookup` 均可用 `--dict ./my-dictionary.json` 读取自定义词典。`lookup` 输出 JSON；渲染选项见 `help`。

## 使用边界

- 内置 IPADIC 读音、音调与少量现代词补充；不保证任意专名、新词或上下文中的多音词分析正确。缺少读音的汉字通过 `unknownKanji` 报告，没有音调数据时不画音调标记。
- 部分音调来自模型预测，未逐条人工复核；词调和组合规则不能替代真人的整句语调。来源见 [数据说明](assets/pitch/NOTICE.md)，预测条目见 [预测清单](assets/pitch/PREDICTED.tsv)。
- 字体需覆盖日文。浏览器使用 CSS 字体，Node 使用系统已安装字体，可通过 `/node` 的 `listNodeFonts()` 查看；本包不提供字体。
- 换行规则不是完整的 Unicode 行分割实现。

## 本地开发

```bash
npm ci
npm run build
npm run demo          # http://127.0.0.1:4173
npm run demo:build    # 构建演示页面
npm run check         # 类型检查、构建、测试
```

单独运行 `npm test` 前需先构建。演示源码位于 [demo](demo/)，测试位于 [tests](tests/)。

## 许可

程序代码采用 [MIT License](LICENSE)。IPADIC 的许可见 [LICENSE-2.0](assets/ipadic/LICENSE-2.0.txt) 和 [NOTICE](assets/ipadic/NOTICE.md)。音调与补充词数据包含 BSD 和 CC BY-SA 4.0 来源，相关衍生数据按 CC BY-SA 4.0 提供；详见 [数据来源与许可](assets/pitch/NOTICE.md)。
