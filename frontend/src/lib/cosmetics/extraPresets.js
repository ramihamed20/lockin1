/** Local design concepts only. No entitlements, prices or arbitrary asset URLs. */
const colors = [
  ["royal", "Royal", "ملكي", "#e6bd64", "#282218"],
  ["ocean", "Ocean", "المحيط", "#75c7e9", "#18354b"],
  ["forest", "Forest", "الغابة", "#86caa4", "#203b30"],
  ["galaxy", "Galaxy", "المجرة", "#b6a0ff", "#282044"],
  ["silver", "Silver", "فضي", "#c8cbd3", "#252832"],
  ["rose", "Rose", "وردي", "#f08498", "#3d202b"]
];
const tint = (rows) => rows.map((row, i) => [...row, ...colors[i].slice(3)]);
const seeds = {
  avatar: tint([
    ["cat-male-grayblue","Blue cat","القط الأزرق"], ["cat-female-calico","Calico cat","القط متعدد الألوان"],
    ["cat-male-orange","Orange cat","القط البرتقالي"], ["cat-male-tuxedo","Tuxedo cat","القط الأسود"],
    ["cat-female-lavender","Lavender cat","القط البنفسجي"], ["cat-female-pink","Pink cat","القط الوردي"]
  ]),
  companion: [["boy","Starmo","ستارمو","#75c7e9","#18354b"],["girl","Starsea","ستارسيا","#b6a0ff","#282044"]],
  accessory: tint([["star","Star","نجمة"],["moon","Moon","هلال"],["book","Book","كتاب"],["headphones","Headphones","سماعات"],["shield","Shield","درع"],["sparkle","Sparkle","بريق"]]),
  icon: colors.map(([id,...rest])=>["icon-"+id,...rest]),
  effect: [["orbit","Orbit","مدار","#b6a0ff","#282044"],["pulse","Pulse","نبض","#75c7e9","#18354b"],["spark","Starlight","ضوء النجوم","#e6bd64","#282218"]],
  scene: colors.map(([id,...rest])=>["scene-"+id,...rest])
};
export const EXTRA_KINDS = Object.freeze(["avatar","companion","accessory","icon","effect","scene"]);
export const EXTRA_PRESETS = Object.freeze(Object.fromEntries(EXTRA_KINDS.map(kind=>[
  kind,Object.freeze(seeds[kind].map(([id,en,ar,accent,base])=>Object.freeze({id,kind,en,ar,accent,base})))
])));
export function resolveExtra(kind,id) {
  if (!EXTRA_KINDS.includes(kind)) return null;
  return EXTRA_PRESETS[kind].find(item=>item.id===id)||EXTRA_PRESETS[kind][0];
}
export function initialExtraSelection() {
  return Object.fromEntries(EXTRA_KINDS.map(kind=>[kind,EXTRA_PRESETS[kind][0].id]));
}
