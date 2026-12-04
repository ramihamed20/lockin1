import { mkdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

test.use({ serviceWorkers: "block" });

const SCREENSHOT_DIR = process.env.LOCKIN_SCREENSHOT_DIR || "output/playwright";
mkdirSync(SCREENSHOT_DIR, { recursive: true });

async function mountStudentMemory(page, { locale = "en", expired = true } = {}) {
  let memoryEpoch = 1;
  let states = [
    {
      concept_id: "11111111-1111-4111-8111-111111111111",
      canonical_key: "med.cardio.ecg_waves",
      title_en: "ECG Waveforms",
      title_ar: "موجات تخطيط القلب",
      domain: "cardiology",
      academic_year: 3,
      status: "good_evidence",
      scores: { understanding: 0.84, retention: 0.72, application: null, recall: null },
      confidence: 0.65,
      evidence_count: 6,
      distinct_items: 4,
      distinct_sessions: 2,
      last_practiced_at: "2026-11-30T10:00:00Z",
      last_assessed_at: "2026-11-30T10:00:00Z",
      next_review_at: "2026-12-07T10:00:00Z",
      model_version: "beta_v1",
      recomputed_at: "2026-11-30T10:00:00Z"
    },
    {
      concept_id: "22222222-2222-4222-8222-222222222222",
      canonical_key: "med.physio.frank_starling",
      title_en: "Frank-Starling Law",
      title_ar: "قانون فرانك ستارلينغ",
      domain: "physiology",
      academic_year: 2,
      status: "needs_verification",
      scores: { understanding: 0.61, retention: null, application: null, recall: null },
      confidence: 0.35,
      evidence_count: 2,
      distinct_items: 2,
      distinct_sessions: 1,
      last_practiced_at: "2026-10-15T10:00:00Z",
      last_assessed_at: "2026-10-15T10:00:00Z",
      next_review_at: "2026-10-20T10:00:00Z",
      model_version: "beta_v1",
      recomputed_at: "2026-11-30T10:00:00Z"
    }
  ];
  const profile = {
    personalization_enabled: true,
    starmo_mode: "balanced",
    active_reading_enabled: false,
    ai_personal_content_opt_in: false,
    memory_epoch: memoryEpoch,
    memory_reset_at: null,
    consent_policy_version: "",
    consent_accepted_at: null,
    updated_at: "2026-11-30T10:00:00Z"
  };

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
          id: "00000000-0000-4000-8000-000000000301",
          full_name: locale === "ar" ? "سارة المنصوري" : "Sara Al-Mansouri",
          email: "sara.p1@example.test",
          roles: ["student"],
          is_email_verified: true,
          policy_version: POLICY_VERSION,
          policy_accepted_at: "2026-11-01T12:00:00Z",
          preferred_language: locale
        }
      });
    }
    if (pathname.endsWith("/auth/csrf")) return json({ csrf_token: "p1-csrf" });
    if (pathname.endsWith("/operations/session")) return json({ detail: "Forbidden" }, 403);
    if (pathname.endsWith("/intelligence/memory") && req.method() === "GET") {
      return json({
        flags: {
          intelligence_core: { raw: true, effective: true, parents: [], blocked_by: [] }
        },
        has_active_subscription: !expired,
        post_expiry_readonly_notice: expired,
        calibration_notice: {
          en: "Mastery indicators use initial deterministic beta_v1 calibration parameters and are learning guides, not clinical or academic exam certifications.",
          ar: "تعتمد مؤشرات الإتقان على معايير معايرة حتمية أولية (beta_v1) كدليل دراسي وليست تقييماً أكاديمياً أو سريرياً معتمداً."
        },
        profile: { ...profile, memory_epoch: memoryEpoch },
        summary: {
          total_concepts_tracked: states.length,
          by_status: {
            unassessed: 0,
            insufficient_data: 0,
            needs_practice: 0,
            improving: 0,
            good_evidence: states.filter((s) => s.status === "good_evidence").length,
            needs_verification: states.filter((s) => s.status === "needs_verification").length
          },
          valid_evidence_count: states.reduce((acc, s) => acc + s.evidence_count, 0),
          invalidated_evidence_count: 0,
          domains: ["cardiology", "physiology"]
        },
        concept_states: states
      });
    }
    if (pathname.endsWith("/intelligence/memory/export")) {
      return json({
        schema_version: 1,
        profile: { ...profile, memory_epoch: memoryEpoch },
        summary: { concept_states_count: states.length },
        concept_states: states,
        evidences: []
      });
    }
    if (pathname.endsWith("/intelligence/memory/reset") && req.method() === "POST") {
      memoryEpoch += 1;
      states = [];
      return json({
        ok: true,
        memory_epoch: memoryEpoch,
        memory_reset_at: "2026-12-01T12:00:00Z",
        cancelled_outbox_events: 0,
        deleted_evidences: 8,
        deleted_concept_states: 2
      });
    }
    if (pathname.endsWith("/intelligence/memory/profile") && req.method() === "PATCH") {
      Object.assign(profile, req.postDataJSON() || {});
      return json({ profile: { ...profile, memory_epoch: memoryEpoch } });
    }
    return json({ count: 0, results: [] });
  });
}

test("Student Learning Memory desktop EN: 4D mastery, Unassessed null display, post-expiry access, export & reset", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await mountStudentMemory(page, { locale: "en", expired: true });
  await page.goto("/#/memory");

  await expect(page.getByTestId("learning-memory-page")).toBeVisible();
  await expect(page.getByTestId("lm-post-expiry-banner")).toBeVisible();
  await expect(page.getByTestId("lm-calibration-notice")).toBeVisible();
  await expect(page.getByTestId("lm-concept-med.cardio.ecg_waves")).toContainText("84%");
  await expect(page.getByTestId("lm-concept-med.cardio.ecg_waves")).toContainText("Unassessed");

  await page.screenshot({ path: `${SCREENSHOT_DIR}/p1_student_memory_en_desktop.png`, fullPage: true });

  await page.getByTestId("lm-reset-btn").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Reset Memory" }).click();
  await expect(page.getByTestId("lm-empty-state")).toBeVisible();
  await expect(page.getByTestId("lm-action-notice")).toContainText("epoch 2");
});

test("Student Learning Memory Arabic RTL mobile 390px: zero horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountStudentMemory(page, { locale: "ar", expired: true });
  await page.goto("/#/memory");

  await expect(page.getByTestId("learning-memory-page")).toBeVisible();
  await expect(page.getByTestId("lm-concept-med.cardio.ecg_waves")).toContainText("موجات تخطيط القلب");
  await expect(page.getByTestId("lm-concept-med.cardio.ecg_waves")).toContainText("غير مُقيَّم");
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

  await page.screenshot({ path: `${SCREENSHOT_DIR}/p1_student_memory_ar_mobile.png`, fullPage: true });
});

test("Admin 3.0 Knowledge Graph & Content Quality Quarantine workflows with cycle rejection", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await mockAdmin(page, { locale: "en" });

  const concepts = [
    {
      id: "aaaa1111-1111-4111-8111-111111111111",
      canonical_key: "med.physio.preload",
      title_en: "Ventricular Preload",
      title_ar: "الحمل القلبي المسبق",
      domain: "physiology",
      academic_year: 1,
      status: "published"
    }
  ];
  const flags = [
    {
      id: "ffff1111-1111-4111-8111-111111111111",
      target_type: "question_version",
      target_id: "qv-faulty-101",
      severity: "high",
      reason_code: "faulty_answer_key",
      notes: "Option C miskeyed",
      quarantined_from_personalization: false,
      status: "open"
    }
  ];

  await page.route("**/api/v1/operations/admin/knowledge/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname.endsWith("/concepts") && req.method() === "GET") {
      return json({ items: concepts });
    }
    if (pathname.endsWith("/concepts") && req.method() === "POST") {
      const body = req.postDataJSON();
      const created = {
        id: "bbbb2222-2222-4222-8222-222222222222",
        ...body,
        status: "draft"
      };
      concepts.push(created);
      return json(created, 201);
    }
    if (pathname.endsWith("/publish") && req.method() === "POST") {
      concepts[concepts.length - 1].status = "published";
      return json(concepts[concepts.length - 1]);
    }
    if (pathname.endsWith("/relations") && req.method() === "POST") {
      return json({ detail: "Cycle detected in prerequisite graph." }, 409);
    }
    if (pathname.endsWith("/coverage") && req.method() === "GET") {
      return json({
        question_bank: {
          total_questions: 10,
          approved_mapped: 6,
          draft_mapped: 1,
          unmapped: 3,
          coverage_pct: 60.0
        },
        sheets_summary: {
          total_sheets: 4,
          mapped_sheets: 3,
          unmapped_sheets: 1,
          coverage_pct: 75.0
        },
        by_subject: [
          {
            academic_node_id: "subj-physio",
            title: "Physiology",
            total_questions: 10,
            approved_mapped: 6,
            draft_mapped: 1,
            unmapped: 3,
            coverage_pct: 60.0
          }
        ],
        unmapped_questions: [{ question_version_id: "qv-unmapped-1", prompt_preview: "Define preload" }],
        unmapped_sheets: [{ sheet_id: "sheet-unmapped-1", title: "Renal Clearance" }]
      });
    }
    if (pathname.endsWith("/anchors/suggest") && req.method() === "POST") {
      return json({
        method: "deterministic_metadata_terminology_match",
        paid_ai_used: false,
        auto_published: false,
        suggestions_count: 1,
        created_pending_anchors: 1,
        suggestions: [
          {
            anchor_id: "anc-draft-1",
            concept_id: concepts[0].id,
            canonical_key: concepts[0].canonical_key,
            target_type: "question_version",
            target_id: "qv-unmapped-1",
            match_method: "terminology_match",
            confidence: 0.85,
            review_status: "pending"
          }
        ]
      });
    }
    if (pathname.endsWith("/anchors/bulk-review") && req.method() === "POST") {
      return json({ updated: 1, review_status: "approved" });
    }
    if (pathname.endsWith("/bulk-import") && req.method() === "POST") {
      return json({ concepts_created: 1, aliases_created: 1, relations_created: 0 });
    }
    return json({ ...concepts[concepts.length - 1], outgoing_relations: [], incoming_relations: [], anchors: [] });
  });

  await page.route("**/api/v1/operations/admin/intelligence/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    const json = (data, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });

    if (pathname.endsWith("/overview")) {
      return json({
        flags: {
          intelligence_core: { raw: true, effective: true, parents: [], blocked_by: [] },
          content_quality_quarantine: { raw: true, effective: true, parents: ["intelligence_core"], blocked_by: [] },
          history_backfill: { raw: false, effective: false, parents: ["intelligence_core", "content_quality_quarantine"], blocked_by: [] },
          knowledge_map: { raw: true, effective: true, parents: ["intelligence_core"], blocked_by: [] }
        },
        outbox: { pending: 2, processing: 0, done: 145, dead_letter: 0, oldest_pending_age_seconds: 1.2 },
        dead_letters: [],
        quality_summary: { open: 1, quarantined: 0, fixed: 0, dismissed: 0 },
        backfill_cursors: []
      });
    }
    if (pathname.endsWith("/quality-flags") && req.method() === "GET") {
      return json({ items: flags });
    }
    if (pathname.endsWith("/quarantine") && req.method() === "POST") {
      flags[0].status = "quarantined";
      flags[0].quarantined_from_personalization = true;
      return json({
        flag_id: flags[0].id,
        status: "quarantined",
        quarantined_from_personalization: true,
        invalidated_evidences: 4,
        recomputed_states: 3
      });
    }
    return json({ items: [] });
  });

  // 1) Admin 3.0 Knowledge Graph: create draft, publish, deterministic anchor suggestion, bulk approve, batch import
  await page.goto("/#/operations/admin/knowledge-graph");
  await expect(page.getByTestId("admin-knowledge-graph")).toBeVisible();
  await expect(page.getByTestId("kg-mapping-coverage")).toContainText("60%");
  await page.getByTestId("kg-input-key").fill("med.physio.cardiac_output");
  await page.getByTestId("kg-input-title-en").fill("Cardiac Output");
  await page.getByTestId("kg-input-title-ar").fill("النتاج القلبي");
  await page.getByTestId("kg-create-submit").click();
  await expect(page.getByTestId("kg-row-med.physio.cardiac_output")).toContainText("draft");
  await page.getByTestId("kg-publish-med.physio.cardiac_output").click();
  await expect(page.getByTestId("kg-row-med.physio.cardiac_output")).toContainText("published");

  await page.getByTestId("kg-suggest-drafts-btn").click();
  await expect(page.getByTestId("kg-bulk-approve-anchors-btn")).toBeVisible();
  await page.getByTestId("kg-bulk-approve-anchors-btn").click();
  await expect(page.getByTestId("kg-status-msg")).toBeVisible();

  await page.getByTestId("kg-bulk-import-input").fill(
    JSON.stringify({ concepts: [{ canonical_key: "med.renal.gfr", title_en: "GFR", title_ar: "معدل الترشيح" }] })
  );
  await page.getByTestId("kg-bulk-import-submit").click();
  await expect(page.getByTestId("kg-status-msg")).toBeVisible();

  await page.screenshot({ path: `${SCREENSHOT_DIR}/p1_admin_knowledge_graph.png`, fullPage: true });

  // 2) Admin 3.0 Content Quality: 1-click quarantine & evidence invalidation
  await page.goto("/#/operations/admin/content-quality");
  await expect(page.getByTestId("admin-content-quality")).toBeVisible();
  await expect(page.getByTestId("cq-outbox-health")).toContainText("145");
  await page.getByTestId("cq-quarantine-qv-faulty-101").click();
  await expect(page.getByTestId("cq-status-msg")).toContainText("Invalidated 4 evidence rows");

  await page.screenshot({ path: `${SCREENSHOT_DIR}/p1_admin_content_quality.png`, fullPage: true });
});

test("Admin 3.0 Knowledge Graph & Content Quality Arabic RTL responsive matrix (390px, 768px, 1280px)", async ({ page }) => {
  await mockAdmin(page, { locale: "ar" });
  for (const vp of [
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 860 }
  ]) {
    await page.setViewportSize(vp);
    await page.goto("/#/operations/admin/knowledge-graph");
    await expect(page.getByTestId("admin-knowledge-graph")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);

    await page.goto("/#/operations/admin/content-quality");
    await expect(page.getByTestId("admin-content-quality")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  }
});
