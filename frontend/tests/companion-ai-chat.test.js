import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("StudyCompanion exposes Starmo/Starsea AI chat wired to intelligenceApi.starmoMessage", async () => {
  const [companion, chat, api, css] = await Promise.all([
    readFile(new URL("../src/workspace/assistance/StudyCompanion.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/assistance/CompanionAiChat.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/api/intelligence.js", import.meta.url), "utf8"),
    readFile(new URL("../src/workspace/assistance/study-companion.css", import.meta.url), "utf8")
  ]);

  assert.match(companion, /import \{ CompanionAiChat \} from "\.\/CompanionAiChat\.jsx"/);
  assert.match(companion, /surface === "chat" && <CompanionAiChat/);
  assert.match(companion, /data-testid="companion-settings-ai-chat"/);
  assert.match(chat, /intelligenceApi\.starmoMessage\(/);
  assert.match(chat, /surface:\s*"sheet_chat"/);
  assert.match(chat, /companionKey = character === "girl" \? "starsea" : "starmo"/);
  assert.doesNotMatch(companion, /studyAssistanceApi|TypedExplanation|study-companion-saved/);
  for (const field of ["documentId", "versionId", "fileId", "edition", "view"]) {
    assert.ok(chat.includes("readerSource." + field));
  }
  assert.match(api, /\/intelligence\/starmo\/message/);
  assert.match(api, /options\.document_id/);
  assert.match(api, /options\.companion/);
  assert.match(css, /\.study-companion-chat-messages/);
  assert.match(css, /\.study-companion-mode-tabs/);
});
