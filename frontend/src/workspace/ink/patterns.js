export const PATTERNS = {
  flat: null,
  dashed: [3, 2],
  dotted: [.04, 1.85],
  rhythm: [3, 1.7, .04, 1.7],
  blocks: [1.4, 1.4]
};

export function inkPattern(value) {
  return typeof value === "string" && Object.hasOwn(PATTERNS, value) ? value : "solid";
}
