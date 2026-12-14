/** Lightweight theme runtime for the initial app shell.
 * Catalog descriptions and preview metadata remain in the lazy settings/store chunk.
 * Retain compact palette fallbacks for legacy cached code-only themes.
 */
const FREE_THEME_CODES = new Set(["night", "day", "dawn", "sunset"]);
const FALLBACKS = {
  "midnight": ["dark", "#070d1a", "#101a2e", "#ebf2ff", "#9cb1d1", "#6cb6ff", "#071526"],
  "obsidian": ["dark", "#0b0c0e", "#16181c", "#f2f4f7", "#a6adb8", "#d4dae3", "#121417"],
  "aurora": ["dark", "#06120f", "#0e201b", "#eafaf4", "#93bdb0", "#46d9a6", "#041c14"],
  "ocean": ["dark", "#061521", "#0d2436", "#eaf6ff", "#92b9d4", "#49c6f0", "#041926"],
  "arctic": ["light", "#eef5fb", "#ffffff", "#0f2030", "#465d73", "#0e65a8", "#ffffff"],
  "sandstone": ["light", "#f5efe6", "#fdfaf5", "#261d14", "#615141", "#9a5418", "#ffffff"],
  "olive": ["light", "#f1f3eb", "#fbfcf8", "#1b2416", "#4e5c45", "#4b6b1e", "#ffffff"],
  "forest": ["dark", "#09140d", "#122419", "#edf7ef", "#99ba9f", "#6bd181", "#071c0c"],
  "lavender": ["light", "#f3f0fa", "#fcfbff", "#1d1630", "#554b70", "#6644b8", "#ffffff"],
  "amethyst": ["dark", "#110a1c", "#1d1230", "#f4eeff", "#b6a3d4", "#c094ff", "#1a0c30"],
  "rose-quartz": ["light", "#f8eff1", "#fffbfc", "#29161c", "#6b4b55", "#a63a5b", "#ffffff"],
  "ember": ["dark", "#160d09", "#261710", "#fdf1ea", "#c9a693", "#f59656", "#210e04"],
  "slate": ["dark", "#0f141a", "#1a222c", "#edf2f7", "#9fb0c4", "#7db4e8", "#0a1724"],
  "pearl": ["light", "#f5f4f0", "#ffffff", "#1c1b18", "#59554d", "#57534a", "#ffffff"],
  "eclipse": ["dark", "#090812", "#141226", "#efeeff", "#a7a4cc", "#9e99ff", "#100d2b"]
};

function fallbackTheme(code) {
  const row = Object.hasOwn(FALLBACKS, code) ? FALLBACKS[code] : null;
  if (!row) return null;
  const [color_scheme, background, surface, text, muted, accent, onAccent] = row;
  return { color_scheme, palette: { background, surface, text, muted, accent, onAccent } };
}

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

function hexToRgb(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return [15, 20, 30];
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16)
  ];
}

function mixHex(hexA, hexB, weightB) {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const w1 = 1 - weightB;
  const r = Math.round(r1 * w1 + r2 * weightB);
  const g = Math.round(g1 * w1 + g2 * weightB);
  const b = Math.round(b1 * w1 + b2 * weightB);
  return `#${[r, g, b].map((c) => Math.max(0, Math.min(255, c)).toString(16).padStart(2, "0")).join("")}`;
}

function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function deriveThemeCssVars(palette, colorScheme = "dark") {
  if (!palette) return {};
  const isLight = colorScheme === "light";
  const surface2 = mixHex(palette.surface, palette.text, isLight ? 0.04 : 0.06);
  const surface3 = mixHex(palette.surface, palette.text, isLight ? 0.08 : 0.12);
  const border = mixHex(palette.surface, palette.text, isLight ? 0.14 : 0.14);
  const borderStrong = mixHex(palette.surface, palette.text, isLight ? 0.24 : 0.24);
  const soft = mixHex(palette.muted, palette.background, 0.22);

  return {
    "--bg": palette.background,
    "--surface": palette.surface,
    "--surface-2": surface2,
    "--surface-3": surface3,
    "--border": border,
    "--border-strong": borderStrong,
    "--text": palette.text,
    "--muted": palette.muted,
    "--soft": soft,
    "--accent": palette.accent,
    "--on-accent": palette.onAccent,
    "--accent-soft": rgba(palette.accent, isLight ? 0.12 : 0.16),
    "--material": rgba(palette.surface, isLight ? 0.86 : 0.82)
  };
}

export function clearStoreThemeOverrides(root = typeof document !== "undefined" ? document.documentElement : null) {
  if (!root) return;
  for (const prop of MANAGED_CSS_VARS) {
    root.style.removeProperty(prop);
  }
  root.style.removeProperty("color-scheme");
  delete root.dataset.storeTheme;
}

export function applyStoreThemeToDocument(theme, root = typeof document !== "undefined" ? document.documentElement : null) {
  if (!root) return;
  if (!theme || !theme.code || FREE_THEME_CODES.has(theme.code) || theme.code === "light") {
    clearStoreThemeOverrides(root);
    const builtin = theme?.code === "light" ? "day" : theme?.code || "night";
    root.dataset.theme = builtin;
    return;
  }
  const spec = fallbackTheme(theme.code);
  const palette = theme.palette || spec?.palette;
  const colorScheme = theme.color_scheme || spec?.color_scheme || "dark";
  if (!palette) {
    clearStoreThemeOverrides(root);
    return;
  }
  const vars = deriveThemeCssVars(palette, colorScheme);
  root.dataset.theme = colorScheme === "light" ? "day" : "night";
  root.dataset.storeTheme = theme.code;
  root.style.colorScheme = colorScheme;
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  const meta = typeof document !== "undefined" ? document.querySelector('meta[name="theme-color"]') : null;
  if (meta) {
    meta.setAttribute("content", palette.background);
  }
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

export function applyBootCachedTheme(root = typeof document !== "undefined" ? document.documentElement : null) {
  if (typeof window === "undefined" || !root) return null;
  try {
    const accountId = window.localStorage.getItem(ACTIVE_ACCOUNT_KEY);
    if (!accountId) return null;
    const cache = readAccountThemeCache(accountId);
    if (cache?.activeTheme?.source === "store" && cache.activeTheme.code) {
      applyStoreThemeToDocument(cache.activeTheme, root);
      return cache.activeTheme;
    }
  } catch {
    // Ignore boot cache errors.
  }
  return null;
}
