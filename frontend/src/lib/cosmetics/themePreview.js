/** Preview-only palette contract. Ownership, persistence and global activation
 * deliberately remain outside this module. Never apply a draft to documentElement.
 */
const HEX = /^#[0-9a-f]{6}$/i;
const ROLES = Object.freeze(["background", "surface", "text", "muted", "accent", "onAccent"]);

export function contrastRatio(first, second) {
  if (typeof first !== "string" || typeof second !== "string" || !HEX.test(first) || !HEX.test(second)) {
    throw new TypeError("Expected opaque six-digit hex colors");
  }
  function luminance(hex) {
    const channels = [1, 3, 5].map((index) => {
      const channel = parseInt(hex.slice(index, index + 2), 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  }
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Accept only the six explicitly supported roles, with no arbitrary CSS. */
export function validatePreviewPalette(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  if (Object.keys(input).length !== ROLES.length || ROLES.some((role) =>
    !Object.prototype.hasOwnProperty.call(input, role) || typeof input[role] !== "string" || !HEX.test(input[role]))) return null;
  const palette = Object.fromEntries(ROLES.map((role) => [role, input[role].toLowerCase()]));
  const pairs = [
    ["text", "background"], ["text", "surface"],
    ["muted", "background"], ["muted", "surface"],
    ["accent", "background"], ["accent", "surface"], ["onAccent", "accent"]
  ];
  if (pairs.some(([a, b]) => contrastRatio(palette[a], palette[b]) < 4.5)) return null;
  return Object.freeze(palette);
}

/** Namespaced variables for an isolated preview, not global design tokens. */
export function previewPaletteVariables(input) {
  const palette = validatePreviewPalette(input);
  if (!palette) return null;
  return Object.freeze({
    "--cosmetic-preview-bg": palette.background,
    "--cosmetic-preview-surface": palette.surface,
    "--cosmetic-preview-text": palette.text,
    "--cosmetic-preview-muted": palette.muted,
    "--cosmetic-preview-accent": palette.accent,
    "--cosmetic-preview-on-accent": palette.onAccent
  });
}

const seeds = [
  ["obsidian", "Obsidian", "#08090b", "#191b20", "#f4f4f5", "#b1b5c1", "#c8cbd3", "#111217"],
  ["royal-gold", "Royal Gold", "#15120d", "#282218", "#fff4d9", "#d3c3a1", "#e6bd64", "#21180b"],
  ["galaxy", "Galaxy", "#110e24", "#282044", "#f1ebff", "#c8bce7", "#b6a0ff", "#1b1335"],
  ["forest", "Forest", "#11251d", "#203b30", "#e5f4ea", "#bbd5c5", "#86caa4", "#10261c"],
  ["ocean", "Ocean", "#0b1c2d", "#18354b", "#e5f5ff", "#b1d1e3", "#75c7e9", "#0b2233"],
  ["sakura", "Sakura", "#f8ebf0", "#ffffff", "#513344", "#795163", "#963d66", "#ffffff"],
  ["nordic", "Nordic", "#242d39", "#354353", "#e9eff5", "#c4d2e0", "#91c8da", "#182a34"],
  ["ivory", "Ivory", "#f3ede1", "#fffdf5", "#42372b", "#6f5b44", "#80562e", "#ffffff"],
  ["cyber", "Cyber", "#0d1420", "#17283b", "#e3fffa", "#a9c4d1", "#4de6d1", "#0b2225"],
  ["lavender", "Lavender", "#eeebf7", "#fcfaff", "#3b3153", "#675779", "#6945a4", "#ffffff"],
  ["crimson", "Crimson", "#200f16", "#3d202b", "#ffe7ec", "#e1b8c4", "#f08498", "#29131b"],
  ["arctic", "Arctic", "#e7f1f7", "#ffffff", "#233c4f", "#4b6074", "#285d84", "#ffffff"]
];

/** Design seeds, not products: no prices, entitlements, or activation flags. */
export const DRAFT_THEME_PREVIEWS = Object.freeze(seeds.map(([id, name, ...colors]) => {
  const palette = validatePreviewPalette(Object.fromEntries(ROLES.map((role, index) => [role, colors[index]])));
  if (!palette) throw new Error(`Invalid draft palette: ${id}`);
  return Object.freeze({ id, name, palette });
}));
