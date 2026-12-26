import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { canAccessRoute } from "../src/lib/authz.js";

const [memoryPage, kgAdmin, cqAdmin, apiClient, appJsx, navJs, studioAreasJs, opsAdminJsx] =
  await Promise.all([
    readFile(new URL("../src/pages/LearningMemory.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/admin/KnowledgeGraphAdmin.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/features/admin/ContentQualityAdmin.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/api/intelligence.js", import.meta.url), "utf8"),
    Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n")),
    readFile(new URL("../src/features/admin/navigation.js", import.meta.url), "utf8"),
    readFile(new URL("../src/lib/studioAreas.js", import.meta.url), "utf8"),
    readFile(new URL("../src/pages/OperationsAdmin.jsx", import.meta.url), "utf8"),
  ]);

test("P1 Student Learning Memory displays Unassessed for null scores and exposes EN/AR export & reset", () => {
  assert.match(memoryPage, /isNull \? tr\("Unassessed", "غير مُقيَّم"\)/);
  assert.match(memoryPage, /post_expiry_readonly_notice/);
  assert.match(memoryPage, /intelligenceApi\.exportMemory/);
  assert.match(memoryPage, /intelligenceApi\.resetMemory/);
  assert.match(memoryPage, /ConfirmDialog/);
  assert.match(appJsx, /path="\/memory"/);
  const student = { id: "u-1", roles: ["student"] };
  assert.equal(canAccessRoute(student, "/memory"), true);
  assert.equal(canAccessRoute(student, "/operations/admin/knowledge-graph", null), false);
  assert.equal(canAccessRoute(student, "/operations/admin/content-quality", null), false);
  assert.equal(
    canAccessRoute(student, "/operations/admin/knowledge-graph", { capabilities: ["content.view"] }),
    true
  );
  assert.equal(
    canAccessRoute(student, "/operations/admin/content-quality", { capabilities: ["content.view"] }),
    true
  );
});

test("P1 Admin 3.0 mounts Knowledge Graph and Content Quality under content.view/content.manage", () => {
  assert.match(navJs, /"knowledge-graph"/);
  assert.match(navJs, /"content-quality"/);
  assert.match(studioAreasJs, /\["knowledge-graph", "Knowledge Graph", "content\.view"/);
  assert.match(studioAreasJs, /\["content-quality", "Content Quality", "content\.view"/);
  assert.match(opsAdminJsx, /"knowledge-graph": <KnowledgeGraphAdmin/);
  assert.match(opsAdminJsx, /"content-quality": <ContentQualityAdmin/);
  assert.match(kgAdmin, /adminPublishConcept/);
  assert.match(kgAdmin, /adminCreateRelation/);
  assert.match(cqAdmin, /adminQuarantineFlag/);
  assert.match(cqAdmin, /adminRetryOutbox/);
});

test("P1 intelligence API client covers all student and admin endpoints via same-origin request()", () => {
  for (const endpoint of [
    "/intelligence/status",
    "/intelligence/memory",
    "/intelligence/memory/profile",
    "/intelligence/memory/export",
    "/intelligence/memory/reset",
    "/operations/admin/knowledge/concepts",
    "/operations/admin/knowledge/relations",
    "/operations/admin/intelligence/overview",
    "/operations/admin/intelligence/quality-flags",
  ]) {
    assert.ok(apiClient.includes(endpoint), `Missing endpoint ${endpoint}`);
  }
});
