export const WRITTEN_EXAM_SCHEMA = "lockin.written-exam.v2";

export function buildWrittenExamPrompt({ subject, sheet, title, counts, total }) {
  const sample = {
    schema_version: WRITTEN_EXAM_SCHEMA, title, total,
    questions: [{
      kind: "complete", response_slots: 1, ordered: false,
      prompt: "The shoulder blade is also called the ___ .", reference_answer: "Scapula",
      source_quote: "The shoulder blade is also called the scapula.",
      rubric: [{ concept: "Scapula", points: 10, phrases: ["scapula", "لوح الكتف"] }],
    }],
  };
  return [
    `Create an exam for the Lock-in subject ${JSON.stringify(subject)}, sheet ${JSON.stringify(sheet)}.`,
    `Use exactly ${counts.mention} Mention, ${counts.discuss} Discuss, and ${counts.complete} Complete questions.`,
    `The exam title is ${JSON.stringify(title)} and its final total is ${total}. Every question rubric must sum to 10 points.`,
    "Use only the teacher-provided sheet text. Do not add outside facts or unsupported conclusions. If there is insufficient evidence, return an error describing what is missing instead of inventing questions or quoting fake passages.",
    "For each question include a verbatim source_quote supporting the question, reference answer and scientific rubric. Use different prompts and separate non-overlapping criteria. Use one decimal place or fewer per criterion.",
    "mention: 1–10 separate points with a criterion per point. Set ordered true only if the question requires order. Aliases and conventional abbreviations belong in phrases.",
    "discuss: response_slots is 1. Use independently assessable scientific concepts with phrases that express their meaning. ordered is false.",
    "complete: 1–10 blanks represented by three underscores ___, with one criterion per blank in the same order. ordered is false.",
    "Return one JSON object in the shape below. The sample illustrates format only. Do not include sample content unless the supplied sheet supports it. Rubric phrases may use reviewed Arabic/English synonyms and standard abbreviations. Do not include percentages, student data, other keys or Markdown.",
    JSON.stringify(sample, null, 2),
  ].join("\n\n");
}
