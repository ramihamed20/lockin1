export const WRITTEN_SCHEMA = "lockin.written.v1";

/** @param {{subject?: string, complete?: number, enumerate?: number, explain?: number}} options */
export function buildWrittenQuestionPrompt({ subject = "Selected subject", complete = 10, enumerate = 10, explain = 10 } = {}) {
  const example = {
    schema_version: WRITTEN_SCHEMA,
    questions: [
      {
        kind: "complete", response_slots: 2,
        prompt: "The cells that form enamel are ___, while those that form dentin are ___.",
        reference_answer: "Ameloblasts; odontoblasts.",
        rubric: [
          { concept: "Blank 1: enamel-forming cells", points: "5.0", phrases: ["ameloblasts", "ameloblast"] },
          { concept: "Blank 2: dentin-forming cells", points: "5.0", phrases: ["odontoblasts", "odontoblast"] }
        ]
      },
      {
        kind: "enumerate", response_slots: 2,
        prompt: "Enumerate two functions of the dental pulp.",
        reference_answer: "Formation of dentin; sensory function.",
        rubric: [
          { concept: "Formation of dentin", points: "5.0", phrases: ["formation of dentin", "dentin formation", "forms dentin"] },
          { concept: "Sensory function", points: "5.0", phrases: ["sensory function", "pain sensation", "transmits pain"] }
        ]
      },
      {
        kind: "explain", response_slots: 1,
        prompt: "Why is enamel highly resistant to wear?",
        reference_answer: "It has a high mineral content and is rich in hydroxyapatite.",
        rubric: [
          { concept: "High mineral content", points: "6.0", phrases: ["high mineral content", "highly mineralized", "highly mineralised"] },
          { concept: "Hydroxyapatite-rich composition", points: "4.0", phrases: ["rich in hydroxyapatite", "mostly hydroxyapatite"] }
        ]
      }
    ]
  };
  return [
    "You are preparing Written Questions for Lock-in, a university dentistry and medicine learning platform.",
    "Subject: " + String(subject),
    "I will supply relevant sheets, course materials and/or authentic previous exam questions. Read all supplied material before writing.",
    "Generate exactly " + (complete + enumerate + explain) + " questions: " + complete + " Complete, " + enumerate + " Enumerate, and " + explain + " Explain/Mention. Use only the selected source material. If the source cannot support the requested number, do not invent content: request more material before returning a batch.",
    "",
    "QUESTION TYPES",
    "1. complete (أكمل): one or two inline blanks, each written EXACTLY as three underscores ___. response_slots equals the number of blanks. Rubric order MUST match blank order. Each blank accepts a term or a short phrase.",
    "2. enumerate (عدّد): the prompt specifies exactly how many distinct points are required, from 1 to 10. response_slots equals that number. Use exactly one independent criterion per expected point. Answers may be in any order. If more valid answers exist than requested, ask for all expected points or narrow the prompt; do not unfairly reject valid alternatives.",
    "3. explain (علّل / اذكر): ask for a reason, definition, comparison, mechanism or free written answer. response_slots is always 1. Use 1–12 independent concepts. Do not require exact wording if the meaning is equivalent.",
    "",
    "RUBRIC AND GRADING",
    "Each question is worth exactly 10.0 marks. Every criterion contains concept, points and phrases. Use positive decimal marks in increments of 0.1 totaling exactly 10.0. Use 1–6 accepted phrases per concept. Each phrase must convey the intended correct meaning rather than a generic keyword. Include textbook synonyms, equivalent English spellings and genuinely equivalent Arabic or mixed medical wording where appropriate.",
    "For Explain/Mention, include multi-word phrases that express the idea or relationship being tested. Use Complete for a question answered by a single term. A single-term Explain/Mention phrase requires review and cannot earn local credit. Avoid overlapping or identical normalized phrases across criteria, ambiguous abbreviations and opposing medical terms. Do not add intentionally misspelled terms. Valid spelling variants may be listed. Distinct concepts earn marks once; repeated words or list entries do not earn extra marks.",
    "Unresolved paraphrases are evaluated selectively by AI or staff. The rubric is authoritative. Never instruct the grader to ignore it. Provide a complete model answer that a human reviewer can verify against the rubric. No invented facts, unsupported answers, duplicate questions, MCQ or true/false.",
    "Use the course language, normally English medical terminology. Prompt max 1200 characters; reference_answer max 2000; concept max 180; each phrase max 120. All strings must be nonempty. Do not include student identities, credentials, page IDs or unrelated material.",
    "",
    "OUTPUT",
    "Return a SINGLE valid JSON object only, without Markdown fences, commentary, extra keys, trailing commas or comments. schema_version must be lockin.written.v1. questions must contain 1–50 objects with ONLY kind, response_slots, prompt, reference_answer, rubric. Each rubric object contains ONLY concept, points, phrases. The following is a format example, not content to copy unless supported by the supplied source. Import saves drafts only; an administrator reviews and publishes.",
    JSON.stringify(example, null, 2),
    "",
    "Before returning JSON, verify exact question counts, blank counts, unique prompts, distinct concepts, that all marks sum to 10.0, and each answer against the supplied material."
  ].join("\n");
}
