import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";

export const cardPages = ["card/index.html", "en/card/index.html"];
export const homePages = ["home/index.html", "en/home/index.html"];
const maxCardBytes = 2 * 1024 * 1024;
const assetName = /^[a-z\d-]+(?:\/[a-z\d-]+)*\.(?:css|js|webp|svg|woff2)$/;

export function writeCardRelease(publicDir, outDir, { consumptionOnly = false } = {}) {
  const assets = new Map();
  // Website pricing remains public. In the Play distribution the bundled
  // educational showcase must not navigate users to outside purchase flows.
  const removePricingLink = html => html.replace(/<a\b[^>]*href="\/(?:en\/)?pricing\/?"[^>]*>[^<]*<\/a>\s*·\s*/gi, "");
  const pages = cardPages.map((path) => {
    const html = readFileSync(join(publicDir, path), "utf8");
    return consumptionOnly ? removePricingLink(html) : html;
  });
  if (consumptionOnly) {
    for (const [index, page] of cardPages.entries()) {
      const path = join(outDir, page);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, pages[index]);
    }
    // Legacy English presentation alias ships as a static asset as well.
    const legacy = "card/en/index.html";
    try {
      const html = readFileSync(join(publicDir, legacy), "utf8");
      writeFileSync(join(outDir, legacy), removePricingLink(html));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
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

export function cardReleasePlugin(options = {}) {
  let publicDir;
  return {
    name: "lock-in-card-release",
    apply: "build",
    configResolved(config) {
      publicDir = config.publicDir;
    },
    writeBundle({ dir }) {
      writeCardRelease(publicDir, dir, options);
    }
  };
}
