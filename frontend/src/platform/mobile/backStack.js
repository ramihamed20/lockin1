/**
 * Unified Android Back button & Predictive Back stack manager.
 *
 * Ensures hardware/gesture Back dismisses overlays (modals -> drawers -> Focus
 * panels -> active exam guards) before navigating back in HashRouter or exiting.
 */

import { getPlugin, isAndroidApp } from "./bridge.js";

/** @type {Array<{ id: string, priority: number, order: number, handler: () => boolean | Promise<boolean> }>} */
const handlers = [];
let sequence = 0;
let lastExitAttemptAt = 0;
let listenerInstalled = false;

export const BACK_PRIORITY = Object.freeze({
  DIALOG: 100,
  DRAWER: 80,
  FOCUS_PANEL: 60,
  EXIT_GUARD: 40,
});

/**
 * Register a back handler. Return `true` from `handler()` if the back press was consumed.
 * @param {string} id
 * @param {() => boolean | Promise<boolean>} handler
 * @param {number} [priority]
 * @returns {() => void}
 */
export function registerBackHandler(id, handler, priority = BACK_PRIORITY.DIALOG) {
  const entry = { id, priority, order: ++sequence, handler };
  const idx = handlers.findIndex((item) => item.id === id);
  if (idx >= 0) handlers.splice(idx, 1);
  handlers.push(entry);
  return () => {
    const pos = handlers.indexOf(entry);
    if (pos >= 0) handlers.splice(pos, 1);
  };
}

/**
 * @param {{ canGoBack?: boolean, onNavigateBack?: () => void, onExitHint?: () => void }} [options]
 */
export async function dispatchAndroidBack({ canGoBack = false, onNavigateBack, onExitHint } = {}) {
  const ordered = [...handlers].sort((a, b) => (b.priority - a.priority) || (b.order - a.order));
  for (const entry of ordered) {
    try {
      const handled = await entry.handler();
      if (handled) return true;
    } catch {
      // Keep traversing the stack if one handler throws.
    }
  }

  const hashPath = typeof window !== "undefined" ? (window.location.hash || "#/") : "#/";
  const atRoot = hashPath === "" || hashPath === "#" || hashPath === "#/" || hashPath === "#/dashboard";
  if (!atRoot && canGoBack && typeof onNavigateBack === "function") {
    onNavigateBack();
    return true;
  }

  const now = Date.now();
  if (now - lastExitAttemptAt < 2200) {
    const appPlugin = getPlugin("App");
    if (appPlugin && typeof appPlugin.exitApp === "function") {
      await appPlugin.exitApp();
      return true;
    }
    return false;
  }
  lastExitAttemptAt = now;
  if (typeof onExitHint === "function") {
    onExitHint();
  }
  return true;
}

/**
 * @param {{ onNavigateBack?: () => void, onExitHint?: () => void }} [options]
 */
export function installAndroidBackListener({ onNavigateBack, onExitHint } = {}) {
  if (listenerInstalled || !isAndroidApp()) return () => {};
  const appPlugin = getPlugin("App");
  if (!appPlugin || typeof appPlugin.addListener !== "function") return () => {};

  listenerInstalled = true;
  const handlePromise = Promise.resolve(
    appPlugin.addListener("backButton", (event) => {
      void dispatchAndroidBack({
        canGoBack: Boolean(event?.canGoBack),
        onNavigateBack,
        onExitHint,
      });
    })
  ).catch(() => null);

  return () => {
    listenerInstalled = false;
    void handlePromise.then((handle) => handle?.remove?.()).catch(() => {});
  };
}
