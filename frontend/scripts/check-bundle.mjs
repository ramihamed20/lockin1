import { gzipSync } from "node:zlib";
import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Explicit artifact selection keeps frozen production comparisons verifiable.
const distArgument = process.argv.slice(2).find((argument) => argument.startsWith("--dist="))?.slice(7);
const dist = distArgument ? pathToFileURL(resolve(distArgument) + sep) : new URL("../dist/", import.meta.url);
const distDir = fileURLToPath(dist);
const assets = new URL("assets/", dist);
const assetDirectory = fileURLToPath(assets);
const names = await readdir(assetDirectory);
const kib = (bytes) => (bytes / 1024).toFixed(1);

// Parse the actual initial entry graph emitted into dist/index.html (including
// react-vendor and any modulepreload/stylesheet entry chunks) rather than only
// matching index-* filenames.
const indexHtml = await readFile(join(distDir, "index.html"), "utf8");
const entryHrefMatches = [
  ...indexHtml.matchAll(/(?:src|href)=["']\/?assets\/([^"']+\.(?:m?js|css))["']/g)
].map((match) => match[1]);
const entryAssets = [...new Set(entryHrefMatches)];

if (!entryAssets.length) {
  throw new Error("No hashed entry assets were found in dist/index.html.");
}

const entryRows = [];
for (const name of entryAssets) {
  const bytes = await readFile(join(assetDirectory, name));
  const type = name.endsWith(".css") ? ".css" : ".js";
  const compressed = gzipSync(bytes).byteLength;
  entryRows.push({ name, type, raw: bytes.byteLength, gzip: compressed });
  console.log(`entry ${name}: ${kib(bytes.byteLength)} KiB raw, ${kib(compressed)} KiB gzip`);
}

const entryJsRaw = entryRows.filter((row) => row.type === ".js").reduce((sum, row) => sum + row.raw, 0);
const entryJsGzip = entryRows.filter((row) => row.type === ".js").reduce((sum, row) => sum + row.gzip, 0);
const entryCssRaw = entryRows.filter((row) => row.type === ".css").reduce((sum, row) => sum + row.raw, 0);
const entryCssGzip = entryRows.filter((row) => row.type === ".css").reduce((sum, row) => sum + row.gzip, 0);

const budgets = {
  entryJsRaw: 320 * 1024,
  entryJsGzip: 115 * 1024,
  entryCssRaw: 220 * 1024,
  entryCssGzip: 42 * 1024,
  // Lean authenticated student shell (<1.65 MiB); public card/release/** assets load via runtime cache.
  precacheRaw: Math.round(1.65 * 1024 * 1024)
};

console.log(`Total entry JS: ${kib(entryJsRaw)} KiB raw (budget ${kib(budgets.entryJsRaw)} KiB), ${kib(entryJsGzip)} KiB gzip (budget ${kib(budgets.entryJsGzip)} KiB)`);
console.log(`Total entry CSS: ${kib(entryCssRaw)} KiB raw (budget ${kib(budgets.entryCssRaw)} KiB), ${kib(entryCssGzip)} KiB gzip (budget ${kib(budgets.entryCssGzip)} KiB)`);

if (entryJsRaw > budgets.entryJsRaw) {
  throw new Error(`Entry JS raw size ${kib(entryJsRaw)} KiB exceeds budget ${kib(budgets.entryJsRaw)} KiB.`);
}
if (entryJsGzip > budgets.entryJsGzip) {
  throw new Error(`Entry JS gzip size ${kib(entryJsGzip)} KiB exceeds budget ${kib(budgets.entryJsGzip)} KiB.`);
}
if (entryCssRaw > budgets.entryCssRaw) {
  throw new Error(`Entry CSS raw size ${kib(entryCssRaw)} KiB exceeds budget ${kib(budgets.entryCssRaw)} KiB.`);
}
if (entryCssGzip > budgets.entryCssGzip) {
  throw new Error(`Entry CSS gzip size ${kib(entryCssGzip)} KiB exceeds budget ${kib(budgets.entryCssGzip)} KiB.`);
}

// Parse and budget the actual Workbox precache manifest injected into dist/service-worker.js.
const swPath = join(distDir, "service-worker.js");
if (existsSync(swPath)) {
  const swCode = await readFile(swPath, "utf8");
  const manifestMatch = swCode.match(/\[\{"revision":[\s\S]*?\}\]/);
  if (!manifestMatch) {
    throw new Error("Unable to locate Workbox precache manifest in dist/service-worker.js.");
  }
  const precacheEntries = JSON.parse(manifestMatch[0]);
  let precacheBytes = 0;
  for (const entry of precacheEntries) {
    const url = typeof entry === "string" ? entry : entry?.url;
    if (!url) continue;
    const filePath = join(distDir, url);
    if (existsSync(filePath)) precacheBytes += (await stat(filePath)).size;
  }
  console.log(`Actual Workbox precache: ${precacheEntries.length} entries, ${kib(precacheBytes)} KiB raw (${(precacheBytes / 1024 / 1024).toFixed(2)} MiB, budget ${(budgets.precacheRaw / 1024 / 1024).toFixed(2)} MiB)`);
  if (precacheBytes > budgets.precacheRaw) {
    throw new Error(`Workbox precache ${kib(precacheBytes)} KiB exceeds budget ${kib(budgets.precacheRaw)} KiB.`);
  }
  const maxPrecacheEntries = 165;
  if (precacheEntries.length > maxPrecacheEntries) {
    throw new Error(`Workbox precache entry count ${precacheEntries.length} exceeds budget ${maxPrecacheEntries}.`);
  }
}

// Report the complete emitted JS/CSS inventory as well as entry chunks.
const codeAssets = names.filter((name) => /\.(?:m?js|css)$/.test(name));
const inventory = [];
for (const name of codeAssets) {
  const bytes = await readFile(join(assetDirectory, name));
  inventory.push({ name, raw: bytes.byteLength, gzip: gzipSync(bytes).byteLength });
}

// Guardrails for heavy route chunks optimized in 0.1.7.
const routeChunkBudgets = [
  { prefix: "CatalogFocusWorkspace-", ext: ".js", maxGzip: 150 * 1024 },
  { prefix: "Settings-", ext: ".js", maxGzip: 15 * 1024 }
];
for (const rule of routeChunkBudgets) {
  const match = inventory.find((row) => row.name.startsWith(rule.prefix) && row.name.endsWith(rule.ext));
  if (match && match.gzip > rule.maxGzip) {
    throw new Error(`Route chunk ${match.name} gzip size ${kib(match.gzip)} KiB exceeds budget ${kib(rule.maxGzip)} KiB.`);
  }
}

function report(label, rows) {
  const raw = rows.reduce((total, row) => total + row.raw, 0);
  const gzip = rows.reduce((total, row) => total + row.gzip, 0);
  console.log(`${label}: ${rows.length} files, ${kib(raw)} KiB raw, ${kib(gzip)} KiB gzip (per-file sum)`);
}
report("All emitted JS/CSS", inventory);
report("Combined entry assets", inventory.filter(({ name }) => entryAssets.includes(name)));
console.log("Largest JS/CSS assets by gzip:");
for (const { name, raw, gzip } of inventory.sort((a, b) => b.gzip - a.gzip).slice(0, 10)) {
  console.log(`  ${name}: ${kib(raw)} KiB raw, ${kib(gzip)} KiB gzip`);
}

// Report actual distribution files, including public art and media.
async function inventoryTree(directory, prefix = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const rows = [];
  for (const entry of entries) {
    const relative = prefix + entry.name;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) rows.push(...await inventoryTree(path, relative + "/"));
    else if (entry.isFile()) rows.push({ name: relative, raw: (await stat(path)).size });
  }
  return rows;
}
const distribution = await inventoryTree(distDir);
const totalBytes = (rows) => rows.reduce((total, row) => total + row.raw, 0);
const media = distribution.filter(({ name }) => /\.(?:png|jpe?g|webp|avif|svg|gif|mp4|webm|mp3|woff2?)$/i.test(name));
console.log(`Complete dist: ${distribution.length} files, ${kib(totalBytes(distribution))} KiB raw`);
console.log(`Images, fonts and media: ${media.length} files, ${kib(totalBytes(media))} KiB raw`);
console.log("Largest public media assets:");
for (const { name, raw } of media.sort((a, b) => b.raw - a.raw).slice(0, 15)) {
  console.log(`  ${name}: ${kib(raw)} KiB raw`);
}
