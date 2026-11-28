import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { prunePublicOriginals, publicOriginals } from "../scripts/prune-public-originals.mjs";

test("release artwork pruning retains all responsive variants and refuses incomplete sets", async () => {
  const root = await mkdtemp(join(tmpdir(), "lockin-artwork-"));
  try {
    for (const { stem, widths } of publicOriginals) {
      await mkdir(dirname(join(root, stem)), { recursive: true });
      await writeFile(join(root, stem + ".png"), "original");
      for (const width of widths) {
        for (const format of ["webp", "avif"]) {
          await writeFile(join(root, `${stem}-${width}.${format}`), "variant");
        }
      }
    }
    const missing = join(root, publicOriginals[0].stem + "-320.webp");
    await rm(missing);
    assert.throws(() => prunePublicOriginals(root));
    for (const { stem } of publicOriginals) assert.equal(await readFile(join(root, stem + ".png"), "utf8"), "original");
    await writeFile(missing, "variant");
    assert.equal(prunePublicOriginals(root), publicOriginals.length * 8);
    for (const { stem, widths } of publicOriginals) {
      await assert.rejects(stat(join(root, stem + ".png")), { code: "ENOENT" });
      for (const width of widths) {
        for (const format of ["webp", "avif"]) {
          assert.equal(await readFile(join(root, `${stem}-${width}.${format}`), "utf8"), "variant");
        }
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("both production edges preserve legacy artwork URLs", async () => {
  for (const path of ["../nginx/default.conf", "../../deploy/container-host/nginx.conf.template"]) {
    const config = await readFile(new URL(path, import.meta.url), "utf8");
    assert.ok(config.includes("return 302 /assets/themes/$1-$2-640.webp;"));
    assert.ok(config.includes("return 302 /assets/store-hero-treasure-960.webp;"));
    assert.ok(config.includes("return 302 /assets/mascot-study-640.webp;"));
  }
});
