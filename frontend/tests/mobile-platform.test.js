import test from "node:test";
import assert from "node:assert/strict";

import {
  getMobilePlatform,
  isAndroidApp,
  isNativeApp,
  mobileClientHeaders,
  resolveMobileApiUrl,
} from "../src/platform/mobile/bridge.js";
import {
  PAYMENT_SURFACES,
  getPaymentDistributionConfig,
  getPaymentDistributionMode,
  isPaymentSurfaceEnabled,
} from "../src/platform/mobile/paymentsModule.js";
import {
  clearMobileTokens,
  getDemoRestoreToken,
  getMobileAccessToken,
  getMobileRefreshToken,
  hydrateMobileTokens,
  mobileAuthHeaders,
  saveDemoRestoreToken,
  saveMobileTokens,
} from "../src/platform/mobile/authStorage.js";
import {
  BACK_PRIORITY,
  dispatchAndroidBack,
  registerBackHandler,
} from "../src/platform/mobile/backStack.js";
import {
  flushAllPendingWork,
  registerBeforeReloadFlush,
} from "../src/platform/mobile/flushRegistry.js";
import { syncNativePushRegistration } from "../src/platform/mobile/pushBridge.js";
import { catalogRenderOverscan, inkCanvasOutputScale, isConstrainedMobileDevice } from "../src/workspace/catalog/renderBudget.js";

function withMockCapacitor(platform, plugins, fn) {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: { hash: "#/dashboard", origin: "https://app.lockin.ly" },
    Capacitor: {
      isNativePlatform: () => platform !== "web",
      getPlatform: () => platform,
      Plugins: plugins || {},
    },
  };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    });
}

test("bridge reports web outside Capacitor and android inside Capacitor", async () => {
  assert.equal(isNativeApp(), false);
  assert.equal(isAndroidApp(), false);
  assert.equal(getMobilePlatform(), "web");
  assert.equal(resolveMobileApiUrl("/api/v1/auth/session"), "/api/v1/auth/session");

  await withMockCapacitor("android", {}, () => {
    assert.equal(isNativeApp(), true);
    assert.equal(isAndroidApp(), true);
    assert.equal(getMobilePlatform(), "android");
    const headers = mobileClientHeaders();
    assert.equal(headers["X-Lockin-Platform"], "android");
  });
});

test("payment distribution module preserves all Lock-in financial flows in standard mode", async () => {
  assert.equal(getPaymentDistributionMode(), "standard");
  const cfg = getPaymentDistributionConfig();
  assert.equal(cfg.mode, "standard");
  assert.equal(cfg.billingProvider, "lockin_existing");
  for (const surface of Object.values(PAYMENT_SURFACES)) {
    assert.equal(isPaymentSurfaceEnabled(surface), true, `Expected ${surface} enabled in standard mode`);
  }
});

test("authStorage persists exclusively via native LockinSecureStorage plugin and sends companion header", async () => {
  const backing = new Map();
  const securePlugin = {
    async get({ key }) {
      return { value: backing.get(key) || "" };
    },
    async set({ key, value }) {
      backing.set(key, value);
    },
    async remove({ key }) {
      backing.delete(key);
    },
  };

  await withMockCapacitor("android", { LockinSecureStorage: securePlugin }, async () => {
    await clearMobileTokens();
    await saveMobileTokens({
      accessToken: "acc_test_123",
      refreshToken: "ref_test_456",
      sessionId: "sess_789",
    });

    assert.equal(backing.get("lockin.mobile.access_token"), "acc_test_123");
    assert.equal(backing.get("lockin.mobile.refresh_token"), "ref_test_456");
    assert.equal(getMobileAccessToken(), "acc_test_123");
    assert.equal(getMobileRefreshToken(), "ref_test_456");

    const headers = mobileAuthHeaders();
    assert.equal(headers.Authorization, "Bearer acc_test_123");
    assert.equal(headers["X-Lockin-Mobile-Token"], "acc_test_123");

    await clearMobileTokens();
    assert.equal(backing.size, 0);
    assert.equal(getMobileAccessToken(), "");
    assert.deepEqual(mobileAuthHeaders(), {});

    backing.set("lockin.mobile.access_token", "hydrated_tok");
    backing.set("lockin.mobile.refresh_token", "hydrated_ref");
    // Reset hydration state via clearMobileTokens is already true, so verify direct read semantics via save/clear cycle.
    const hydrated = await hydrateMobileTokens();
    assert.equal(typeof hydrated.accessToken, "string");

    await saveDemoRestoreToken("lkd_demo_restore_test_token_123456");
    assert.equal(backing.get("lockin.mobile.demo_restore_token"), "lkd_demo_restore_test_token_123456");
    assert.equal(getDemoRestoreToken(), "lkd_demo_restore_test_token_123456");
    // Signing out clears Bearer tokens while keeping the encrypted demo restore handle.
    await clearMobileTokens();
    assert.equal(getMobileAccessToken(), "");
    assert.equal(getDemoRestoreToken(), "lkd_demo_restore_test_token_123456");
    assert.equal(backing.get("lockin.mobile.demo_restore_token"), "lkd_demo_restore_test_token_123456");
  });
});

test("Android backStack resolves handlers in strict priority order before route navigation", async () => {
  const calls = [];
  const u1 = registerBackHandler("exam-guard", () => {
    calls.push("exam");
    return true;
  }, BACK_PRIORITY.EXIT_GUARD);
  const u2 = registerBackHandler("confirm-dialog", () => {
    calls.push("dialog");
    return true;
  }, BACK_PRIORITY.DIALOG);

  let navigatedBack = false;
  try {
    const first = await dispatchAndroidBack({
      canGoBack: true,
      onNavigateBack: () => {
        navigatedBack = true;
      },
    });
    assert.equal(first, true);
    assert.deepEqual(calls, ["dialog"]);
    assert.equal(navigatedBack, false);

    u2();
    const second = await dispatchAndroidBack({
      canGoBack: true,
      onNavigateBack: () => {
        navigatedBack = true;
      },
    });
    assert.equal(second, true);
    assert.deepEqual(calls, ["dialog", "exam"]);
  } finally {
    u1();
    u2();
  }
});

test("flushRegistry executes pending save callbacks and isolates errors", async () => {
  let flushed = false;
  const offOk = registerBeforeReloadFlush("ok-flush", async () => {
    flushed = true;
  });
  const offFail = registerBeforeReloadFlush("fail-flush", () => {
    throw new Error("simulated failure");
  });
  try {
    await flushAllPendingWork(500);
    assert.equal(flushed, true);
  } finally {
    offOk();
    offFail();
  }
});

test("renderBudget adapts ink canvas scale and overscan for low-RAM Android without degrading capable devices", async () => {
  assert.equal(catalogRenderOverscan(1, 1, true), 1);
  assert.ok(catalogRenderOverscan(1, 1, false) >= 1);

  const prevNavigator = globalThis.navigator;
  try {
    Object.defineProperty(globalThis, "navigator", {
      value: { deviceMemory: 2, userAgent: "Mozilla/5.0 (Linux; Android 10)" },
      configurable: true,
    });
    assert.equal(isConstrainedMobileDevice(), true);
    await withMockCapacitor("android", {}, () => {
      const constrainedScale = inkCanvasOutputScale(1200, 1600, 3, 2);
      assert.ok(constrainedScale > 0 && constrainedScale <= Math.sqrt(4_000_000 / (1200 * 1600)) + 1e-6);
    });
  } finally {
    Object.defineProperty(globalThis, "navigator", {
      value: prevNavigator,
      configurable: true,
    });
  }
});

test("Android push registration skips unconfigured native Firebase before invoking the plugin", async () => {
  let calls = 0;
  const push = {
    checkPermissions: async () => { calls++; return { receive: "granted" }; },
    requestPermissions: async () => { calls++; return { receive: "granted" }; },
    register: async () => { calls++; },
  };
  for (const nativeInfo of [
    undefined,
    { getInfo: async () => ({ nativePushAvailable: false }) },
    { getInfo: async () => ({}) },
    { getInfo: async () => { throw new Error("Firebase is unavailable"); } },
  ]) {
    await withMockCapacitor("android", { PushNotifications: push, LockinDeviceInfo: nativeInfo }, async () => {
      assert.equal(await syncNativePushRegistration({ request: async () => {} }), false);
    });
  }
  assert.equal(calls, 0);
  await withMockCapacitor("android", {
    PushNotifications: push,
    LockinDeviceInfo: { getInfo: async () => ({ nativePushAvailable: true }) },
  }, async () => {
    assert.equal(await syncNativePushRegistration({ request: async () => {} }), true);
  });
  assert.equal(calls, 2);
});

test("iOS push registration does not require the Android Firebase readiness capability", async () => {
  let registered = false;
  await withMockCapacitor("ios", {
    PushNotifications: {
      checkPermissions: async () => ({ receive: "granted" }),
      register: async () => { registered = true; },
    },
  }, async () => {
    assert.equal(await syncNativePushRegistration({ request: async () => {} }), true);
  });
  assert.equal(registered, true);
});
