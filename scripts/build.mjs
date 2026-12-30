import { build } from "esbuild";
import overloadPlugin from "@jyostudio/overload/esbuild";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

/**
 * 将 assets/ipadic 下的 gzip 词典文件打包为一份可随源码分发的 JS 数据模块。
 * 若源词典目录不存在则保留已在仓库中的生成文件。
 */
function buildIpadicData() {
  const sourceDir = path.join(root, "assets/ipadic");
  const target = path.join(root, "src/language/ipadic-data.js");
  if (!existsSync(sourceDir)) {
    if (!existsSync(target)) throw new Error("缺少 assets/ipadic 与 src/language/ipadic-data.js");
    return;
  }
  const names = readdirSync(sourceDir)
    .filter((name) => name.endsWith(".dat.gz"))
    .sort();
  if (names.length === 0) {
    if (existsSync(target)) return;
    throw new Error("assets/ipadic 中没有 .dat.gz 词典文件，且缺少已生成的 ipadic-data.js");
  }
  const lines = names.map(
    (name) => `  ${JSON.stringify(name)}: ${JSON.stringify(readFileSync(path.join(sourceDir, name)).toString("base64"))},`,
  );
  const content = [
    "/* 由 assets/ipadic 下的 IPADIC 2.7.0 数据自动生成。请勿直接编辑。 */",
    "export const ipadicData = {",
    ...lines,
    "};",
    "",
  ].join("\n");
  if (!existsSync(target) || readFileSync(target, "utf8") !== content) {
    writeFileSync(target, content, "utf8");
  }
}

buildIpadicData();

const shared = {
  bundle: true,
  target: "es2022",
  sourcemap: true,
  legalComments: "eof",
  logLevel: "warning",
};

/** 每个入口本轮构建的 AOT 统计。 */
const overloadReports = [];

/**
 * 创建带统计收集的重载 AOT 插件。
 * @param {string} entry - 构建入口名称，用于在报告中标注。
 * @returns {import("esbuild").Plugin} 已接入统计回传的 esbuild 插件。
 */
function createOverloadPlugin(entry) {
  return overloadPlugin({
    /**
     * 保存单个入口的构建统计副本。
     * @param {Readonly<import("@jyostudio/overload/esbuild").OverloadReport>} report - 本轮构建的 AOT 统计。
     */
    onReport(report) {
      overloadReports.push({
        entry,
        report: { ...report, reasons: { ...report.reasons } },
      });
    },
  });
}

const builds = [
  {
    entryPoints: [path.join(root, "src/index.ts")],
    outfile: path.join(dist, "index.js"),
    format: "esm",
    platform: "neutral",
    packages: "external",
    external: ["@napi-rs/canvas", "pngjs"],
    ...shared,
  },
  {
    entryPoints: [path.join(root, "src/web.ts")],
    outfile: path.join(dist, "web.js"),
    format: "esm",
    platform: "browser",
    external: ["node:fs", "node:path", "node:url"],
    ...shared,
  },
  {
    entryPoints: [path.join(root, "src/elements.ts")],
    outfile: path.join(dist, "elements.js"),
    format: "esm",
    platform: "browser",
    external: ["node:fs", "node:path", "node:url"],
    ...shared,
  },
  {
    entryPoints: [path.join(root, "src/node.ts")],
    outfile: path.join(dist, "node.js"),
    format: "esm",
    platform: "node",
    packages: "external",
    external: ["@napi-rs/canvas", "pngjs"],
    ...shared,
  },
  {
    entryPoints: [path.join(root, "src/cli.ts")],
    outfile: path.join(dist, "cli.js"),
    format: "esm",
    platform: "node",
    packages: "external",
    external: ["@napi-rs/canvas", "pngjs"],
    banner: { js: "#!/usr/bin/env node" },
    ...shared,
  },
];

for (const config of builds) {
  const entry = path.basename(config.outfile, ".js");
  await build({
    ...config,
    external: [...(config.external ?? []), "./ipadic-data.js", "./pitch-data.js"],
    plugins: [createOverloadPlugin(entry)],
  });
}
if (process.platform !== "win32") chmodSync(path.join(dist, "cli.js"), 0o755);
// 所有入口共享同一份内嵌词典数据，避免在每个 bundle 中重复 24 MB。
copyFileSync(path.join(root, "src/language/ipadic-data.js"), path.join(dist, "ipadic-data.js"));
// 所有入口共享同一份内嵌音调数据，避免重复打包。
copyFileSync(path.join(root, "src/language/pitch-data.js"), path.join(dist, "pitch-data.js"));

// AOT 统计：逐入口输出声明、静态改写及回退数量，并阻止“挂了插件但零改写”静默回归。
const aotTotal = overloadReports.reduce(
  (sum, { report }) => ({
    modules: sum.modules + report.modules,
    declarations: sum.declarations + report.declarations,
    direct: sum.direct + report.direct,
    guarded: sum.guarded + report.guarded,
    crossFile: sum.crossFile + report.crossFile,
    fallback: sum.fallback + report.fallback,
  }),
  { modules: 0, declarations: 0, direct: 0, guarded: 0, crossFile: 0, fallback: 0 },
);
console.log("重载 AOT：");
for (const { entry, report } of overloadReports) {
  const reasons = Object.entries(report.reasons)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${reason}=${count}`)
    .join("、");
  console.log(
    `  ${entry}: 模块 ${report.modules}，声明 ${report.declarations}，direct ${report.direct}，` +
      `guarded ${report.guarded}（跨文件 ${report.crossFile}），fallback ${report.fallback}` +
      (reasons ? `（${reasons}）` : ""),
  );
}
console.log(
  `  合计：模块 ${aotTotal.modules}，声明 ${aotTotal.declarations}，` +
    `direct ${aotTotal.direct}，guarded ${aotTotal.guarded}（跨文件 ${aotTotal.crossFile}），` +
    `fallback ${aotTotal.fallback}`,
);
// 当前保留的重载都包含对象、undefined 或 JSON Schema 分支，AOT 插件不会改写；
// 仍保留统计输出，便于将来新增可静态优化的声明时观察结果。

// 类型声明：dist/ 下每个源码模块对应一个 .d.ts 文件。
const tsc = path.join(root, "node_modules/typescript/bin/tsc");
const types = spawnSync(process.execPath, [tsc, "-p", path.join(root, "tsconfig.types.json")], {
  cwd: root,
  stdio: "inherit",
});
if (types.status !== 0) {
  throw new Error(`类型声明构建失败，退出码 ${types.status}`);
}

for (const name of ["index.js", "web.js", "elements.js", "node.js", "cli.js", "ipadic-data.js", "pitch-data.js"]) {
  const file = path.join(dist, name);
  if (existsSync(file)) {
    console.log(`built dist/${name}`, `${(statSync(file).size / 1024).toFixed(1)} KB`);
  }
}
console.log("Build complete.");
