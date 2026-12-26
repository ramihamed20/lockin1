import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  installLegacyAppleCompat,
  isConstrainedAppleDevice,
  isLegacyAppleWebKit
} from "../src/lib/legacyAppleCompat.js";
import {
  catalogCanvasPixelBudget,
  catalogDetailCanvasPixelBudget,
  catalogRenderOverscan
} from "../src/workspace/catalog/renderBudget.js";
import { WORKSPACE_RENDER } from "../src/workspace/config.js";

function readSource(relativePath) {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

test("isLegacyAppleWebKit detects iOS 15-16 Safari/PWA via feature detection and leaves modern browsers untouched", () => {
  const ios15Safari = {
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6.6 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      maxTouchPoints: 5
    },
    CSS: { supports: () => false },
    OffscreenCanvas: undefined
  };
  assert.equal(isLegacyAppleWebKit(ios15Safari), true);

  const ios16Pwa = {
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 16_7_10 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
      platform: "iPhone",
      maxTouchPoints: 5
    },
    CSS: { supports: () => true },
    OffscreenCanvas: function MockOffscreenCanvas() {}
  };
  assert.equal(isLegacyAppleWebKit(ios16Pwa), true);

  const ipad15DesktopUa = {
    navigator: {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Safari/605.1.15",
      platform: "MacIntel",
      maxTouchPoints: 5
    },
    CSS: { supports: () => false },
    OffscreenCanvas: undefined
  };
  assert.equal(isLegacyAppleWebKit(ipad15DesktopUa), true);

  const modernIos18 = {
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      maxTouchPoints: 5
    },
    CSS: { supports: () => true },
    OffscreenCanvas: function MockOffscreenCanvas() {}
  };
  assert.equal(isLegacyAppleWebKit(modernIos18), false);
  assert.equal(isConstrainedAppleDevice(modernIos18), false);

  const modernChromeDesktop = {
    navigator: {
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      platform: "Linux x86_64",
      maxTouchPoints: 0
    },
    CSS: { supports: () => true },
    OffscreenCanvas: function MockOffscreenCanvas() {}
  };
  assert.equal(isLegacyAppleWebKit(modernChromeDesktop), false);
});

test("installLegacyAppleCompat installs missing crypto.randomUUID, structuredClone, dialog.showModal, and sets dataset.legacyApple", () => {
  const dataset = {};
  const attrs = new Map();
  class MockDialog {
    constructor() {
      this.dataset = {};
      this.dispatched = [];
    }
    setAttribute(k, v) { attrs.set(k, v); }
    removeAttribute(k) { attrs.delete(k); }
    dispatchEvent(evt) { this.dispatched.push(evt.type); }
  }
  const fakeWin = {
    navigator: {
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 15_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.4 Mobile/15E148 Safari/604.1",
      platform: "iPhone",
      maxTouchPoints: 5
    },
    CSS: { supports: () => false },
    crypto: {
      getRandomValues(arr) {
        for (let i = 0; i < arr.length; i += 1) arr[i] = i + 1;
        return arr;
      }
    },
    HTMLDialogElement: MockDialog,
    document: { documentElement: { dataset } }
  };

  const result = installLegacyAppleCompat(fakeWin);
  assert.equal(result.legacyApple, true);
  assert.equal(dataset.legacyApple, "true");
  assert.equal(typeof fakeWin.crypto.randomUUID, "function");
  assert.match(
    fakeWin.crypto.randomUUID(),
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
  assert.equal(typeof fakeWin.structuredClone, "function");
  const original = { a: 1, nested: [2, { d: new Date(1700000000000) }] };
  const cloned = fakeWin.structuredClone(original);
  assert.deepEqual(cloned, original);
  assert.notEqual(cloned.nested, original.nested);

  const dialog = new MockDialog();
  dialog.showModal();
  assert.equal(attrs.has("open"), true);
  assert.equal(dialog.dataset.legacyModal, "true");
  dialog.close();
  assert.equal(attrs.has("open"), false);
  assert.deepEqual(dialog.dispatched, ["close"]);
});

test("PDF render budget tightens canvas pixels and overscan for constrained legacy Apple devices without affecting modern devices", () => {
  assert.equal(catalogCanvasPixelBudget(375, true, false), WORKSPACE_RENDER.maximumPhoneCanvasPixels);
  assert.equal(catalogCanvasPixelBudget(375, true, true), WORKSPACE_RENDER.maximumLegacyApplePhoneCanvasPixels);
  assert.ok(catalogCanvasPixelBudget(375, true, true) < catalogCanvasPixelBudget(375, true, false));

  assert.equal(catalogCanvasPixelBudget(768, true, false), WORKSPACE_RENDER.maximumTabletCanvasPixels);
  assert.equal(catalogCanvasPixelBudget(768, true, true), WORKSPACE_RENDER.maximumLegacyAppleTabletCanvasPixels);
  assert.ok(catalogCanvasPixelBudget(768, true, true) < catalogCanvasPixelBudget(768, true, false));

  assert.equal(catalogDetailCanvasPixelBudget(375, true, true), WORKSPACE_RENDER.maximumLegacyApplePhoneDetailCanvasPixels);
  assert.equal(catalogDetailCanvasPixelBudget(768, true, true), WORKSPACE_RENDER.maximumLegacyAppleTabletDetailCanvasPixels);

  assert.equal(catalogRenderOverscan(1, 1, false), WORKSPACE_RENDER.catalogOverscanPages);
  assert.equal(catalogRenderOverscan(1, 1, true), WORKSPACE_RENDER.legacyAppleOverscanPages);
});

test("Legacy Safari build targets, storage guards, QR fallback, CSS fallbacks, and Year 1 subscription labels are present", () => {
  const viteConfig = readSource("../vite.config.js");
  assert.match(viteConfig, /target:\s*\["es2020",\s*"safari15"\]/);
  assert.match(viteConfig, /cssTarget:\s*\["safari15"\]/);

  const offlineDb = readSource("../src/offline/database.js");
  assert.match(offlineDb, /try\s*\{[\s\S]*indexedDB\.open/);

  const pushStorage = readSource("../src/pwa/pushStorage.js");
  assert.match(pushStorage, /typeof globalThis\.indexedDB === "undefined"/);

  const qrScanner = readSource("../src/components/account/QrScannerModal.jsx");
  assert.match(qrScanner, /loadImageSourceForCanvas/);
  assert.match(qrScanner, /URL\.createObjectURL/);
  assert.match(qrScanner, /playsInline/);

  const compatCss = readSource("../src/styles/legacy-apple-compat.css");
  assert.match(compatCss, /@supports not \(color: color-mix/);
  assert.match(compatCss, /html\[data-legacy-apple="true"\]/);

  const subscriptionPage = readSource("../src/pages/Subscription.jsx");
  assert.match(subscriptionPage, /tripoli_y1_questions_pre:/);
  assert.match(subscriptionPage, /tripoli_y1_questions_post:/);
  assert.match(subscriptionPage, /tripoli_y1_questions_year:/);
});
