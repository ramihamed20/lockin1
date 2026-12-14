/**
 * Unified Lock-in Store 1.0 theme engine & account-isolated theme persistence.
 *
 * Applies WCAG-verified design tokens to :root without ever altering PDF content,
 * ink, or highlights (which stay governed by independent reader options).
 */

export const STORE_THEME_PRICE = 750;

export const FREE_THEME_CATALOG = [
  {
    code: "night",
    title_en: "Night",
    title_ar: "ليلي",
    color_scheme: "dark",
    palette: {
      background: "#080a10",
      surface: "#15171d",
      text: "#eef1f7",
      muted: "#a8b0c0",
      accent: "#f1c04f",
      onAccent: "#1b1506"
    }
  },
  {
    code: "day",
    title_en: "Day",
    title_ar: "نهاري",
    color_scheme: "light",
    palette: {
      background: "#f2f2f7",
      surface: "#ffffff",
      text: "#141821",
      muted: "#4b5263",
      accent: "#5b4bd6",
      onAccent: "#ffffff"
    }
  },
  {
    code: "dawn",
    title_en: "Dawn",
    title_ar: "الفجر",
    color_scheme: "light",
    palette: {
      background: "#f3f1ec",
      surface: "#fbfaf7",
      text: "#171c22",
      muted: "#4f5963",
      accent: "#1f7a78",
      onAccent: "#ffffff"
    }
  },
  {
    code: "sunset",
    title_en: "Sunset",
    title_ar: "الغروب",
    color_scheme: "light",
    palette: {
      background: "#f3ecea",
      surface: "#fcf9f8",
      text: "#1d171c",
      muted: "#5c4d57",
      accent: "#9c2f66",
      onAccent: "#ffffff"
    }
  }
];

export const STORE_THEME_CATALOG = [
  {
    sort_order: 1,
    code: "midnight",
    title_en: "Midnight",
    title_ar: "منتصف الليل",
    description_en: "Deep navy canvas with cool steel-blue accents.",
    description_ar: "كحلي عميق وأزرق بارد لجلسات الدراسة الليلية.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#070d1a",
      surface: "#101a2e",
      text: "#ebf2ff",
      muted: "#9cb1d1",
      accent: "#6cb6ff",
      onAccent: "#071526"
    }
  },
  {
    sort_order: 2,
    code: "obsidian",
    title_en: "Obsidian",
    title_ar: "أوبسيديان",
    description_en: "Charcoal black surfaces with crisp neutral silver accents.",
    description_ar: "أسود فحمي ورمادي محايد بتركيز بصري صافٍ.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#0b0c0e",
      surface: "#16181c",
      text: "#f2f4f7",
      muted: "#a6adb8",
      accent: "#d4dae3",
      onAccent: "#121417"
    }
  },
  {
    sort_order: 3,
    code: "aurora",
    title_en: "Aurora",
    title_ar: "الشفق",
    description_en: "Emerald green highlights on a deep nocturnal base.",
    description_ar: "أخضر زمردي هادئ على خلفية داكنة مريحة.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#06120f",
      surface: "#0e201b",
      text: "#eafaf4",
      muted: "#93bdb0",
      accent: "#46d9a6",
      onAccent: "#041c14"
    }
  },
  {
    sort_order: 4,
    code: "ocean",
    title_en: "Ocean",
    title_ar: "المحيط",
    description_en: "Deep ocean blue with luminous sky-cyan accents.",
    description_ar: "أزرق محيطي وتدرجات سماوية صافية.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#061521",
      surface: "#0d2436",
      text: "#eaf6ff",
      muted: "#92b9d4",
      accent: "#49c6f0",
      onAccent: "#041926"
    }
  },
  {
    sort_order: 5,
    code: "arctic",
    title_en: "Arctic",
    title_ar: "القطب الجليدي",
    description_en: "Icy light canvas with crisp glacial blue accents.",
    description_ar: "أبيض جليدي وأزرق فاتح بوضوح عالٍ للقراءة.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#eef5fb",
      surface: "#ffffff",
      text: "#0f2030",
      muted: "#465d73",
      accent: "#0e65a8",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 6,
    code: "sandstone",
    title_en: "Sandstone",
    title_ar: "الحجر الرملي",
    description_en: "Warm desert sand and beige tones for gentle daytime study.",
    description_ar: "رملي وبيج دافئ لطابع ورقي مريح طوال اليوم.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#f5efe6",
      surface: "#fdfaf5",
      text: "#261d14",
      muted: "#615141",
      accent: "#9a5418",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 7,
    code: "olive",
    title_en: "Olive",
    title_ar: "الزيتون",
    description_en: "Natural olive tones on a soft organic linen canvas.",
    description_ar: "زيتوني ودرجات طبيعية متزنة وهادئة.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#f1f3eb",
      surface: "#fbfcf8",
      text: "#1b2416",
      muted: "#4e5c45",
      accent: "#4b6b1e",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 8,
    code: "forest",
    title_en: "Forest",
    title_ar: "الغابة",
    description_en: "Deep pine forest dark canvas with botanical sage accents.",
    description_ar: "أخضر غابي داكن مع لمسات نباتية واضحة.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#09140d",
      surface: "#122419",
      text: "#edf7ef",
      muted: "#99ba9f",
      accent: "#6bd181",
      onAccent: "#071c0c"
    }
  },
  {
    sort_order: 9,
    code: "lavender",
    title_en: "Lavender",
    title_ar: "اللافندر",
    description_en: "Calm light lavender surfaces with rich plum-violet accents.",
    description_ar: "بنفسجي هادئ وفاتح بتباين مريح للعين.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#f3f0fa",
      surface: "#fcfbff",
      text: "#1d1630",
      muted: "#554b70",
      accent: "#6644b8",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 10,
    code: "amethyst",
    title_en: "Amethyst",
    title_ar: "الجمشت",
    description_en: "Deep royal purple dark surfaces with luminous lilac accents.",
    description_ar: "بنفسجي عميق مع إضاءة متوازنة على خلفية داكنة.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#110a1c",
      surface: "#1d1230",
      text: "#f4eeff",
      muted: "#b6a3d4",
      accent: "#c094ff",
      onAccent: "#1a0c30"
    }
  },
  {
    sort_order: 11,
    code: "rose-quartz",
    title_en: "Rose Quartz",
    title_ar: "الكوارتز الوردي",
    description_en: "Soft dusty rose paper with refined mauve accents.",
    description_ar: "وردي ترابي ناعم بلمسات هادئة وواضحة.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#f8eff1",
      surface: "#fffbfc",
      text: "#29161c",
      muted: "#6b4b55",
      accent: "#a63a5b",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 12,
    code: "ember",
    title_en: "Ember",
    title_ar: "الجمر",
    description_en: "Warm dark espresso surfaces with glowing copper-orange accents.",
    description_ar: "نحاسي وبرتقالي دافئ على خلفية داكنة مريحة.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#160d09",
      surface: "#261710",
      text: "#fdf1ea",
      muted: "#c9a693",
      accent: "#f59656",
      onAccent: "#210e04"
    }
  },
  {
    sort_order: 13,
    code: "slate",
    title_en: "Slate",
    title_ar: "الأردواز",
    description_en: "Balanced slate-gray surfaces with calm steel-blue accents.",
    description_ar: "رمادي أردوازي وأزرق محايد لتجربة دراسة عملية.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#0f141a",
      surface: "#1a222c",
      text: "#edf2f7",
      muted: "#9fb0c4",
      accent: "#7db4e8",
      onAccent: "#0a1724"
    }
  },
  {
    sort_order: 14,
    code: "pearl",
    title_en: "Pearl",
    title_ar: "اللؤلؤ",
    description_en: "Pearly white surfaces with warm stone-gray accents.",
    description_ar: "أبيض لؤلؤي ورمادي دافئ باناقة وبساطة عالية.",
    color_scheme: "light",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#f5f4f0",
      surface: "#ffffff",
      text: "#1c1b18",
      muted: "#59554d",
      accent: "#57534a",
      onAccent: "#ffffff"
    }
  },
  {
    sort_order: 15,
    code: "eclipse",
    title_en: "Eclipse",
    title_ar: "الكسوف",
    description_en: "Near-black nocturnal canvas with cool indigo-violet accents.",
    description_ar: "أسود وبنفسجي بارد بتركيز ليلي هادئ.",
    color_scheme: "dark",
    price_coins: STORE_THEME_PRICE,
    palette: {
      background: "#090812",
      surface: "#141226",
      text: "#efeeff",
      muted: "#a7a4cc",
      accent: "#9e99ff",
      onAccent: "#100d2b"
    }
  }
];

export const FREE_THEME_CODES = new Set(FREE_THEME_CATALOG.map((item) => item.code));
export const STORE_THEMES_BY_CODE = Object.fromEntries(
  STORE_THEME_CATALOG.map((item) => [item.code, item])
);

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
  const spec = STORE_THEMES_BY_CODE[theme.code];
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
