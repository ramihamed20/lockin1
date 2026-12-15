import assert from "node:assert/strict";
import test from "node:test";
import { buildWrittenExamPrompt, WRITTEN_EXAM_SCHEMA } from "../src/lib/writtenExamPrompt.js";

test("written exam generator emits the v2 shape and anchors generation to the sheet", () => {
  const prompt = buildWrittenExamPrompt({ subject: "Anatomy", sheet: "Sheet A", title: "Shoulder exam", counts: { mention: 2, discuss: 3, complete: 5 }, total: 20 });
  assert.match(prompt, /2 Mention, 3 Discuss, and 5 Complete/);
  assert.match(prompt, /Sheet A/);
  assert.match(prompt, /rubric must sum to 10 points/);
  const sample = JSON.parse(prompt.slice(prompt.indexOf('\n{\n') + 1));
  assert.equal(sample.schema_version, WRITTEN_EXAM_SCHEMA);
  assert.equal(sample.total, 20);
  assert.ok(sample.questions[0].source_quote);
});
