import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const readme = await readFile(path.join(root, "README.md"), "utf8");
const examples = [...readme.matchAll(/^```ts\r?\n([\s\S]*?)^```/gm)].map((match) => match[1]);
const run = promisify(execFile);

test("README 的 TypeScript 示例使用有效的公开 API，且无缺失变量", () => {
  assert.ok(examples.length > 0, "应能找到 TypeScript 示例");
  const options = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["node", "@webgpu/types"],
  };
  const virtualFiles = new Map(examples.map((code, index) => [
    path.join(root, "tests", `readme-example-${index}.mts`), code,
  ]));
  const host = ts.createCompilerHost(options);
  const originalReadFile = host.readFile;
  const originalFileExists = host.fileExists;
  host.readFile = (file) => virtualFiles.get(path.normalize(file)) ?? originalReadFile(file);
  host.fileExists = (file) => virtualFiles.has(path.normalize(file)) || originalFileExists(file);
  const program = ts.createProgram([...virtualFiles.keys()], options, host);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  assert.equal(diagnostics.length, 0, ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCanonicalFileName: (file) => file,
    getCurrentDirectory: () => root,
    getNewLine: () => "\n",
  }));
});

test("README 的 Node 示例可直接运行并生成 PNG", async () => {
  // 临时脚本位于包内以解析包自引用，输出也留在临时目录中。
  const directory = await mkdtemp(path.join(root, "tests", ".readme-"));
  try {
    for (const [index, code] of examples.entries()) {
      if (code.includes("nihongo-typeset/elements") || code.includes("nihongo-typeset/web")) continue;
      const script = path.join(directory, `example-${index}.mjs`);
      const { outputText } = ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      });
      await writeFile(script, outputText);
      await run(process.execPath, [script], { cwd: directory, timeout: 60_000 });
    }
    for (const name of ["text.png", "article.png"]) {
      const bytes = await readFile(path.join(directory, "out", name));
      assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    }
  } finally {
    // directory 是本次 mkdtemp 返回的绝对路径，仅删除本测试创建的目录。
    await rm(directory, { recursive: true, force: true });
  }
});
