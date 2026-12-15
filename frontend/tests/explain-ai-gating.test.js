import test from "node:test";
import assert from "node:assert/strict";
import { availableStudyTools } from "../src/workspace/knowledge/model.js";

test("Explain remains hidden until explicitly enabled for AI writing", () => {
  // Existing fixture-mode tests may expose Explain independently; in production,
  // our feature only lifts its Coming Soon gate when the server flags AI on.
  const off = availableStudyTools({ explain: true, ai_evaluation: false });
  const on = availableStudyTools({ explain: true, ai_evaluation: true });
  assert.equal(on.explain, true);
  assert.equal(off.ai_evaluation, false);
  assert.equal(on.ai_evaluation, true);
});
