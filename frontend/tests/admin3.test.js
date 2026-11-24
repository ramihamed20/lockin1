import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { ADMIN3_SECTIONS, resolveAdmin3Route, searchAdmin3Commands, visibleAdmin3Sections } from "../src/admin3/lib/admin3Nav.js";
import { createAdmin3Translator } from "../src/admin3/lib/admin3I18n.js";
import { canAccessRoute } from "../src/lib/authz.js";

const FULL_ADMIN = {
  capabilities: [
    "overview.view", "content.view", "content.manage", "assessments.view", "assessments.manage",
    "users.view", "users.manage", "payments.view", "payments.manage", "subscriptions.view",
    "subscriptions.manage", "notifications.view", "notifications.manage", "moderation.view",
    "moderation.manage", "analytics.view", "audit.view", "reports.export",
    "system_health.view", "configuration.view", "configuration.manage", "operational_roles.manage"
  ]
};

test("Admin 3.0 exposes all 10 required sections and maps every legacy route cleanly", () => {
  assert.equal(ADMIN3_SECTIONS.length, 10);
  assert.equal(visibleAdmin3Sections(FULL_ADMIN).length, 10);

  // Legacy routes map into consolidated Admin 3.0 workspaces with exact sub-tabs
  assert.equal(resolveAdmin3Route("purchases", FULL_ADMIN).section.key, "finance");
  assert.equal(resolveAdmin3Route("purchases", FULL_ADMIN).subTab, "payments");
  assert.equal(resolveAdmin3Route("subscriptions", FULL_ADMIN).section.key, "finance");
  assert.equal(resolveAdmin3Route("subscriptions", FULL_ADMIN).subTab, "subscriptions");
  assert.equal(resolveAdmin3Route("notifications", FULL_ADMIN).section.key, "communication");
  assert.equal(resolveAdmin3Route("feedback", FULL_ADMIN).subTab, "suggestions");
  assert.equal(resolveAdmin3Route("reports", FULL_ADMIN).subTab, "reports");
  assert.equal(resolveAdmin3Route("audit", FULL_ADMIN).section.key, "system");
  assert.equal(resolveAdmin3Route("audit", FULL_ADMIN).subTab, "audit");
  assert.equal(resolveAdmin3Route("exports", FULL_ADMIN).subTab, "exports");
  assert.equal(resolveAdmin3Route("settings", FULL_ADMIN).subTab, "config");
  assert.equal(resolveAdmin3Route("intelligence", FULL_ADMIN).section.key, "intelligence");
});

test("Admin 3.0 routes and Command Palette strictly enforce operational capabilities", () => {
  const user = { id: "00000000-0000-4000-8000-000000000901", roles: ["student"] };
  const financeOnly = { capabilities: ["payments.view"] };
  assert.equal(canAccessRoute(user, "/operations/admin/finance", financeOnly), true);
  assert.equal(canAccessRoute(user, "/operations/admin/intelligence", financeOnly), false);
  assert.equal(canAccessRoute(user, "/operations/admin/intelligence", { capabilities: ["content.view"] }), true);
  assert.equal(canAccessRoute(user, "/operations/admin/intelligence", { capabilities: ["analytics.view"] }), true);

  const tr = createAdmin3Translator("en");
  const cmds = searchAdmin3Commands("settings", financeOnly, [], tr);
  assert.equal(cmds.some((c) => c.to === "/operations/admin/settings"), false);

  const arTr = createAdmin3Translator("ar");
  const arCmds = searchAdmin3Commands("جاهزية", FULL_ADMIN, [], arTr);
  assert.ok(arCmds.some((c) => c.to === "/operations/admin/intelligence"));
});

test("Admin 3.0 layout is fully decoupled from student Shell and uses lazy feature chunks", async () => {
  const [shellSource, admin3Source, intelSource] = await Promise.all([
    readFile(new URL("../src/components/layout/index.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/admin3/Admin3App.jsx", import.meta.url), "utf8"),
    readFile(new URL("../src/admin3/features/QualityIntelligenceFeature.jsx", import.meta.url), "utf8")
  ]);

  assert.match(shellSource, /if \(inLockInSession \|\| location\.pathname\.endsWith\("\/workspace"\) \|\| studio\) \{\s*return children;/);
  assert.match(admin3Source, /lazyWithRecovery\(\(\) => import\("\.\/features\/CommandCenterFeature\.jsx"\)\)/);
  assert.match(admin3Source, /lazyWithRecovery\(\(\) => import\("\.\/features\/QualityIntelligenceFeature\.jsx"\)\)/);
  assert.match(admin3Source, /<AdminShell/);
  assert.match(intelSource, /adminControlApi\.learningIntelligence/);
  assert.doesNotMatch(intelSource, /Math\.random|mockMetric|fakeMetric/);
});
