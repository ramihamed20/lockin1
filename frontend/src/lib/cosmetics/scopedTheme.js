import { contrastRatio, validatePreviewPalette } from "./themePreview.js";

export const PALETTE_ROLES = Object.freeze(["background", "surface", "text", "muted", "accent", "onAccent"]);
const pairs = [
  ["text", "background"], ["text", "surface"], ["muted", "background"],
  ["muted", "surface"], ["accent", "background"], ["accent", "surface"],
  ["onAccent", "accent"]
];

export function paletteContrastReport(input) {
  return pairs.map(([first, second]) => {
    let ratio = null;
    try { ratio = contrastRatio(input?.[first], input?.[second]); } catch { /* incomplete draft */ }
    return { first, second, ratio, passes: ratio !== null && ratio >= 4.5 };
  });
}

function mix(a, b, weight) {
  return "#" + [1, 3, 5].map((offset) => Math.round(
    parseInt(a.slice(offset, offset + 2), 16) * (1 - weight) +
    parseInt(b.slice(offset, offset + 2), 16) * weight
  ).toString(16).padStart(2, "0")).join("");
}

/** Derive a limited semantic token set for a bounded preview subtree.
 * Do not install these tokens on the document root or persist the draft.
 */
export function resolveScopedTheme(input) {
  const p = validatePreviewPalette(input);
  if (!p) return null;
  const safeSurface = (weight) => {
    const candidate = mix(p.surface, p.text, weight);
    return [p.text, p.muted, p.accent].every((color) => contrastRatio(color, candidate) >= 4.5)
      ? candidate : p.surface;
  };
  return Object.freeze({
    "--bg": p.background,
    "--surface": p.surface,
    "--surface-2": safeSurface(0.045),
    "--surface-3": safeSurface(0.085),
    "--text": p.text,
    "--muted": p.muted,
    "--soft": p.muted,
    "--accent": p.accent,
    "--accent-text": p.accent,
    "--on-accent": p.onAccent,
    "--accent-hover": p.accent,
    "--accent-active": p.accent,
    "--accent-soft": safeSurface(0.06),
    "--border": mix(p.surface, p.text, 0.18),
    "--border-strong": mix(p.surface, p.text, 0.34),
    "--focus": p.accent,
    "--shadow-focus": "0 0 0 3px " + p.accent,
    "--gold": p.accent,
    "--primary": p.accent,
    "--button-text": p.onAccent,
    "--text-2": p.muted,
    "--data-series-1": p.accent
  });
}
