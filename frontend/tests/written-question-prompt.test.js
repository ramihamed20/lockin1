import assert from "node:assert/strict";
import test from "node:test";
import { buildWrittenQuestionPrompt, WRITTEN_SCHEMA } from "../src/lib/writtenQuestionPrompt.js";

test("written generation prompt uses the server schema, exact counts and draft-only import", () => {
  const prompt = buildWrittenQuestionPrompt({ subject: "Histology", complete: 4, enumerate: 3, explain: 2 });
  assert.match(prompt, /Subject: Histology/);
  assert.match(prompt, /exactly 9 questions: 4 Complete, 3 Enumerate, and 2 Explain/);
  assert.match(prompt, /drafts only/);
  const example = JSON.parse(prompt.slice(prompt.indexOf('{\n  "schema_version"'), prompt.lastIndexOf("\n\nBefore returning JSON")));
  assert.equal(example.schema_version, WRITTEN_SCHEMA);
  for (const question of example.questions) {
    assert.equal(question.rubric.reduce((sum, row) => sum + Number(row.points), 0), 10);
    if (question.kind === "complete") assert.equal(question.prompt.split("___").length - 1, question.response_slots);
    if (question.kind === "enumerate") assert.equal(question.rubric.length, question.response_slots);
    if (question.kind === "explain") assert.equal(question.response_slots, 1);
  }
});
