import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("ContinuousA4Pdf enables on-demand HTTP Range streaming and guards heap capture on legacy Apple devices", () => {
  const src = fs.readFileSync(path.join(frontendRoot, "src/workspace/catalog/ContinuousA4Pdf.jsx"), "utf8");
  assert.match(src, /disableAutoFetch:\s*true/);
  assert.match(src, /disableStream:\s*false/);
  assert.match(src, /rangeChunkSize:\s*262144/);
  assert.match(src, /!isConstrainedAppleDevice\(\)/);
});

test("WorkspaceKeepAlive caps panes to 2 on constrained Apple devices and releases shared PDF worker on unmount", () => {
  const src = fs.readFileSync(path.join(frontendRoot, "src/workspace/catalog/WorkspaceKeepAlive.jsx"), "utf8");
  assert.match(src, /if \(isConstrainedAppleDevice\(\)\) return 2;/);
  assert.match(src, /releaseSharedPdfWorker/);
});

test("Optimized WebP login scene and downscaled avatar assets exist and stay within size budgets", () => {
  const loginWebp = path.join(frontendRoot, "public/assets/login-scene-new.webp");
  assert.ok(fs.existsSync(loginWebp), "login-scene-new.webp must exist");
  assert.ok(fs.statSync(loginWebp).size < 45 * 1024, "login-scene-new.webp must be < 45 KiB");

  const constants = fs.readFileSync(path.join(frontendRoot, "src/lib/constants.js"), "utf8");
  assert.match(constants, /login:\s*"\/assets\/login-scene-new\.webp"/);

  const avatarsDir = path.join(frontendRoot, "public/avatars");
  for (const name of fs.readdirSync(avatarsDir).filter((f) => f.startsWith("cat-") && f.endsWith(".webp"))) {
    const size = fs.statSync(path.join(avatarsDir, name)).size;
    assert.ok(size < 15 * 1024, `${name} should stay < 15 KiB (got ${size} B)`);
  }
});

test("interaction.js lazy-loads motionSpring and expressiveMotion on demand", () => {
  const src = fs.readFileSync(path.join(frontendRoot, "src/lib/interaction.js"), "utf8");
  assert.doesNotMatch(src, /^import\s+\{[^}]*\}\s+from\s+"\.\/motionSpring\.js"/m);
  assert.match(src, /import\("\.\/motionSpring\.js"\)/);
});
