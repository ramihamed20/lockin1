/** Design-only local presets. No prices, entitlements, external assets, or user data. */
const seed = {
  frame: [
    ["gold-ring", "Royal Gold", "الذهبي الملكي", "#e6bd64", "#57421f", "double"],
    ["ocean-ring", "Ocean", "المحيط", "#75c7e9", "#21465a", "solid"],
    ["forest-ring", "Forest", "الغابة", "#86caa4", "#244738", "dashed"],
    ["galaxy-ring", "Galaxy", "المجرة", "#b6a0ff", "#42306d", "double"],
    ["silver-ring", "Silver", "الفضي", "#c8cbd3", "#414752", "solid"],
    ["rose-ring", "Rose", "الوردي", "#f08498", "#6b3041", "dashed"]
  ],
  banner: [
    ["night-sky", "Night Sky", "سماء الليل", "#b6a0ff", "#282044", "stars"],
    ["ocean-wave", "Ocean Wave", "موج المحيط", "#75c7e9", "#18354b", "waves"],
    ["golden-lines", "Golden Lines", "خطوط ذهبية", "#e6bd64", "#282218", "lines"],
    ["forest-leaves", "Forest Leaves", "أوراق الغابة", "#86caa4", "#203b30", "leaves"],
    ["arctic-grid", "Arctic Grid", "شبكة القطب", "#91c8da", "#26394b", "grid"],
    ["rose-orbit", "Rose Orbit", "مدار وردي", "#f08498", "#3d202b", "orbit"]
  ],
  timer: [
    ["classic-timer", "Classic", "كلاسيكي", "#e6bd64", "#282218", "ring"],
    ["ocean-timer", "Ocean", "المحيط", "#75c7e9", "#18354b", "ring"],
    ["minimal-timer", "Minimal", "بسيط", "#c8cbd3", "#191b20", "bar"],
    ["galaxy-timer", "Galaxy", "المجرة", "#b6a0ff", "#282044", "segments"],
    ["forest-timer", "Forest", "الغابة", "#86caa4", "#203b30", "bar"],
    ["rose-timer", "Rose", "الوردي", "#f08498", "#3d202b", "segments"]
  ]
};

export const DECORATION_KINDS = Object.freeze(["frame", "banner", "timer"]);
export const DECORATION_PRESETS = Object.freeze(Object.fromEntries(
  DECORATION_KINDS.map((kind) => [kind, Object.freeze(seed[kind].map(
    ([id, en, ar, accent, base, design]) => Object.freeze({ id, kind, en, ar, accent, base, design })
  ))])
));

export function resolveDecoration(kind, id) {
  if (!DECORATION_KINDS.includes(kind)) return null;
  const entries = DECORATION_PRESETS[kind];
  return entries.find((entry) => entry.id === id) ?? entries[0];
}

export function initialDecorationSelection() {
  return Object.fromEntries(DECORATION_KINDS.map((kind) => [kind, DECORATION_PRESETS[kind][0].id]));
}
