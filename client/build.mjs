import { copyFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";

// --demo：サーバーなしで動くお試し版を client/dist-demo に作る（GitHub Pages 用）
const demo = process.argv.includes("--demo");
const root = import.meta.dirname;
const outdir = join(root, demo ? "dist-demo" : "dist");

await rm(outdir, { recursive: true, force: true });
await build({
  entryPoints: [join(root, "src/main.tsx")],
  outdir,
  bundle: true,
  minify: true,
  format: "esm",
  jsx: "automatic",
  target: "es2022",
  conditions: demo ? ["demo", "browser"] : ["browser"],
  loader: { ".wasm": "file" },
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});
await copyFile(join(root, "index.html"), join(outdir, "index.html"));
