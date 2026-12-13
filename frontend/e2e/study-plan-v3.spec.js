import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";

// These API fixtures require page.route to intercept requests after navigation.
test.use({ serviceWorkers: "block" });

const TODAY = "2026-10-16";

async function mountStudyPlanV3(page, { locale = "en" } = {}) {
  let availability = {
    daily_minutes: 120,
    session_minutes: 45,
    mode: "normal",
    study_rhythm: "mixed",
    timezone: "Africa/Tripoli",
    post_exam_study_enabled: true,
    post_exam_capacity_pct: 40,
    daily_review_share_pct: 20,
    high_hours_acknowledged_at: null,
    revision: 1
  };
  const plans = [
    {
      id: "plan-1",
      title: "Midterm Dental Block",
      status: "active",
      mode: "normal",
      intensity: "balanced",
      target_date: "2026-11-05",
      user_locked: false,
      auto_replan_enabled: true
    }
  ];
  let todayTasks = [
    {
      id: "task-1",
      title: "Oral Histology — Sheet 1",
      subject: "Oral Histology",
      activity: "reading",
      status: "planned",
      duration_minutes: 30,
      page_start: 1,
      page_end: 12,
      question_count: 0,
      pinned: false,
      revision: 1,
      priority_reasons: ["Exam in 20 days", "Core prerequisite"],
      start_url: "/focus/oral-histology/sheet-1"
    }
  ];
  let poolItems = [
    {
      id: "pool-1",
      title: "Oral Histology — Sheet 1",
      tier: "core",
      activity: "reading",
      state: "scheduled",
      remaining_minutes: 30,
      estimated_minutes: 30,
      is_past_years: false,
      effective_deadline: "2026-10-25"
    },
    {
      id: "pool-backlog-81",
      title: "Dental Anatomy — Overflow Backlog Sheet 81",
      tier: "core",
      activity: "reading",
      state: "curriculum_backlog",
      remaining_minutes: 40,
      estimated_minutes: 40,
      is_past_years: false,
      effective_deadline: "2026-11-01"
    },
    {
      id: "pool-dismissed-1",
      title: "Optional Past Paper — 2024",
      tier: "optional",
      activity: "questions",
      state: "dismissed",
      remaining_minutes: 25,
      estimated_minutes: 25,
      is_past_years: true,
      effective_deadline: "2026-11-04"
    }
  ];
  const calls = {
    completedManual: 0,
    pulledNext: 0,
    restoredIds: [],
    availabilitySaves: [],
    profileResets: 0,
    replanCalls: 0,
    previews: []
  };

  await page.addInitScript((loc) => {
    localStorage.setItem("lock-in.locale", loc);
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  }, locale);

  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const send = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (await fulfillAccessContract(route, path)) return;
    if (path === "/api/v1/auth/session") {
      return send({ user: studentSession({ id: "v3-student", preferred_language: locale }) });
    }
    if (path === "/api/v1/auth/csrf") return send({ csrf_token: "v3-csrf" });
    if (path === "/api/v1/operations/session") return send({}, 403);
    if (path === "/api/v1/catalog/materials") {
      return send({
        count: 2,
        results: [
          { id: "subj-1", slug: "oral-histology", title: "Oral Histology", sheets: [] },
          { id: "subj-2", slug: "dental-anatomy", title: "Dental Anatomy", sheets: [] }
        ]
      });
    }

    if (path === "/api/v1/study-plan/v3/plans/preview-feasibility" && req.method() === "POST") {
      calls.previews.push(req.postDataJSON());
      return send({ days_available: 21, available_minutes: 2520, estimated_required_minutes: 1200, feasibility_ratio: .48, rescue_recommended: false });
    }

    if (path === "/api/v1/study-plan/v3/today") {
      const completedTasks = todayTasks.filter((t) => t.status === "completed").length;
      return send({
        enabled: true,
        schema_version: 3,
        today: TODAY,
        plans,
        today_tasks: todayTasks,
        due_reviews_count: 4,
        availability,
        rollout: { shadow_mode: false, assistant_enabled: true },
        summary: {
          planned_minutes: todayTasks.reduce((sum, t) => sum + t.duration_minutes, 0),
          completed_tasks: completedTasks,
          total_tasks: todayTasks.length,
          rescue_active: false
        }
      });
    }

    if (path === "/api/v1/study-plan/v3/tasks/task-1/complete-manual" && req.method() === "POST") {
      calls.completedManual += 1;
      todayTasks = todayTasks.map((t) =>
        t.id === "task-1" ? { ...t, status: "completed", evidence_source: "self_reported" } : t
      );
      return send({ ok: true, id: "task-1", status: "completed" });
    }

    if (path === "/api/v1/study-plan/v3/today/pull-next" && req.method() === "POST") {
      calls.pulledNext += 1;
      if (!todayTasks.some((t) => t.id === "task-2")) {
        todayTasks = [
          ...todayTasks,
          {
            id: "task-2",
            title: "Dental Anatomy — Overflow Backlog Sheet 81",
            subject: "Dental Anatomy",
            activity: "reading",
            status: "planned",
            duration_minutes: 40,
            page_start: 1,
            page_end: 15,
            question_count: 0,
            pinned: false,
            revision: 1,
            priority_reasons: ["Promoted from curriculum backlog"],
            start_url: "/focus/dental-anatomy/sheet-81"
          }
        ];
      }
      return send({ ok: true, pulled_task_id: "task-2" });
    }

    if (path === "/api/v1/study-plan/v3/calendar") {
      return send({
        days: [
          {
            date: TODAY,
            items: todayTasks
          }
        ]
      });
    }

    if (path === "/api/v1/study-plan/v3/revisions") {
      return send({
        results: [
          {
            id: "rev-48h-1",
            trigger: "auto_48h",
            created_at: "2026-10-16T06:00:00Z",
            algorithm_version: "v3.0-deterministic",
            diff_summary: { created_count: 2, superseded_count: 1 }
          }
        ]
      });
    }

    if (path === "/api/v1/study-plan/v3/pool") {
      const stateFilter = url.searchParams.get("state") || "";
      const tierFilter = url.searchParams.get("tier") || "";
      const filtered = poolItems.filter(
        (item) => (!stateFilter || item.state === stateFilter) && (!tierFilter || item.tier === tierFilter)
      );
      return send({ total: filtered.length, offset: 0, limit: 50, results: filtered });
    }

    if (path === "/api/v1/study-plan/v3/tasks/pool-dismissed-1/restore" && req.method() === "POST") {
      calls.restoredIds.push("pool-dismissed-1");
      poolItems = poolItems.map((item) =>
        item.id === "pool-dismissed-1" ? { ...item, state: "pool_ready" } : item
      );
      return send({ ok: true, id: "pool-dismissed-1", state: "pool_ready" });
    }

    if (path === "/api/v1/study-plan/v3/analytics") {
      return send({
        overall_readiness: 76,
        latest_report: {
          created_at: "2026-10-16T06:00:00Z",
          fallback_used: true,
          output: {
            summary: "Deterministic 48h schedule summary: steady core coverage.",
            recommendations: ["Complete Sheet 1 questions after reading"],
            weak_areas: ["Oral Histology"]
          }
        },
        subjects: [
          {
            catalog_subject_id: "subj-1",
            subject_title: "Oral Histology",
            sheet_state: "in_progress",
            schedule_risk: "on_track",
            sample_size: 18,
            readiness_score: 76,
            verified_coverage_pct: 64,
            task_completion_pct: 80,
            mastery_score: 72,
            declared_external_pct: 0,
            confidence: "moderate"
          }
        ]
      });
    }

    if (path === "/api/v1/study-plan/v3/availability" && req.method() === "PUT") {
      const body = req.postDataJSON();
      calls.availabilitySaves.push(body);
      availability = { ...availability, ...body, revision: availability.revision + 1 };
      return send(availability);
    }

    if (path === "/api/v1/study-plan/v3/profile/reset" && req.method() === "POST") {
      calls.profileResets += 1;
      return send({ ok: true, memory_epoch: 2 });
    }

    if (path === "/api/v1/study-plan/v3/replan" && req.method() === "POST") {
      calls.replanCalls += 1;
      return send({ ok: true, status: "rebalanced" });
    }

    return send({ count: 0, results: [] });
  });

  return calls;
}

test("Study Plan 3.0 V3-enabled workspace covers Today, Plan (auto_48h), Pool (curriculum_backlog + restore), Analytics, and Settings privacy reset in EN", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });

  await page.goto("/#/study-plan");

  // Must mount V3 shell (not legacy fallback)
  await expect(page.locator(".sp3-shell")).toBeVisible();
  await expect(page.getByText("Oral Histology — Sheet 1")).toBeVisible();

  // Complete a task manually and pull the next task from backlog
  await page.getByRole("button", { name: "Mark Done (Self-reported)" }).click();
  await expect.poll(() => calls.completedManual).toBe(1);
  await page.getByRole("button", { name: "Pull Next Task" }).click();
  await expect.poll(() => calls.pulledNext).toBe(1);
  await expect(page.getByText("Dental Anatomy — Overflow Backlog Sheet 81")).toBeVisible();

  // Plan tab: active plan + 48h auto_48h revision history
  await page.getByRole("tab", { name: "Plan", exact: true }).click();
  await expect(page.getByText("Midterm Dental Block")).toBeVisible();
  await expect(page.getByText("auto_48h")).toBeVisible();

  // Task Pool tab: filter curriculum_backlog (80-task cap overflow) and restore dismissed item
  await page.getByRole("tab", { name: "Task Pool", exact: true }).click();
  await page.locator("#sp3-pool-state").selectOption("curriculum_backlog");
  await expect(page.getByText("Dental Anatomy — Overflow Backlog Sheet 81")).toBeVisible();
  await expect(page.locator("#sp3-pool-state option[value='curriculum_backlog']")).toHaveText("Curriculum backlog");

  await page.locator("#sp3-pool-state").selectOption("dismissed");
  await expect(page.getByText("Optional Past Paper — 2024")).toBeVisible();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => calls.restoredIds).toEqual(["pool-dismissed-1"]);

  // Analytics tab: lazy-loaded separated metrics + deterministic fallback report
  await page.getByRole("tab", { name: "Analytics", exact: true }).click();
  await expect(page.getByText("76 / 100")).toBeVisible();
  await expect(page.getByText("Deterministic 48h schedule summary: steady core coverage.")).toBeVisible();

  // Settings tab: save availability + reset learning profile
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await page.locator("#sp3-daily-min").fill("150");
  await page.getByRole("button", { name: "Save Availability" }).click();
  await expect.poll(() => calls.availabilitySaves.length).toBe(1);
  expect(calls.availabilitySaves[0].daily_minutes).toBe(150);

  await page.getByRole("button", { name: "Reset Learning Profile", exact: true }).click();
  const resetDialog = page.getByRole("alertdialog", { name: "Reset your learning profile?" });
  await expect(resetDialog).toBeVisible();
  expect(calls.profileResets).toBe(0);
  await resetDialog.getByRole("button", { name: "Reset Learning Profile", exact: true }).click();
  await expect.poll(() => calls.profileResets).toBe(1);

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("Study Plan 3.0 V3-enabled workspace renders cleanly in Arabic RTL at 390px mobile without overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountStudyPlanV3(page, { locale: "ar" });

  await page.goto("/#/study-plan");
  await expect(page.locator(".sp3-shell")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
  await expect(page.getByText("Oral Histology — Sheet 1")).toBeVisible();

  // Switch to Task Pool tab in Arabic and confirm curriculum_backlog Arabic translation renders
  await page.getByRole("tab").nth(2).click();
  await page.locator("#sp3-pool-state").selectOption("curriculum_backlog");
  await expect(page.locator("#sp3-pool-state option[value='curriculum_backlog']")).toHaveText("قائمة انتظار المنهج");
  await expect(page.getByText("Dental Anatomy — Overflow Backlog Sheet 81")).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});


test("Study Plan 3.1 wizard separates goal, subjects and study style, preserving real capacity and preview payload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });
  await page.goto("/#/study-plan");
  await expect(page.locator(".sp3-day-hero")).toBeVisible();
  await expect(page.locator(".sp3-progress-ring")).toContainText("0%");
  await page.locator(".sp3-header-actions button").first().click();
  const dialog = page.getByRole("dialog", { name: "Create Study Plan" });
  await expect(dialog).toBeVisible();
  await dialog.locator('input[name="sp3-wiz-goal"][value="custom_date"]').check();
  await dialog.locator("#sp3-wiz-title").fill("Finals");
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.getByText("Oral Histology", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await expect(dialog.locator(".sp3-capacity-summary")).toContainText("120");
  await dialog.locator('input[name="sp3-wiz-mode"][value="beginning"]').check();
  await dialog.locator('input[name="sp3-wiz-edition"][value="lockin"]').check();
  await dialog.getByRole("button", { name: "Check Feasibility" }).click();
  await expect.poll(() => calls.previews.length).toBe(1);
  expect(calls.previews[0]).toMatchObject({ daily_minutes: 120, edition: "lockin" });
  expect(calls.previews[0].scopes.length).toBeGreaterThan(0);
  await expect(dialog.locator(".sp3-wizard-counter")).toContainText("4 / 4");
  await expect(dialog.locator(".sp3-review-summary")).toContainText("Finals");
  await expect(dialog.locator(".sp3-wizard-footer")).toBeVisible();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await expect(dialog.locator('input[name="sp3-wiz-mode"][value="beginning"]')).toBeChecked();
  await expect(dialog.locator('input[name="sp3-wiz-edition"][value="lockin"]')).toBeChecked();
});


test("Study Plan 3.1 filters actual tasks, reflects completion, and opens selected calendar day", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });
  await page.goto("/#/study-plan");
  const ring = page.getByRole("progressbar", { name: "Today's progress" });
  await expect(ring).toHaveAttribute("aria-valuenow", "0");
  await page.locator(".sp3-task-filters").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No tasks in this view.")).toBeVisible();
  await page.locator(".sp3-task-filters").getByRole("button", { name: "To do", exact: true }).click();
  await page.getByRole("button", { name: "Mark Done (Self-reported)" }).click();
  await expect.poll(() => calls.completedManual).toBe(1);
  await expect(ring).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByText("No tasks in this view.")).toBeVisible();
  await page.locator(".sp3-task-filters").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("Oral Histology — Sheet 1")).toBeVisible();
  const request = page.waitForRequest(req => new URL(req.url()).pathname.endsWith("/study-plan/v3/calendar"));
  await page.locator(".sp3-week-day").nth(1).click();
  await request;
  await expect(page.getByRole("tab", { name: "Plan", exact: true })).toHaveAttribute("aria-selected", "true");
});


test("Study Plan 3.1 keyboard tabs and collapsed secondary task actions", async ({ page }) => {
  await mountStudyPlanV3(page, { locale: "en" });
  await page.goto("/#/study-plan");
  const today = page.getByRole("tab", { name: "Today", exact: true });
  await expect(today).toBeVisible();
  await expect(page.locator(".sp3-task-more").first()).not.toHaveAttribute("open", "");
  await page.locator(".sp3-task-more summary").first().click();
  await expect(page.locator(".sp3-task-more").first()).toHaveAttribute("open", "");
  await today.focus();
  await today.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Plan", exact: true })).toHaveAttribute("aria-selected", "true");
});


test("Starmo Study Plan recommendations appear within one conversation and obey confirmation", async ({ page }) => {
  await mountStudyPlanV3(page, { locale: "en" });
  const recommendation = { id: "iv-1", concept_id: "concept-1", title_en: "Review Oral Histology", title_ar: "راجع الهستو", priority: .9, proactive_eligible: true, est_min: 15 };
  let delivered = 0, applied = 0;
  await page.route("**/api/v1/intelligence/starmo/context?*", route => route.fulfill({ json: {
    mode: "balanced", can_surface_proactively: true, recommendations: [recommendation],
    flags: { personal_bundle_deterministic: true },
  }}));
  await page.route("**/api/v1/intelligence/starmo/nudge-surface", route => {
    delivered++;
    return route.fulfill({ json: { allowed: true } });
  });
  await page.route("**/api/v1/intelligence/starmo/action", route => route.fulfill({ json: {
    reply_en: "Add a 15-minute review?", proposal: { id: "patch-1", confirm_token: "token", expected_revision: 1, summary_en: "Add a 15-minute review?" },
  }}));
  await page.route("**/api/v1/intelligence/plan-patches/patch-1/apply", route => {
    applied++;
    return route.fulfill({ json: { id: "patch-1" } });
  });
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Starmo" });
  const thread = dialog.getByRole("log");
  await expect(thread.getByText("Review Oral Histology", { exact: true })).toBeVisible();
  await expect(dialog.locator(".sp3-starmo-tabs")).toHaveCount(0);
  expect(delivered).toBe(1);
  await thread.getByRole("button", { name: "Add to Plan", exact: true }).click();
  await expect(thread.getByTestId("starmo-patch-confirm")).toBeVisible();
  expect(applied).toBe(0);
  await thread.getByTestId("starmo-patch-confirm-btn").click();
  await expect.poll(() => applied).toBe(1);
  await expect(thread.getByTestId("starmo-patch-undo-btn")).toBeVisible();
});

test("Starmo quiet mode shows suggestions only on request", async ({ page }) => {
  await mountStudyPlanV3(page, { locale: "en" });
  let delivered = 0;
  await page.route("**/api/v1/intelligence/starmo/context?*", route => route.fulfill({ json: {
    mode: "quiet", can_surface_proactively: false, flags: {}, recommendations: [
      { id: "iv-1", title_en: "Review Oral Histology", proactive_eligible: false },
    ],
  }}));
  await page.route("**/api/v1/intelligence/starmo/nudge-surface", route => {
    delivered++;
    return route.fulfill({ json: { allowed: false } });
  });
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  const thread = page.getByRole("dialog", { name: "Starmo" }).getByRole("log");
  await expect(thread.getByRole("button", { name: "Suggest what to study" })).toBeVisible();
  await expect(thread.getByText("Review Oral Histology", { exact: true })).toHaveCount(0);
  await thread.getByRole("button", { name: "Suggest what to study" }).click();
  await expect(thread.getByText("Review Oral Histology", { exact: true })).toBeVisible();
  expect(delivered).toBe(0);
});

test("Study Plan settings quick controls preserve availability payload and confirmation", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const calls = await mountStudyPlanV3(page,{locale:"en"});
  await page.goto("/#/study-plan?tab=settings");
  const settings = page.locator(".sp3-settings");
  await expect(settings).toBeVisible();
  await settings.getByRole("group",{name:"Daily time presets"}).getByRole("button",{name:"3 h",exact:true}).click();
  await expect(settings.locator("#sp3-daily-min")).toHaveValue("180");
  await settings.getByRole("group",{name:"Session length presets"}).getByRole("button",{name:"25 min",exact:true}).click();
  await settings.locator('.sp3-settings-choice:has(input[name="sp3-mode"][value="custom"])').click();
  await settings.locator('.sp3-settings-choice:has(input[name="sp3-rhythm"][value="fragmented"])').click();
  await settings.locator(".sp3-settings-switch-row").click();
  await expect(settings.locator("#sp3-post-exam-pct")).toHaveCount(0);
  await settings.locator("#sp3-daily-min").fill("500");
  await expect(settings.getByRole("button",{name:"Save Availability"})).toBeDisabled();
  await settings.locator("#sp3-daily-min").fill("180");
  await settings.getByRole("button",{name:"Save Availability"}).click();
  await expect.poll(()=>calls.availabilitySaves.length).toBe(1);
  expect(calls.availabilitySaves[0]).toMatchObject({daily_minutes:180,session_minutes:25,mode:"custom",study_rhythm:"fragmented",post_exam_study_enabled:false});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
