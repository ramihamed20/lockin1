import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export const cardPages = ["card/index.html", "en/card/index.html"];
export const homePages = ["home/index.html", "en/home/index.html"];
const maxCardBytes = 2 * 1024 * 1024;
const assetName = /^[a-z\d-]+(?:\/[a-z\d-]+)*\.(?:css|js|webp|svg|woff2)$/;

export function writeCardRelease(publicDir, outDir) {
  const assets = new Map();
  const pages = cardPages.map((path) => readFileSync(join(publicDir, path), "utf8"));
  function include(name) {
    if (!assetName.test(name)) throw new Error(`Invalid Card asset: ${name}`);
    if (assets.has(name)) return;
    const source = readFileSync(join(publicDir, "card", name));
    assets.set(name, source);
    if (name.endsWith(".css")) {
      for (const [, dependency] of source.toString().matchAll(/url\(["']?\.\/([^)"']+)["']?\)/g)) {
        include(posix.join(posix.dirname(name), dependency));
      }
    }
  }
  const assetAttribute = /\b(src|href)="(?:\.\/|\/card\/)([a-z0-9/.-]+\.(?:css|js|webp|svg|woff2))(?:\?v=[a-z0-9._-]+)?"/g;
  for (const html of pages) {
    for (const [, , name] of html.matchAll(assetAttribute)) include(name);
  }

  const hash = createHash("sha256");
  let bytes = 0;
  for (const [name, source] of [...assets].sort(([left], [right]) => left.localeCompare(right, "en"))) {
    hash.update(name).update("\0").update(source).update("\0");
    bytes += source.byteLength;
  }
  for (const html of pages) {
    hash.update(html).update("\0");
    bytes += Buffer.byteLength(html);
  }
  if (bytes > maxCardBytes) throw new Error(`Card offline release is ${bytes} bytes (limit: ${maxCardBytes})`);

  const token = hash.digest("hex").slice(0, 16);
  const prefix = `card/release/${token}`;
  for (const [name, source] of assets) {
    const path = join(outDir, prefix, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  }
  for (const [index, page] of homePages.entries()) {
    const path = join(outDir, page);
    const html = pages[index].replace(assetAttribute, (_, attr, name) => `${attr}="/${prefix}/${name}"`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, html.replace("<head>", `<head>\n<meta name="lock-in-card-release" content="${token}">`));
  }
  return { token, bytes };
}

export function cardReleasePlugin() {
  let publicDir;
  return {
    name: "lock-in-card-release",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    writeBundle({ dir }) {
      writeCardRelease(publicDir, dir);
    }
  };
}
