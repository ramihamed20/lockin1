import assert from "node:assert/strict";
import test from "node:test";
import { readWrittenDraft, writeWrittenDraft, writtenDraftKey } from "../src/lib/writtenAnswerDraft.js";

const question = { id: "question", kind: "complete", response_slots: 2 };

test("restores the draft for the same account and question, then clears it", (t) => {
  const storage = new Map();
  globalThis.window = {
    sessionStorage: {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key)
    }
  };
  t.after(() => { delete globalThis.window; });
  const key = writtenDraftKey("student", question);
  const values = ["المينا", "Dentin"];
  assert.equal(writeWrittenDraft(key, values), true);
  assert.deepEqual(readWrittenDraft(key, 2, 600), values);
  assert.deepEqual(readWrittenDraft(writtenDraftKey("another", question), 2, 600), ["", ""]);
  assert.deepEqual(readWrittenDraft(writtenDraftKey("student", { ...question, id: "other" }), 2, 600), ["", ""]);
  assert.deepEqual(readWrittenDraft(key, 1, 600), [""]);
  assert.deepEqual(readWrittenDraft(key, 2, 2), ["", ""]);
  assert.equal(writeWrittenDraft(key, []), true);
  assert.deepEqual(readWrittenDraft(key, 2, 600), ["", ""]);
});

test("ignores malformed drafts and handles unavailable session storage", (t) => {
  globalThis.window = {
    sessionStorage: {
      getItem: () => "{",
      setItem: () => { throw new Error("Storage unavailable"); }
    }
  };
  t.after(() => { delete globalThis.window; });
  const key = writtenDraftKey("student", question);
  assert.deepEqual(readWrittenDraft(key, 2, 600), ["", ""]);
  assert.equal(writeWrittenDraft(key, ["Enamel", ""]), false);
  assert.equal(writeWrittenDraft(writtenDraftKey(null, question), ["Enamel"]), false);
});
