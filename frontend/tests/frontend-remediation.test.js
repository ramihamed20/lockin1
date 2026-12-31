import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { directionForLocale, formatNumber, normalizeLocale, translate } from "../src/lib/i18n.js";
import { normalizeUserError } from "../src/lib/errors.js";
import { pageDocumentTitle, routeMetadata } from "../src/lib/routeMetadata.js";

test("shared localization owns English and Arabic direction, messages, and number formatting", () => {
  assert.equal(normalizeLocale("ar-LY"), "ar");
  assert.equal(directionForLocale("ar"), "rtl");
  assert.equal(directionForLocale("en"), "ltr");
  assert.equal(translate("ar", "nav.materials"), "المواد");
  assert.equal(translate("en", "nav.materials"), "Materials");
  assert.match(formatNumber(1234, {}, "ar"), /1/);
  assert.doesNotMatch(formatNumber(1234, {}, "ar"), /[٠-٩]/);
});

test("route metadata is authoritative for shell, document, and accessible page identity", () => {
  const settings = routeMetadata("/settings", (key) => translate("en", key));
  const lockIn = routeMetadata("/lock-in/session-id", (key) => translate("ar", key));
  assert.deepEqual(
    [settings.shellLabel, settings.h1, settings.documentTitle],
    ["Settings", "Settings", "Settings — Lock-in"]
  );
  assert.equal(routeMetadata("/weekly-summary", (key) => translate("en", key)).h1, translate("en", "weekly.title"));
  assert.equal(lockIn.h1, "وضع التركيز");
  assert.equal(lockIn.documentTitle, "وضع التركيز — Lock-in");
});

test("a page passing its English route name gets the tab title in the reader's language", () => {
  const arabic = (key) => translate("ar", key);
  // Pages pass the English route name; the Arabic tab used to keep it.
  assert.equal(pageDocumentTitle("Dashboard", "/dashboard", arabic), "لوحة التحكم — Lock-in");
  assert.equal(pageDocumentTitle("Notifications", "/notifications", arabic), translate("ar", "route.notifications") + " — Lock-in");
  // A title of the page's own, such as a sheet name, is kept as given.
  assert.equal(pageDocumentTitle("Vitamin A · Workspace", "/materials/catalog/b/sheets/v/workspace", arabic), "Vitamin A · Workspace — Lock-in");
  assert.equal(pageDocumentTitle("", "/settings", (key) => translate("en", key)), "Settings — Lock-in");
});

test("raw server HTML and technical traces never reach user-facing error copy", () => {
  assert.equal(
    normalizeUserError("<!DOCTYPE html><html><body>404</body></html>", "Safe fallback"),
    "Safe fallback"
  );
  assert.equal(normalizeUserError("Traceback: server internals", "Safe fallback"), "Safe fallback");
  assert.equal(normalizeUserError("The material is unavailable.", "Safe fallback"), "The material is unavailable.");
});

test("remediation architecture routes the production catalog and protects stale lazy routes", async () => {
  const [app, lazyRecovery, worker, vite] = await Promise.all([
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../src/lib/lazyWithRecovery.js", import.meta.url), "utf8"),
    readFile(new URL("../src/service-worker.js", import.meta.url), "utf8"),
    readFile(new URL("../vite.config.js", import.meta.url), "utf8")
  ]);
  // The catalog is production, not a reserved placeholder: it owns the
  // material, sheet and Focus Workspace routes. Its bare root is still the
  // "pick a material first" not-found page rather than a redirect, so a stale
  // deep link lands somewhere that explains itself.
  assert.match(app, /path="\/materials\/catalog" element=\{<NotFoundPage variant="material-catalog" \/>\}/);
  assert.match(app, /path="\/materials\/catalog\/:materialSlug\/sheets\/:sheetSlug\/workspace"/);
  assert.match(app, /const CatalogFocusWorkspace = lazyWithRecovery\(/);
  assert.match(app, /lazyWithRecovery/);
  // Chunk failures are recoverable only with the reader's explicit action;
  // returning from a suspended browser must never reload the page by itself.
  assert.match(lazyRecovery, /Update and reload to continue/);
  assert.match(lazyRecovery, /window\.location\.reload/);
  assert.doesNotMatch(lazyRecovery, /automaticRecoveryIsRecent|await reloadForUpdate\(\)/);
  assert.match(worker, /__APP_VERSION__/);
  assert.doesNotMatch(worker, /cache\.put\([^\n]*api/i);
  assert.match(vite, /orientation:\s*"any"/);
});
