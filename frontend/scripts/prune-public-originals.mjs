import { statSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";

// The lossier, responsive variants are already used by the UI. Keep the
// full-resolution source artwork in git and dev, not every deployed image.
export const publicOriginals = [
  ...["black", "white"].flatMap((character) =>
    ["dawn", "day", "sunset", "night"].map((theme) => ({ stem: `assets/themes/${character}-${theme}`, widths: [320, 640] }))
  ),
  { stem: "assets/store-hero-treasure", widths: [480, 960] },
  { stem: "assets/mascot-study", widths: [320, 640] }
];

export function prunePublicOriginals(directory) {
  // Validate ALL replacement files before changing any build output.
  for (const { stem, widths } of publicOriginals) {
    for (const width of widths) {
      for (const format of ["webp", "avif"]) {
        const variant = resolve(directory, `${stem}-${width}.${format}`);
        if (!statSync(variant).isFile() || statSync(variant).size === 0) {
          throw new Error(`Missing responsive asset: ${variant}`);
        }
      }
    }
  }
  let removed = 0;
  for (const { stem } of publicOriginals) {
    const original = resolve(directory, `${stem}.png`);
    const bytes = statSync(original).size;
    unlinkSync(original);
    removed += bytes;
  }
  const singleWebpOriginals = [
    { original: "assets/login-scene-new.jpg", replacement: "assets/login-scene-new.webp" }
  ];
  for (const { original: relPath, replacement } of singleWebpOriginals) {
    const original = resolve(directory, relPath);
    try {
      const bytes = statSync(original).size;
      const target = resolve(directory, replacement);
      if (!statSync(target).isFile() || statSync(target).size === 0) {
        throw new Error(`Missing WebP replacement asset: ${target}`);
      }
      unlinkSync(original);
      removed += bytes;
    } catch (error) {
      if (error && error.code === "ENOENT") continue;
      throw error;
    }
  }
  return removed;
}

export function prunePublicOriginalsPlugin() {
  let directory;
  return {
    name: "lock-in-prune-public-original-artwork",
    apply: "build",
    configResolved(config) {
      directory = resolve(config.root, config.build.outDir);
    },
    // Public files have been copied before Rollup writes its bundles; these
    // originals are outside the Workbox precache. Dev keeps source files.
    writeBundle: {
      order: "post",
      handler() {
        const removed = prunePublicOriginals(directory);
        this.info(`Omitted ${(removed / 1024 / 1024).toFixed(2)} MiB of original artwork from dist`);
      }
    }
  };
}
