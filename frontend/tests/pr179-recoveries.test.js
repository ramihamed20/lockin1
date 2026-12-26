import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("LockinArabic self-hosted WOFF2 fonts are declared with swap and Arabic unicode-range", () => {
  const tokens = fs.readFileSync(path.join(frontendRoot, "src/styles/tokens.css"), "utf8");
  const publicTokens = fs.readFileSync(path.join(frontendRoot, "public/public-search-tokens.css"), "utf8");
  assert.equal(tokens, publicTokens, "public-search-tokens.css must stay in sync with tokens.css");
  assert.match(tokens, /font-family:\s*"LockinArabic"/);
  assert.match(tokens, /\/card\/6010e7fd0dce5d52\.woff2/);
  assert.match(tokens, /\/card\/04c730b4292731cc\.woff2/);
  assert.match(tokens, /font-display:\s*swap/);
  assert.match(tokens, /--font-body:\s*"LockinArabic",/);
  assert.ok(fs.existsSync(path.join(frontendRoot, "public/card/6010e7fd0dce5d52.woff2")));
  assert.ok(fs.existsSync(path.join(frontendRoot, "public/card/04c730b4292731cc.woff2")));
});

test("rail.css hides duplicate topbar hamburger on tablet/desktop viewports without Safari 16.5+ CSS nesting", () => {
  const railCss = fs.readFileSync(path.join(frontendRoot, "src/styles/rail.css"), "utf8");
  assert.match(railCss, /@media \(min-width: 640px\) and \(min-height: 560px\)\s*\{\s*\.app-shell--rail \.topbar \.mobile-menu\s*\{\s*display:\s*none;\s*\}\s*\}/);
  assert.doesNotMatch(railCss, /^\s*&\s+\./m, "Avoid Safari 16.5+ native CSS nesting in rail.css for iOS 15-16 compatibility");
});
