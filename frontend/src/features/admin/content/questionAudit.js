const normalized = text => String(text || "").trim().toLowerCase().replace(/\s+/g, " ");

export function questionAudit(rows) {
  const groups = new Map();
  let missingExplanation = 0;
  let missingPage = 0;
  for (const row of rows) {
    if (!normalized(row.explanation)) missingExplanation++;
    if (row.source_page == null) missingPage++;
    const prompt = normalized(row.question);
    if (!prompt) continue;
    const key = JSON.stringify([row.sheet_id, row.question_type, prompt]);
    const group = groups.get(key) || { prompt: row.question, count: 0, answers: new Set() };
    const choices = row.choices || [];
    if (choices.length) {
      group.answers.add(JSON.stringify(choices.filter(c => c.is_correct).map(c => normalized(c.text)).sort()));
    }
    group.count++;
    groups.set(key, group);
  }
  return { missingExplanation, missingPage, duplicates: [...groups.values()].filter(g => g.count > 1) };
}
