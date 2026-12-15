import { validatePreviewPalette } from "./themePreview.js";

export function normalizePublishedThemes(payload, locale = "en") {
  if (!Array.isArray(payload?.results)) throw new Error("Invalid theme catalogue");
  const seen = new Set();
  return payload.results.flatMap((row) => {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id) ||
        !Number.isSafeInteger(row.version) || row.version < 1 ||
        !["active", "retired"].includes(row.status) ||
        typeof row.title_en !== "string" || typeof row.title_ar !== "string") return [];
    const palette = validatePreviewPalette(row.palette);
    if (!palette) return [];
    const ownershipId = typeof row.ownership_id === "string" && row.ownership_id
      ? row.ownership_id : null;
    if (row.status === "retired" && !ownershipId) return [];
    seen.add(row.id);
    return [Object.freeze({
      id: row.id, name: locale === "ar" ? row.title_ar : row.title_en,
      version: row.version, palette, ownershipId
    })];
  });
}
