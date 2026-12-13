import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { STUDY_PLAN_V3_MESSAGES, sp3Text } from "../src/studyPlan/v3/studyPlanV3Copy.js";
import { canAccessRoute } from "../src/lib/authz.js";
import { STUDIO_AREAS, adminEntryPath } from "../src/lib/studioAreas.js";
import { departments, titles } from "../src/features/admin/navigation.js";

test("Study Plan 3.0 AR and EN translations have complete key parity and exclude Flash Cards", () => {
  const enKeys = Object.keys(STUDY_PLAN_V3_MESSAGES.en).sort();
  const arKeys = Object.keys(STUDY_PLAN_V3_MESSAGES.ar).sort();
  assert.deepEqual(arKeys, enKeys);
  assert.ok(enKeys.length >= 100);

  for (const locale of ["en", "ar"]) {
    for (const key of enKeys) {
      const val = STUDY_PLAN_V3_MESSAGES[locale][key];
      assert.equal(typeof val, "string");
      assert.ok(val.trim().length > 0, `Empty translation for ${locale}.${key}`);
      assert.doesNotMatch(val, /flash\s*cards?/i, `Flash Cards excluded by owner decision (${locale}.${key})`);
    }
  }

  assert.equal(sp3Text("en", "pagesRange", { start: 3, end: 8 }), "pp. 3–8");
  assert.equal(sp3Text("ar", "assistantQuota", { remaining: 4, limit: 5 }), "المتبقي اليوم: 4 من 5 رسائل");
});

test("Admin 3.0 Study Plan route enforces study_plan.view capability and bilingual navigation", () => {
  const operator = { id: "op-1", roles: ["student"] };
  assert.equal(canAccessRoute(operator, "/operations/admin/study-plan", { capabilities: ["study_plan.view"] }), true);
  assert.equal(canAccessRoute(operator, "/operations/admin/study-plan", { capabilities: ["overview.view"] }), false);
  assert.equal(canAccessRoute(operator, "/operations/admin/study-plan", { capabilities: [] }), false);
  assert.equal(adminEntryPath({ capabilities: ["study_plan.view"] }), "/operations/admin/study-plan");

  assert.ok(STUDIO_AREAS.some(([key, , cap]) => key === "study-plan" && cap === "study_plan.view"));
  assert.ok(departments.flatMap(([, , keys]) => keys).includes("study-plan"));
  assert.ok(titles["study-plan"]?.[0] && titles["study-plan"]?.[1]);
});

test("Study Plan 3.0 entry lazy-loads v3 and splits Analytics, Assistant, and Wizard chunks", async () => {
  const entry = await readFile(new URL("../src/studyPlan/StudyPlanEntry.jsx", import.meta.url), "utf8");
  assert.match(entry, /lazyWithRecovery\(\(\) => import\("\.\/v3\/StudyPlanV3\.jsx"\)\)/);
  assert.match(entry, /studyPlanV3Api\.getToday/);
  assert.match(entry, /<StudyPlan\b/);

  const v3 = await readFile(new URL("../src/studyPlan/v3/StudyPlanV3.jsx", import.meta.url), "utf8");
  assert.match(v3, /lazyWithRecovery\(\(\) => import\("\.\/PlanWizardModal\.jsx"\)\)/);
  assert.match(v3, /lazyWithRecovery\(\(\) => import\("\.\/AnalyticsPanel\.jsx"\)\)/);
  assert.match(v3, /lazyWithRecovery\(\(\) => import\("\.\/AssistantDrawer\.jsx"\)\)/);
  assert.doesNotMatch(v3, /flash\s*cards?/i);
});

test("Study Plan 3.0 deep links wire exact question batches, Active Study page range, and v3 offline progress", async () => {
  const questions = await readFile(new URL("../src/pages/Questions.jsx", import.meta.url), "utf8");
  assert.match(questions, /searchParams\.get\("plan_task"\)/);
  assert.match(questions, /searchParams\.get\("question_ids"\)/);

  const catalogApi = await readFile(new URL("../src/api/catalogWorkspace.js", import.meta.url), "utf8");
  assert.match(catalogApi, /params\.set\("plan_task", planTask\)/);
  assert.match(catalogApi, /params\.set\("question_ids", questionIds\)/);

  const focusApi = await readFile(new URL("../src/api/focus.js", import.meta.url), "utf8");
  assert.match(focusApi, /page_start: pageStart, page_end: pageEnd/);

  const offlinePlan = await readFile(new URL("../src/offline/studyPlan.js", import.meta.url), "utf8");
  assert.match(offlinePlan, /v3\\\/tasks\\\/\[a-f0-9-\]\{36\}\\\/progress/);
});

test("Admin 3.0 StudyPlanAdmin enforces manage and rollout capabilities on real endpoints", async () => {
  const adminPanel = await readFile(new URL("../src/features/admin/StudyPlanAdmin.jsx", import.meta.url), "utf8");
  assert.match(adminPanel, /hasOperationalCapability\(operationsSession, "study_plan\.manage"\)/);
  assert.match(adminPanel, /hasOperationalCapability\(operationsSession, "study_plan\.rollout"\)/);
  assert.match(adminPanel, /k_anonymity_met/);
  assert.match(adminPanel, /adminControlApi\.studyPlanOverview/);
  assert.match(adminPanel, /adminControlApi\.updateStudyPlanRollout/);
  assert.match(adminPanel, /adminControlApi\.updateStudyPlanAiControl/);
});

test("StudyPlanEntry passes examPeriods to StudyPlanV3 and PlanWizardModal without undefined reference", async () => {
  const entry = await readFile(new URL("../src/studyPlan/StudyPlanEntry.jsx", import.meta.url), "utf8");
  assert.match(entry, /<StudyPlanV3[\s\S]*?examPeriods=/);

  const v3 = await readFile(new URL("../src/studyPlan/v3/StudyPlanV3.jsx", import.meta.url), "utf8");
  assert.match(v3, /export default function StudyPlanV3\(\{[\s\S]*?examPeriods\s*=\s*\[\]/);
  assert.match(v3, /<PlanWizardModal[\s\S]*?examPeriods=\{examPeriods\}/);
});

test("StudyPlanSettings strips hidden legacy weekly_minutes and non-zero date_minutes overrides", async () => {
  const settingsSource = await readFile(
    new URL("../src/studyPlan/v3/StudyPlanSettings.jsx", import.meta.url),
    "utf8"
  );
  assert.match(settingsSource, /weekly_minutes:\s*\{\}/);
  assert.match(settingsSource, /Number\(minutes\)\s*===\s*0/);
  assert.match(settingsSource, /return Number\(draft\.daily_minutes\)\s*>\s*480/);
});

