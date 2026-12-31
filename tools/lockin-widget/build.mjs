import { build } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";

const result = await build({
  entryPoints: ["cards.jsx"], bundle: true, write: false, minify: true,
  jsx: "automatic", jsxImportSource: "preact", alias: { preact: "preact", react: "preact/compat" },
});
const template = await readFile("template.html", "utf8");
const license = await readFile("node_modules/preact/LICENSE", "utf8");
await writeFile("../../backend/apps/public_site/mcp_catalog.html",
  template.replace("<!-- bundle -->", () => `<!-- ${license} -->\n<script>${result.outputFiles[0].text}</script>`));
