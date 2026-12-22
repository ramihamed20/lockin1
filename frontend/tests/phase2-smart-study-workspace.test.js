import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { navItems, railExtraItems } from "../src/lib/constants.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("Phase 2 Smart Study Workspace promotes Study Plan to primary and deduplicates railExtraItems", () => {
  const studyPlan = navItems.find((item) => item.path === "/study-plan");
  assert.equal(studyPlan?.primary, true);
  assert.equal(railExtraItems.some((item) => item.path === "/notifications"), false);
  assert.equal(railExtraItems.some((item) => item.path === "/settings"), false);
  assert.equal(railExtraItems.some((item) => item.path === "/paper-workspace"), true);
});

test("Phase 2 Shell includes collapsible sidebar, Active Subjects, 4-theme quick picker, and language switch", () => {
  const layout = fs.readFileSync(path.join(frontendRoot, "src/components/layout/index.jsx"), "utf8");
  assert.match(layout, /SidebarActiveSubjects/);
  assert.match(layout, /sidebarCollapsed/);
  assert.match(layout, /theme-picker-popover/);
  assert.match(layout, /setLocale\(locale === "ar" \? "en" : "ar"\)/);
});

test("Phase 2 Dashboard integrates real Study Plan 3.0, Starmo contextual strip, Subject Progress, and Quick Tools", () => {
  const dashboard = fs.readFileSync(path.join(frontendRoot, "src/pages/Dashboard.jsx"), "utf8");
  assert.match(dashboard, /\/study-plan\/v3\/today/);
  assert.match(dashboard, /SmartToolsStrip/);
  assert.match(dashboard, /StudyPlanTodayCard/);
  assert.match(dashboard, /SubjectProgressCard/);
  assert.match(dashboard, /ContextualIntelligenceStrip surface="home" limit=\{1\} compact/);
});

test("Phase 2 tokens.css enables self-hosted LockinArabic font and notification-bell.css mirrors RTL chevron", () => {
  const tokens = fs.readFileSync(path.join(frontendRoot, "src/styles/tokens.css"), "utf8");
  const notifCss = fs.readFileSync(path.join(frontendRoot, "src/components/notifications/notification-bell.css"), "utf8");
  assert.match(tokens, /font-family:\s*"LockinArabic"/);
  assert.match(notifCss, /\[dir="rtl"\]\s*\.notification-view-all svg/);
});
