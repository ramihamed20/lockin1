// Cohort codes repeat across universities. Never collapse unrelated curricula.
export function materialYearKey(material) {
  const cohort = material?.cohort;
  return cohort?.program_code && cohort?.cohort_code
    ? JSON.stringify([cohort.program_code, cohort.cohort_code])
    : "unclassified";
}

export function materialYearPath(material) {
  return "/materials?" + new URLSearchParams({ year: materialYearKey(material) });
}

export function groupMaterialYears(materials) {
  const years = new Map();
  for (const material of materials) {
    const key = materialYearKey(material);
    if (!years.has(key)) years.set(key, { key, cohort: material.cohort, materials: [] });
    years.get(key).materials.push(material);
  }
  return Array.from(years.values());
}

export function materialYearLabel(cohort, ar = false) {
  if (!cohort) return ar ? "مواد أخرى" : "Other materials";
  const code = cohort.cohort_code || "";
  const year = /^year-(\d+)$/.exec(code);
  const title = year
    ? (ar ? "السنة " : "Year ") + year[1]
    : /^\d+$/.test(code) ? (ar ? "دفعة " : "Cohort ") + code
    : cohort.name || code;
  const program = cohort.program_code || "";
  const universities = {
    "dentistry-tripoli": ["Dentistry · Tripoli", "طب الأسنان · طرابلس"],
    "dentistry-benghazi": ["Dentistry · Benghazi", "طب الأسنان · بنغازي"],
    "dentistry-zawiya": ["Dentistry · Zawiya", "طب الأسنان · الزاوية"],
    "human-medicine": ["Human Medicine", "الطب البشري"]
  };
  return [title, universities[program]?.[ar ? 1 : 0] || program].filter(Boolean).join(" · ");
}
