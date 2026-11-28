import { gzipSync } from "node:zlib";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Explicit artifact selection keeps frozen production comparisons verifiable.
// The normal CI invocation retains its existing dist/ and unchanged budgets.
const distArgument = process.argv.slice(2).find((argument) => argument.startsWith("--dist="))?.slice(7);
const dist = distArgument ? pathToFileURL(resolve(distArgument) + sep) : new URL("../dist/", import.meta.url);
const assets = new URL("assets/", dist);
const assetDirectory = fileURLToPath(assets);
const names = await readdir(assetDirectory);
const initialAssets = names.filter((name) => /^(index-.*\.(?:js|css))$/.test(name));

if (!initialAssets.length) {
  throw new Error("No hashed entry assets were found in dist/assets.");
}

const limits = { ".js": 350 * 1024, ".css": 100 * 1024 };
for (const name of initialAssets) {
  const bytes = await readFile(join(assetDirectory, name));
  const type = name.endsWith(".js") ? ".js" : ".css";
  const compressed = gzipSync(bytes).byteLength;
  if (compressed > limits[type]) {
    throw new Error(`${name} is ${(compressed / 1024).toFixed(1)} KiB gzip; limit is ${limits[type] / 1024} KiB.`);
  }
  console.log(`${name}: ${(compressed / 1024).toFixed(1)} KiB gzip`);
}

// Report the complete emitted JS/CSS inventory as well as entry chunks.
// These are build-size indicators, not a measured network waterfall or the
// precise Workbox manifest (lazy routes may never be requested by a user).
const codeAssets = names.filter((name) => /\.(?:m?js|css)$/.test(name));
const inventory = [];
for (const name of codeAssets) {
  const bytes = await readFile(join(assetDirectory, name));
  inventory.push({ name, raw: bytes.byteLength, gzip: gzipSync(bytes).byteLength });
}
const kib = (bytes) => (bytes / 1024).toFixed(1);
function report(label, rows) {
  const raw = rows.reduce((total, row) => total + row.raw, 0);
  const gzip = rows.reduce((total, row) => total + row.gzip, 0);
  console.log(`${label}: ${rows.length} files, ${kib(raw)} KiB raw, ${kib(gzip)} KiB gzip (per-file sum)`);
}
report("All emitted JS/CSS", inventory);
report("Combined hashed entry assets", inventory.filter(({ name }) => initialAssets.includes(name)));
report("PWA asset-directory precache candidates (not actual manifest)", inventory.filter(({ name, raw }) =>
  raw <= 8 * 1024 * 1024 && !/^(?:OperationsAdmin|Moderation)-/.test(name)
));
console.log("Largest JS/CSS assets by gzip:");
for (const { name, raw, gzip } of inventory.sort((a, b) => b.gzip - a.gzip).slice(0, 10)) {
  console.log(`  ${name}: ${kib(raw)} KiB raw, ${kib(gzip)} KiB gzip`);
}


// Report actual distribution files, including public art and media, rather
// than mistaking the JS/CSS inventory for the full installed site size.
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
const distribution = await inventoryTree(fileURLToPath(dist));
const totalBytes = (rows) => rows.reduce((total, row) => total + row.raw, 0);
const media = distribution.filter(({ name }) => /\.(?:png|jpe?g|webp|avif|svg|gif|mp4|webm|mp3|woff2?)$/i.test(name));
console.log(`Complete dist: ${distribution.length} files, ${kib(totalBytes(distribution))} KiB raw`);
console.log(`Images, fonts and media: ${media.length} files, ${kib(totalBytes(media))} KiB raw`);
console.log("Largest public media assets:");
for (const { name, raw } of media.sort((a, b) => b.raw - a.raw).slice(0, 15)) {
  console.log(`  ${name}: ${kib(raw)} KiB raw`);
}
