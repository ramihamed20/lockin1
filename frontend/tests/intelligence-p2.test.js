import assert from "node:assert/strict";
import test from "node:test";
import { intelligenceApi } from "../src/api/intelligence.js";

test("P2 intelligenceApi exports all student and Admin 3.0 methods", () => {
  const expectedMethods = [
    "recommendations",
    "respondRecommendation",
    "strategy",
    "resetStrategy",
    "listPersonalBundles",
    "createPersonalBundle",
    "getPersonalBundle",
    "completeBundleItem",
    "listPlanPatches",
    "proposePlanPatch",
    "applyPlanPatch",
    "rollbackPlanPatch",
    "starmoContext",
    "starmoAction",
    "starmoMessage",
    "adminP2Analytics",
    "adminListDecisionPolicies",
    "adminCreateDecisionPolicy",
    "adminPublishDecisionPolicy",
    "adminListSharedBundles",
    "adminCreateSharedBundle",
    "adminReviewSharedBundle",
    "adminToggleFlag",
    "adminEmergencyDisableFlags",
  ];
  for (const name of expectedMethods) {
    assert.equal(typeof intelligenceApi[name], "function", `Missing intelligenceApi.${name}`);
  }
});
