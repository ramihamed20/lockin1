import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPublicBuild } from "./check-public-build.mjs";

for (const [name, data] of [
  ["bundle.js.map", ""], ["a.MAP.br", ""], [".env.local", ""], ["config.bak", ""],
  ["worker.mjs", "//# sourceMappingURL=data:application/json;base64,e30="],
  ["theme.css", "/*# sourceMappingURL=data:,x */"],
  ["config.json", ["-----BEGIN", "PRIVATE KEY-----"].join(" ")],
  [".git", null], ["link", null], ["index.html", "<main></main>"],
]) {
  test(name, (t) => {
    const root = mkdtempSync(join(tmpdir(), "lockin-build-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "assets"));
    const path = join(root, "assets", name);
    if (name === "link") symlinkSync(root, path, process.platform === "win32" ? "junction" : "dir");
    else if (data === null) mkdirSync(path);
    else writeFileSync(path, data);
    if (name === "index.html") checkPublicBuild(root);
    else assert.throws(() => checkPublicBuild(root), /Restricted file|Embedded source/);
  });
}
