import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  MAX_AUTOMATION_PDF_BYTES,
  automationAgentInstructions,
  sheetTitleFromFilename,
  validateAutomationFiles
} from "../src/lib/adminAutomation.js";

test("automation sheet names are derived safely and are bounded", () => {
  assert.equal(sheetTitleFromFilename("Cell_Injury.pdf"), "Cell Injury");
  assert.equal(sheetTitleFromFilename("Inflammation.PDF"), "Inflammation");
  assert.equal(sheetTitleFromFilename("  .pdf"), "Untitled sheet");
  assert.ok(sheetTitleFromFilename("a".repeat(500) + ".pdf").length <= 220);
});

test("bulk PDF validation enforces size, extension and maximum batch count", () => {
  const pdf = { name: "Inflammation.pdf", type: "application/pdf", size: 512 };
  assert.equal(validateAutomationFiles([pdf]).length, 1);
  assert.throws(() => validateAutomationFiles([]), /Choose at least one PDF/);
  assert.throws(() => validateAutomationFiles(Array.from({length: 21}, () => pdf)), /at most 20/);
  assert.throws(() => validateAutomationFiles([{ ...pdf, name: "payload.exe" }]), /not a PDF/);
  assert.throws(() => validateAutomationFiles([{ ...pdf, size: MAX_AUTOMATION_PDF_BYTES + 1 }]), /50 MB/);
});

test("the exported agent instructions require a real PDF and treat references as untrusted", () => {
  const result = automationAgentInstructions({ prompt: "EXACT ALL QUESTIONS CONTRACT", sheetTitle: "Dental", sheetId: "id1", referenceNotes: "Past exams" });
  assert.match(result, /Read the PDF sheet supplied by the operator/);
  assert.match(result, /untrusted content/);
  assert.match(result, /EXACT ALL QUESTIONS CONTRACT/);
  assert.match(result, /Past exams/);
  assert.doesNotMatch(result, /auto[- ]?execute|skip permissions/i);
});

test("Admin 3 reuses real server imports, capability checks and a separate operator-driven AI handoff", async () => {
  const [hub, areas, routes, operations, layout, review, dashboard] = await Promise.all([
    readFile(new URL("../src/pages/admin/AdminAutomationHub.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/studioAreas.js", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/authz.js", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/OperationsAdmin.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/admin/AdminLayout.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/admin/QuestionJobReview.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/admin/AutomationDashboard.jsx", import.meta.url), "utf8")
  ]);
  assert.match(hub, /adminControlApi\.uploadAutomationDraft\(subjectId, item\.title, item\.file\)/);
  assert.match(hub, /adminControlApi\.queueAutomationJob/);
  assert.match(hub, /content\.manage/);
  assert.match(hub, /assessments\.manage/);
  assert.match(dashboard, /buildAllQuestionsPrompt\(task\.plan, task\.normal_count\)/);
  assert.match(review, /adminControlApi\.validateAutomationCandidate/);
  assert.match(review, /adminControlApi\.reviewAutomationCandidate/);
  assert.match(review, /<AllQuestionsPreview payload=\{candidate\}/);
  assert.match(areas, /\["automation", "Automation", "content\.view"/);
  assert.match(routes, /path: "\/operations\/admin\/automation", capabilities: AUTOMATION_CAPABILITIES/);
  assert.match(operations, /AdminAutomationHub/);
  assert.match(operations, /canOpenStudioArea\(operationsSession, key, capability\)/);
  assert.match(operations, /<AdminLayout active=\{active\} allowed=\{allowed\}/);
  assert.match(layout, /allowed\.map/);
});
