import { defineConfig } from "vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(root, "..");

export default defineConfig({
  root,
  base: "/",
  resolve: {
    alias: [
      { find: "@jyostudio/nihongo-typeset/web", replacement: path.join(repo, "dist/web.js") },
      { find: "@jyostudio/nihongo-typeset/elements", replacement: path.join(repo, "dist/elements.js") },
      { find: /^@jyostudio\/nihongo-typeset$/, replacement: path.join(repo, "dist/index.js") },
    ],
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    fs: { allow: [repo] },
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
  build: {
    outDir: path.join(repo, "demo-dist"),
    emptyOutDir: true,
    target: "es2022",
  },
});
