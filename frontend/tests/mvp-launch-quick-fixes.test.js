import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

test("QF-03: ProtectedRoute detects questions-only subscribers from entitlements, not hardcoded plan_code prefix", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "frontend/src/components/auth/ProtectedRoute.jsx"),
    "utf8"
  );
  assert.equal(
    src.includes('startsWith("tripoli_y2_questions_")'),
    false,
    "ProtectedRoute must not hardcode tripoli_y2_questions_ plan_code prefix"
  );
  assert.match(src, /grant\.code\s*===\s*"questions\.access"/);
  assert.match(src, /grant\.code\s*===\s*"content\.premium"/);
  assert.match(src, /!freeAccessRoute/);
});

test("QF-04: StudyPlanEntry forwards examNotice and onRetryExams to StudyPlanV3 with bilingual retry alert", () => {
  const entry = fs.readFileSync(
    path.join(ROOT, "frontend/src/studyPlan/StudyPlanEntry.jsx"),
    "utf8"
  );
  assert.match(entry, /<StudyPlanV3[\s\S]*examNotice=\{examNotice\}[\s\S]*onRetryExams=\{retryExams\}/);

  const v3 = fs.readFileSync(
    path.join(ROOT, "frontend/src/studyPlan/v3/StudyPlanV3.jsx"),
    "utf8"
  );
  assert.match(v3, /examNotice\s*=\s*null/);
  assert.match(v3, /onRetryExams\s*=\s*null/);
  assert.match(v3, /data-testid="sp3-exam-error-banner"/);
  assert.match(v3, /data-testid="sp3-exam-retry-btn"/);
  assert.match(v3, /تعذّر تحميل جدول الامتحانات الرسمية/);
});

test("Fence 1 (UI): StarmoIntelligencePanel hides PlanPatch mutation button unless server enables it", () => {
  const src = fs.readFileSync(
    path.join(ROOT, "frontend/src/workspace/assistance/StarmoIntelligencePanel.jsx"),
    "utf8"
  );
  assert.match(
    src,
    /ctx\?\.plan_patch_mutations_enabled\s*===\s*true[\s\S]*data-testid="starmo-action-propose-patch"/
  );
});

test("QF-05 & QF-06: compose.production.yaml wires V3/MVP flags OFF/safe and mounts lockin_media on operations-scheduler", () => {
  const compose = fs.readFileSync(path.join(ROOT, "compose.production.yaml"), "utf8");
  assert.match(compose, /STUDY_PLAN_V3_ENABLED:\s*\$\{STUDY_PLAN_V3_ENABLED:-false\}/);
  assert.match(compose, /STUDY_PLAN_V3_USER_IDS:\s*\$\{STUDY_PLAN_V3_USER_IDS:-\}/);
  assert.match(
    compose,
    /STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP:\s*\$\{STUDY_PLAN_V3_SINGLE_ACTIVE_PLAN_MVP:-true\}/
  );
  assert.match(
    compose,
    /INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED:\s*\$\{INTELLIGENCE_PLAN_PATCH_MUTATIONS_ENABLED:-false\}/
  );
  const schedIdx = compose.indexOf("  operations-scheduler:");
  const scanIdx = compose.indexOf("  file-scan-worker:");
  assert.ok(schedIdx > 0 && scanIdx > schedIdx);
  const schedBlock = compose.slice(schedIdx, scanIdx);
  assert.match(schedBlock, /volumes:\s*\n\s*-\s*lockin_media:\/app\/media/);
  // Ensure read_only: true remains preserved in x-backend-common
  assert.match(compose, /read_only:\s*true/);
});
