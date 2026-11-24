import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const admin3App = await readFile(new URL("../src/admin3/Admin3App.jsx", import.meta.url), "utf8");
const commandCenter = await readFile(new URL("../src/admin3/features/CommandCenterFeature.jsx", import.meta.url), "utf8");
const adminShell = await readFile(new URL("../src/admin3/layout/AdminShell.jsx", import.meta.url), "utf8");
const styles = (await readFile(new URL("../src/pages/creator-studio.css", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const areas = await readFile(new URL("../src/lib/studioAreas.js", import.meta.url), "utf8");

test("Admin 3.0 exposes the unified operational information architecture", () => {
  for (const area of ["Overview", "Students", "Subscriptions", "Content", "Questions", "Analytics", "Notifications", "Activity", "System", "Settings"]) {
    assert.match(areas, new RegExp(`\\"${area}\\"`));
  }
  assert.match(admin3App, /<AdminShell/);
  assert.match(adminShell, /className="a3-breadcrumb ui-breadcrumb"/);
  assert.doesNotMatch(admin3App, /creator-studio-rail|operations-mobile-selector/);
});

test("overview uses stored analytics without fake metric fallbacks", () => {
  assert.match(commandCenter, /analytics\.users\.online_now/);
  assert.match(commandCenter, /analytics\.learning\.focus_sessions_today/);
  assert.match(commandCenter, /analytics\.learning\.focus_activity/);
  assert.match(commandCenter, /overview\.queues/);
  assert.doesNotMatch(commandCenter, /Math\.random|mockMetric|fakeMetric/);
});

test("Admin 3.0 is responsive and keeps wide data inside bounded containers", () => {
  assert.match(admin3App, /className="creator-studio-frame"/);
  assert.match(styles, /\.creator-studio-frame \{ container: studio \/ inline-size;/);
  for (const width of [1099, 939, 699, 479]) {
    assert.match(styles, new RegExp(`@container studio \\(max-width: ${width}px\\)`));
  }
  assert.doesNotMatch(styles, /@media \(max-width: 760px\)/);
  assert.match(styles, /\.creator-table-wrap[\s\S]*overflow-x: auto/);
  assert.match(styles, /prefers-reduced-motion/);
});

test("payment and subscription queues become labelled records instead of sideways tables", () => {
  assert.match(styles, /@container studio \(max-width: 819px\) \{\n  \.ops-table-scroll \{ overflow-x: visible;/);
  assert.match(styles, /\.ops-table td::before \{ content: attr\(data-label\)/);
  for (const console of ["PaymentsConsole", "SubscriptionsConsole"]) {
    const source = readFileSync(new URL(`../src/pages/admin/${console}.jsx`, import.meta.url), "utf8");
    for (const label of ["Status", "Plan"]) assert.match(source, new RegExp(`data-label="${label}"`));
  }
});
