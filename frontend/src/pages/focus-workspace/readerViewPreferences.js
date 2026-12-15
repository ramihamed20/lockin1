import { useSyncExternalStore } from "react";

const key = "lock-in.catalog-workspace.reader-view.v1";
const listeners = new Set();

/** @type {{ horizontalPanLocked: boolean, desktopMode: boolean } | undefined} */
let preferences;

function readPreferences() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) || "{}");
    return { horizontalPanLocked: false, desktopMode: stored?.desktopMode === true };
  } catch {
    return { horizontalPanLocked: false, desktopMode: false };
  }
}

function getSnapshot() {
  return preferences ??= readPreferences();
}

function publish() {
  for (const listener of listeners) listener();
}

function syncFromStorage(event) {
  if (event.key !== key && event.key !== null) return;
  preferences = readPreferences();
  publish();
}

function subscribe(listener) {
  if (!listeners.size) window.addEventListener("storage", syncFromStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener("storage", syncFromStorage);
  };
}

function update(name, enabled) {
  preferences = { ...getSnapshot(), [name]: enabled, horizontalPanLocked: false };
  try { window.localStorage.setItem(key, JSON.stringify(preferences)); }
  catch { /* Keep the choice for this session. */ }
  publish();
}

const setHorizontalPanLocked = () => update("horizontalPanLocked", false);
const setDesktopMode = (enabled) => update("desktopMode", enabled);

export function useReaderViewPreferences() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot);
  return { ...snapshot, horizontalPanLocked: false, setHorizontalPanLocked, setDesktopMode };
}
