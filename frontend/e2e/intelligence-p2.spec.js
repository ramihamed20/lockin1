import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { fulfillAccessContract } from "./fixtures/productionApi.js";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

test.use({ serviceWorkers: "block" });

const SCREENSHOT_DIR = process.env.LOCKIN_SCREENSHOT_DIR || "output/playwright";
mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function mountStudentP2Mocks(page, { locale = "en", expired = false, policy = { planPatchMutationsEnabled: false } } = {}) {
  let starmoMode = "balanced";
  let bundleItems = [
    {
      id: "item-1",
      position: 0,
      item_kind: "prerequisite_concept",
      title_en: "Prerequisite review: RAAS Physiology",
      title_ar: "مراجعة المتطلب السابق: فسيولوجيا نظام رينين",
      estimated_minutes: 6,
      is_completed: false,
      completed_at: null,
      locked: false,
      lock_reason: "",
      is_quarantined: false,
      stale_version: false,
      required_entitlement: "personal_free",
      target_type: "canonical_concept",
      target_id: "c-raas",
      provenance: { source: "knowledge_graph_prerequisite", academic_year: 1 },
    },
    {
      id: "item-2",
      position: 1,
      item_kind: "sheet_pages",
      title_en: "Targeted sheet reference (ACE Inhibitors)",
      title_ar: "مرجع الشيت المركّز (مثبطات ACE)",
      estimated_minutes: 6,
      is_completed: false,
      completed_at: null,
      locked: expired,
      lock_reason: expired ? "subscription_required" : "",
      is_quarantined: false,
      stale_version: false,
      required_entitlement: "content.premium",
      target_type: expired ? "" : "sheet_page",
      target_id: expired ? "" : "sheet-1:p4",
      provenance: expired
        ? { locked: true, lock_reason: "subscription_required" }
        : { source: "sheet_page", page_start: 4 },
    },
    {
      id: "item-3",
      position: 2,
      item_kind: "unseen_mcq",
      title_en: "Unseen practice question (ACE Inhibitors)",
      title_ar: "سؤال تدريبي غير مرئي (مثبطات ACE)",
      estimated_minutes: 3,
      is_completed: false,
      completed_at: null,
      locked: expired,
      lock_reason: expired ? "questions_entitlement_required" : "",
      is_quarantined: false,
      stale_version: false,
      required_entitlement: "questions.access",
      target_type: expired ? "" : "question_version",
      target_id: expired ? "" : "qv-unseen-9",
      provenance: expired
        ? { locked: true, lock_reason: "questions_entitlement_required" }
        : { source: "question_version", unseen: true },
    },
  ];
  let recs = [
    {
      id: "rec-ace-1",
      concept_id: "33333333-3333-4333-8333-333333333333",
      concept_key: "med.pharm.ace_inhibitors",
      concept_title_en: "ACE Inhibitors",
      concept_title_ar: "مثبطات ACE",
      intervention_type: "prerequisite_recovery",
      status: "proposed",
      priority_score: 0.84,
      title_en: "Prerequisite bridge: RAAS Physiology",
      title_ar: "جسر المتطلب السابق: فسيولوجيا نظام رينين",
      body_en: "Repeated errors on ACE Inhibitors coincide with an unmastered prerequisite: RAAS Physiology.",
      body_ar: "الأخطاء المتكررة في مثبطات ACE مرتبطة بمتطلب سابق يحتاج تثبيتاً: فسيولوجيا نظام رينين.",
      payload: { estimated_minutes: 15 },
    },
  ];
  let strategyActivities = [
    {
      activity_type: "mcq_practice",
      sample_count: 5,
      min_samples_required: 4,
      adjustment_active: true,
      mean_delayed_recall_gain: 0.24,
      recommended_weight: 1.14,
    },
  ];

  await page.addInitScript((lang) => {
    localStorage.setItem("lock-in.locale", lang);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname.endsWith("/auth/session")) {
      return json({
        user: {
          id: "00000000-0000-4000-8000-000000000401",
          full_name: locale === "ar" ? "عمر الترهوني" : "Omar Al-Tarhouni",
          email: "omar.p2@example.test",
          roles: ["student"],
          is_email_verified: true,
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-11-01T12:00:00Z",
          preferred_language: locale,
        },
      });
    }
    if (pathname.endsWith("/auth/csrf")) return json({ csrf_token: "p2-csrf" });
    if (pathname.endsWith("/operations/session")) return json({ detail: "Forbidden" }, 403);
    if (pathname.endsWith("/intelligence/memory") && req.method() === "GET") {
      return json({
        has_active_subscription: !expired,
        profile: {
          personalization_enabled: true,
          starmo_mode: starmoMode,
          active_reading_enabled: false,
          ai_personal_content_opt_in: false,
          memory_epoch: 1,
          memory_reset_at: null,
        },
        summary: { total: 1, by_status: { needs_practice: 1 } },
        pagination: { page: 1, page_size: 25, total_items: 1, total_pages: 1 },
        concept_states: [
          {
            concept_id: "33333333-3333-4333-8333-333333333333",
            canonical_key: "med.pharm.ace_inhibitors",
            title_en: "ACE Inhibitors",
            title_ar: "مثبطات ACE",
            domain: "pharmacology",
            academic_year: 3,
            status: "needs_practice",
            scores: { understanding: 0.42, retention: 0.5, application: null, recall: null },
            confidence: 0.55,
            evidence_count: 3,
            distinct_items: 3,
            distinct_sessions: 2,
          },
        ],
        calibration_notice: { en: "Uncalibrated deterministic model.", ar: "نموذج حتمي غير معاير." },
      });
    }
    if (pathname.endsWith("/intelligence/memory/profile") && req.method() === "PATCH") {
      const body = JSON.parse(req.postData() || "{}");
      if (body.starmo_mode) starmoMode = body.starmo_mode;
      return json({ profile: { personalization_enabled: true, starmo_mode: starmoMode, memory_epoch: 1 } });
    }
    if (pathname.endsWith("/intelligence/recommendations") && req.method() === "GET") {
      return json({ enabled: true, personalization_enabled: true, has_active_subscription: !expired, items: recs });
    }
    if (pathname.includes("/intelligence/recommendations/") && pathname.endsWith("/respond")) {
      const body = JSON.parse(req.postData() || "{}");
      recs = recs.map((r) => ({ ...r, status: body.action === "dismiss" ? "dismissed" : "accepted" }));
      return json(recs[0]);
    }
    if (pathname.endsWith("/intelligence/strategy") && req.method() === "GET") {
      return json({
        methodology: "observational_delayed_recall_v1",
        rejects_learning_styles_vark: true,
        causal_claim: false,
        reversible: true,
        min_samples_required: 4,
        disclaimer_en: "Observational delayed-recall outcomes only—never causal and never fixed VARK learning styles.",
        disclaimer_ar: "مؤشرات رصدية للاستدعاء المؤجل فقط—ليست سببية ولا تصنّفك ضمن أنماط VARK.",
        activities: strategyActivities,
      });
    }
    if (pathname.endsWith("/intelligence/strategy/reset") && req.method() === "POST") {
      strategyActivities = [];
      return json({
        ok: true,
        profile: {
          rejects_learning_styles_vark: true,
          causal_claim: false,
          min_samples_required: 4,
          disclaimer_en: "Observational delayed-recall outcomes only—never causal and never fixed VARK learning styles.",
          disclaimer_ar: "مؤشرات رصدية للاستدعاء المؤجل فقط—ليست سببية ولا تصنّفك ضمن أنماط VARK.",
          activities: [],
        },
      });
    }
    if (pathname.endsWith("/intelligence/personal-bundles") && req.method() === "GET") {
      return json({
        enabled: true,
        items: [
          {
            id: "bundle-ace-1",
            concept_id: "33333333-3333-4333-8333-333333333333",
            tier: "tier_0_deterministic",
            status: "active",
            title_en: "Recovery Bundle: ACE Inhibitors",
            title_ar: "حزمة التعويض: مثبطات ACE",
            estimated_minutes: 15,
          },
        ],
      });
    }
    if (pathname.endsWith("/intelligence/personal-bundles/bundle-ace-1") && req.method() === "GET") {
      const completed = bundleItems.filter((i) => i.is_completed).length;
      return json({
        id: "bundle-ace-1",
        concept_id: "33333333-3333-4333-8333-333333333333",
        tier: "tier_0_deterministic",
        status: "active",
        title_en: "Recovery Bundle: ACE Inhibitors",
        title_ar: "حزمة التعويض: مثبطات ACE",
        goal_en: "Deterministic mastery recovery assembled strictly from authorized Lock-in sources ($0 AI).",
        goal_ar: "حزمة تعويض حتمية مُجمّعة من مصادر Lock-in المصرّح بها فقط ($0 ذكاء اصطناعي).",
        manifest_checksum: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
        estimated_minutes: 15,
        subscription_active: !expired,
        ai_cost_usd: 0.0,
        progress: {
          completed,
          total: bundleItems.length,
          pct: Math.round((completed / bundleItems.length) * 100),
          locked_items: bundleItems.filter((i) => i.locked).length,
        },
        items: bundleItems,
      });
    }
    if (pathname.includes("/intelligence/personal-bundles/bundle-ace-1/items/") && pathname.endsWith("/complete")) {
      const itemId = pathname.split("/items/")[1].split("/")[0];
      bundleItems = bundleItems.map((it) => (it.id === itemId ? { ...it, is_completed: true } : it));
      const completed = bundleItems.filter((i) => i.is_completed).length;
      return json({
        id: "bundle-ace-1",
        tier: "tier_0_deterministic",
        status: "active",
        title_en: "Recovery Bundle: ACE Inhibitors",
        title_ar: "حزمة التعويض: مثبطات ACE",
        goal_en: "Deterministic mastery recovery assembled strictly from authorized Lock-in sources ($0 AI).",
        goal_ar: "حزمة تعويض حتمية مُجمّعة من مصادر Lock-in المصرّح بها فقط ($0 ذكاء اصطناعي).",
        manifest_checksum: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
        estimated_minutes: 15,
        subscription_active: !expired,
        ai_cost_usd: 0.0,
        progress: {
          completed,
          total: bundleItems.length,
          pct: Math.round((completed / bundleItems.length) * 100),
          locked_items: bundleItems.filter((i) => i.locked).length,
        },
        items: bundleItems,
      });
    }
    if (pathname.endsWith("/intelligence/starmo/context") && req.method() === "GET") {
      return json({
        schema_version: 1,
        mode: starmoMode,
        personalization_enabled: true,
        quiet_hours_active: false,
        distraction_free: false,
        can_surface_proactively: starmoMode !== "quiet",
        plan_patch_mutations_enabled: policy.planPatchMutationsEnabled,
        daily_cap: starmoMode === "quiet" ? 0 : starmoMode === "proactive" ? 4 : 2,
        surfaced_today: 0,
        estimated_tokens: 218,
        flags: { smart_recovery_v1: true, personal_bundle_deterministic: true, starmo_proactive: true },
        saved_companion_cards: 3,
        recommendations: [
          {
            id: "rec-ace-1",
            concept_id: "33333333-3333-4333-8333-333333333333",
            title_en: "Prerequisite bridge: RAAS Physiology",
            title_ar: "جسر المتطلب السابق: فسيولوجيا نظام رينين",
            priority: 0.84,
            est_min: 15,
            proactive_eligible: true,
          },
        ],
        ai_cost_usd: 0.0,
      });
    }
    if (pathname.endsWith("/intelligence/starmo/nudge-surface") && req.method() === "POST") {
      return json({ allowed: starmoMode !== "quiet" });
    }
    if (pathname.endsWith("/intelligence/starmo/action") && req.method() === "POST") {
      const body = JSON.parse(req.postData() || "{}");
      if (body.action === "propose_study_plan_patch") {
        return json({
          action: body.action,
          reply_en: "Prepared a 15-minute recovery patch within your existing daily budget.",
          reply_ar: "تم تجهيز تعديل تعويضي (15 دقيقة) ضمن ميزانيتك اليومية الحالية.",
          proposal: {
            id: "patch-1",
            confirm_token: "tok-123",
            expected_revision: 3,
            summary_en: "Add 15-min RAAS Prerequisite Bridge inside your existing 90 min/day budget.",
            summary_ar: "إضافة جسر فسيولوجيا رينين (15 دقيقة) ضمن ميزانيتك الحالية (90 دقيقة/يوم).",
          },
        });
      }
      return json({
        action: body.action,
        reply_en: "Repeated errors on ACE Inhibitors coincide with unmastered RAAS Physiology.",
        reply_ar: "الأخطاء المتكررة في مثبطات ACE مرتبطة بمتطلب سابق: فسيولوجيا رينين.",
      });
    }
    if (pathname.endsWith("/intelligence/plan-patches/patch-1/apply")) {
      return json({ id: "patch-1", status: "applied" });
    }
    if (pathname.endsWith("/intelligence/plan-patches/patch-1/rollback")) {
      return json({ id: "patch-1", status: "rolled_back" });
    }
    if (pathname.endsWith("/notifications/unread-count")) return json({ unread_count: 0 });
    return json({});
  });
}

test("P2 Student: Recommendations, Adaptive Strategy (non-VARK), PersonalBundle EN desktop + AR RTL post-expiry mobile", async ({
  page,
  browser,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mountStudentP2Mocks(page, { locale: "en", expired: false });

  await page.goto("/#/memory");
  await expect(page.getByTestId("lm-p2-recommendations")).toBeVisible();
  await expect(page.getByTestId("lm-adaptive-strategy")).toBeVisible();
  await expect(page.getByTestId("lm-adaptive-strategy")).toContainText("VARK");

  // Open PersonalBundle & mark Step 1 complete
  await page.getByTestId("open-bundle-bundle-ace-1").click();
  await expect(page.getByTestId("personal-bundle-page")).toBeVisible();
  await expect(page.getByTestId("bundle-checksum")).toContainText("SHA-256");
  await page.getByTestId("bundle-complete-0").click();
  await expect(page.getByTestId("bundle-progress-pct")).toContainText("33%");
  await page.screenshot({ path: `${SCREENSHOT_DIR}/p2_personal_bundle_en_desktop.png`, fullPage: true });

  // Post-expiry Arabic RTL mobile view (390px) preserves personal progress while locking premium items!
  const origin = new URL(page.url()).origin;
  const arContext = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: origin });
  const arPage = await arContext.newPage();
  await mountStudentP2Mocks(arPage, { locale: "ar", expired: true });
  await arPage.goto("/#/bundles/bundle-ace-1");
  await expect(arPage.getByTestId("bundle-post-expiry-banner")).toBeVisible();
  await expect(arPage.getByTestId("bundle-item-locked").first()).toBeVisible();
  await arPage.screenshot({ path: `${SCREENSHOT_DIR}/p2_personal_bundle_ar_mobile.png`, fullPage: true });
  await arContext.close();
});

test("P2 Admin 3.0: Decision Engine Console, 7-Flag Dependency DAG, Policy Publish & Emergency Kill Switch", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await mockAdmin(page);

  let flags = {
    intelligence_core: { raw: true, effective: true, parents: [], phase: "P1" },
    content_quality_quarantine: { raw: true, effective: true, parents: ["intelligence_core"], phase: "P1" },
    history_backfill: {
      raw: true,
      effective: true,
      parents: ["intelligence_core", "content_quality_quarantine"],
      phase: "P1",
    },
    knowledge_map: { raw: true, effective: true, parents: ["intelligence_core"], phase: "P1" },
    smart_recovery_v1: {
      raw: true,
      effective: true,
      parents: ["intelligence_core", "content_quality_quarantine", "knowledge_map"],
      phase: "P2",
    },
    personal_bundle_deterministic: { raw: true, effective: true, parents: ["smart_recovery_v1"], phase: "P2" },
    starmo_proactive: { raw: true, effective: true, parents: ["smart_recovery_v1"], phase: "P2" },
  };
  let policies = [
    { id: "pol-1", version_number: 1, status: "published", notes: "Initial P2 defaults", config: {} },
  ];

  await page.route("**/api/v1/operations/admin/intelligence/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname.endsWith("/p2-analytics")) {
      return json({
        flags,
        decision_engine: {
          decisions_total: 42,
          interventions_total: 18,
          verified_interventions_count: 9,
          average_effectiveness_delta: 0.215,
          escalated_to_quality_count: 1,
          dirty_concepts_pending: 0,
        },
        personal_bundles: { bundles_total: 12, shared_cache_hits: 5, ai_spend_microdollars: 0 },
        outbox: {
          counts: { pending: 0, processing: 0, done: 1450, dead_letter: 0, cancelled: 3 },
          recent_throughput_events_per_sec: 185.4,
          oldest_pending_lag_seconds: 0.0,
          suppression_ledger_health: { healthy: true },
        },
        mapping_coverage: { summary: { mapped_questions_pct: 84 } },
        ai_spend_microdollars: 0,
      });
    }
    if (pathname.endsWith("/decision-policies") && req.method() === "GET") {
      return json({ items: policies });
    }
    if (pathname.endsWith("/decision-policies") && req.method() === "POST") {
      const next = { id: "pol-2", version_number: 2, status: "draft", notes: "Pilot cooldown update", config: {} };
      policies = [next, ...policies];
      return json(next, 201);
    }
    if (pathname.endsWith("/publish")) {
      policies = policies.map((p) => ({ ...p, status: p.id === "pol-2" ? "published" : "rolled_back" }));
      return json(policies[0]);
    }
    if (pathname.endsWith("/shared-bundles")) {
      return json({
        items: [
          {
            id: "sb-1",
            cache_key: "tier1:raas:v1",
            title_en: "RAAS Physiology Foundation Pack",
            title_ar: "حزمة أساسيات نظام رينين",
            status: "approved",
            item_count: 4,
            hit_count: 5,
          },
        ],
      });
    }
    if (pathname.endsWith("/flags/emergency-disable")) {
      for (const k of ["smart_recovery_v1", "personal_bundle_deterministic", "starmo_proactive"]) {
        flags[k] = { ...flags[k], raw: false, effective: false };
      }
      return json({ ok: true, disabled_flags: ["smart_recovery_v1", "personal_bundle_deterministic", "starmo_proactive"], flags });
    }
    return json({});
  });

  await page.goto("/#/operations/admin/decision-engine");
  await expect(page.getByTestId("admin-decision-engine")).toBeVisible();
  await expect(page.getByTestId("admin-flag-dag")).toBeVisible();
  await expect(page.getByTestId("flag-node-smart_recovery_v1")).toBeVisible();
  await expect(page.getByTestId("flag-node-personal_bundle_deterministic")).toBeVisible();
  await expect(page.getByTestId("flag-node-starmo_proactive")).toBeVisible();

  // Create & publish draft decision policy version
  await page.getByTestId("policy-notes-input").fill("Pilot cooldown update");
  await page.getByTestId("create-policy-btn").click();
  await expect(page.getByTestId("publish-policy-2")).toBeVisible();
  await page.getByTestId("publish-policy-2").click();

  await page.screenshot({ path: `${SCREENSHOT_DIR}/p2_admin_decision_engine_dag.png`, fullPage: true });

  // Execute Emergency Disable P2 kill switch -> all 3 P2 flags immediately turn OFF!
  await page.getByTestId("emergency-disable-p2").click();
  await expect(page.getByTestId("flag-effective-smart_recovery_v1")).toContainText("OFF");
  await expect(page.getByTestId("flag-effective-personal_bundle_deterministic")).toContainText("OFF");
  await expect(page.getByTestId("flag-effective-starmo_proactive")).toContainText("OFF");
  await expect(page.getByTestId("flag-effective-intelligence_core")).toContainText("ON");
});

test("P2 Starmo chat in Study Plan 3.0: guidance modes, quota, mutation fence, confirm and undo", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const policy = { planPatchMutationsEnabled: false };
  await mountStudentP2Mocks(page, { locale: "en", expired: false, policy });

  // Layer Study Plan 3.0 & active subscription contract mocks on top.
  await page.route("**/api/v1/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (data) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/study-plan/v3/today") {
      return json({
        enabled: true,
        schema_version: 3,
        today: "2026-12-03",
        rollout: { shadow_mode: false, assistant_enabled: true },
        availability: {
          daily_minutes: 90,
          session_minutes: 45,
          mode: "normal",
          study_rhythm: "mixed",
          timezone: "Africa/Tripoli",
          post_exam_study_enabled: true,
          post_exam_capacity_pct: 40,
          daily_review_share_pct: 20,
          high_hours_acknowledged_at: null,
          revision: 1,
        },
        summary: { planned_minutes: 30, completed_tasks: 0, total_tasks: 1, rescue_active: false },
        today_tasks: [
          {
            id: "task-1",
            title: "Pharmacology — ACE Inhibitors Sheet",
            subject: "Pharmacology",
            activity: "reading",
            status: "planned",
            duration_minutes: 30,
            page_start: 1,
            page_end: 10,
            question_count: 0,
            pinned: false,
            revision: 1,
            priority_reasons: ["Exam soon"],
            start_url: "/focus/pharmacology/sheet-1",
          },
        ],
        plans: [
          {
            id: "plan-1",
            title: "Cardiology Block",
            status: "active",
            mode: "normal",
            intensity: "balanced",
            target_date: "2026-12-20",
            user_locked: false,
            auto_replan_enabled: true,
          },
        ],
        due_reviews_count: 2,
      });
    }
    if (pathname === "/api/v1/study-plan/v3/assistant/status") {
      return json({ used: 0, limit: 5, remaining: 5 });
    }
    if (pathname === "/api/v1/study-plan/v3/assistant/message") {
      expect(route.request().postDataJSON().message).toBe("Explain today\'s plan");
      return json({ action: "explain_plan", result: { reply: "Review RAAS before Pharmacology." }, quota: { used: 1, limit: 5, remaining: 4 } });
    }
    return route.fallback();
  });

  // Mode preferences now live in Learning Memory, not a second assistant panel.
  await page.goto("/#/memory");
  const mode = page.getByRole("combobox", { name: "Starmo guidance mode" });
  for (const value of ["quiet", "proactive", "balanced"]) {
    await mode.selectOption(value);
    await expect(mode).toHaveValue(value);
    await expect(mode).toBeEnabled();
  }

  await page.goto("/#/study-plan");
  await expect(page.locator(".sp3-shell")).toBeVisible();
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Starmo", exact: true });
  await expect(drawer).toBeVisible();
  await expect(drawer.getByTestId("study-companion-ai-chat")).toBeVisible();
  await expect(drawer).toContainText("5 / 5 messages left today");
  await expect(drawer.getByTestId("starmo-top-rec")).toBeVisible();
  await expect(drawer.getByTestId("starmo-tokens-badge")).toHaveCount(0);
  await expect(drawer.getByTestId("starmo-action-propose-patch")).toHaveCount(0);
  await drawer.getByRole("button", { name: "Explain today's plan" }).click();
  await expect(drawer).toContainText("Review RAAS before Pharmacology.");
  await expect(drawer).toContainText("4 / 5 messages left today");

  // Exercise the guarded workflow only in a fixture that explicitly allows
  // plan mutations. The default MVP must remain recommendation-only.
  policy.planPatchMutationsEnabled = true;
  await page.reload();
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  await expect(drawer.getByTestId("starmo-action-propose-patch")).toBeVisible();

  // Propose Study Plan patch -> Confirm -> Undo (lossless rollback)
  await page.getByTestId("starmo-action-propose-patch").click();
  await expect(page.getByTestId("starmo-patch-confirm")).toBeVisible();
  await page.screenshot({ path: `${SCREENSHOT_DIR}/p2_starmo_unified_drawer.png`, fullPage: false });

  await page.getByTestId("starmo-patch-confirm-btn").click();
  await expect(page.getByTestId("starmo-patch-undo-btn")).toBeVisible();
  await page.getByTestId("starmo-patch-undo-btn").click();
  await expect(page.getByTestId("starmo-feedback")).toContainText("rolled back");
});
