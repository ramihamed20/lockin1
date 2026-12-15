import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { inlineBrandMotion } from "./brand-motion.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const html = inlineBrandMotion(read("../brand-motion/preview.html"))
  .replace("<!-- preview:styles -->", () => `<style>\n${read("../public/startup.css")}\n${read("../brand-motion/preview.css")}\n</style>`)
  .replace("<!-- preview:script -->", () => `<script>\n${read("../brand-motion/preview.js")}\n</script>`);

const output = resolve(process.argv[2] || "Lock-in-Motion-Preview.html");
writeFileSync(output, html);
console.log(output);
