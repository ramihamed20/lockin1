/** Small synchronous account cache and CSS reset for the initial shell. */
const MANAGED_CSS_VARS = [
  "--bg",
  "--surface",
  "--surface-2",
  "--surface-3",
  "--border",
  "--border-strong",
  "--text",
  "--muted",
  "--soft",
  "--accent",
  "--on-accent",
  "--accent-soft",
  "--material"
];

const ACTIVE_ACCOUNT_KEY = "lock-in.theme.active-account";
const ACCOUNT_PREFIX = "lock-in.theme.account.";

export function clearStoreThemeOverrides(root = typeof document !== "undefined" ? document.documentElement : null) {
  if (!root) return;
  for (const prop of MANAGED_CSS_VARS) {
    root.style.removeProperty(prop);
  }
  root.style.removeProperty("color-scheme");
  delete root.dataset.storeTheme;
}

export function readAccountThemeCache(userId) {
  if (!userId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(`${ACCOUNT_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeAccountThemeCache(userId, payload) {
  if (!userId || typeof window === "undefined") return;
  try {
    const existing = readAccountThemeCache(userId) || {};
    const next = {
      ...existing,
      ...payload,
      updatedAt: Date.now()
    };
    window.localStorage.setItem(`${ACCOUNT_PREFIX}${userId}`, JSON.stringify(next));
    window.localStorage.setItem(ACTIVE_ACCOUNT_KEY, String(userId));
  } catch {
    // Storage quota or private mode; server state remains authoritative.
  }
}

export function clearActiveAccountThemePointer() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function readBootCachedTheme(root = typeof document !== "undefined" ? document.documentElement : null) {
  if (typeof window === "undefined" || !root) return null;
  try {
    const accountId = window.localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (!accountId) return null;
    const cache = readAccountThemeCache(accountId);
    return (cache?.activeTheme?.source === "store" || cache?.activeTheme?.source === "appearance") && cache.activeTheme.code ? cache.activeTheme : null;
  } catch {
    return null;
  }
}
