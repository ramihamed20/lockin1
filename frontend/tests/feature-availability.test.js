import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  FEATURE_AVAILABILITY,
  comingSoonFeatures,
  getFeatureForPath,
  isFeatureComingSoon
} from "../src/lib/featureAvailability.js";

test("the feature registry is the authoritative source for every scheduled feature", () => {
  assert.deepEqual(comingSoonFeatures().map((feature) => feature.id), ["lock-in", "community"]);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/study-plan")), false);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/study-plan/session-1")), false);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/ranked")), false);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/community/discussions/thread-1")), true);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/lock-in")), true);
  assert.equal(isFeatureComingSoon(getFeatureForPath("/lock-in/session-1")), true);
  assert.equal(getFeatureForPath("/materials"), null);
  assert.equal(FEATURE_AVAILABILITY.COMING_SOON, "coming-soon");
});

test("Study Plan opens its functional entry route while scheduled features remain guarded", async () => {
  const app = await Promise.all([readFile(new URL("../src/App.jsx", import.meta.url), "utf8"), readFile(new URL("../src/AuthenticatedApp.jsx", import.meta.url), "utf8")]).then((parts) => parts.join("\n"));
  const layout = await readFile(new URL("../src/components/layout/index.jsx", import.meta.url), "utf8");

  assert.match(app, /path="\/study-plan\/\*" element=\{<StudyPlanEntry/);
  const entry = await readFile(new URL("../src/studyPlan/StudyPlanEntry.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(entry, /FeatureComingSoon/);
  assert.match(entry, /<StudyPlan/);
  assert.match(entry, /examNotice/);
  assert.match(entry, /studyPlanApi.getExams/);
  assert.doesNotMatch(app, /isFeatureComingSoon\("study-plan"\)/);
  assert.match(app, /path="\/ranked\/\*" element=\{<Ranked \/>\}/);
  assert.match(app, /path="\/community\/\*" element=\{<FeatureComingSoon featureId="community" \/>\}/);
  assert.match(app, /path="\/lock-in\/\*" element=\{<FeatureComingSoon featureId="lock-in" \/>\}/);
  assert.match(layout, /getFeatureForNavigationPath/);
  // Shared study icons replaced the older generic clock; the guard must still
  // render disabled, non-navigable entries in both rail and drawer.
  assert.match(layout, /comingSoon \? <div role="link" aria-disabled="true" className="nav-btn nav-btn--coming-soon"/);
  assert.match(layout, /if \(comingSoon\) return \([\s\S]*?<div[^>]+className="nav-btn nav-btn--coming-soon" role="link" aria-disabled="true"/);
  assert.match(layout, /t\("features\.comingSoon"\)/);
});
