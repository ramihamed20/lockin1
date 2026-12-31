import { checkStudentLoading } from "./helpers/studentLoading.js";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";

// These API fixtures require page.route to intercept requests after navigation.
test.use({ serviceWorkers: "block" });

const TODAY = "2026-10-16";

async function mountStudyPlanV3(page, { locale = "en", shortfall = false, previewFailures = 0 } = {}) {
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
    creations: [],
    previews: [],
    assistantMessages: [],
    assistantConfirmations: []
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
    if (path === "/api/v1/study-plan/v3/assistant/status") {
      return send({ used: 0, remaining: 5, limit: 5 });
    }
    if (path === "/api/v1/study-plan/v3/assistant/message") {
      const body = req.postDataJSON();
      calls.assistantMessages.push(body);
      if (["Why this task?", "لماذا هذه المهمة؟", "What should I study?"].includes(body.message)) {
        return send({
          status: "executed", action: "explain_plan", thread_token: "plan-thread",
          result: {
            reply: locale === "ar"
              ? "مراجعة أنسجة الفم مقررة قبل الامتحان."
              : "Oral Histology is scheduled before the exam.",
            source: "ai",
          },
        });
      }
      if (body.message === "Can I defer it?") {
        return send({
          status: "proposed", action: "defer_today_task", requires_confirmation: true,
          confirm_token: "proposal", thread_token: "plan-followup",
          args: { task_id: "task-1", until_date: "2026-10-17" },
          result: { reply: "I can defer that task.", source: "ai", target_label: todayTasks[0].title },
        });
      }
      return send({
        status: "executed", action: "explain_plan",
        result: {
          source: "saved_plan", reply: "AI is unavailable right now. Here is your saved plan.",
          summary: { total_tasks: 1, completed_tasks: 0, overdue_tasks: 1 },
          active_plans: 1, due_reviews_count: 4,
        },
      });
    }
    if (path === "/api/v1/study-plan/v3/assistant/confirm") {
      calls.assistantConfirmations.push(req.postDataJSON());
      return send({ error: { code: "conflict", message: "The plan has changed." } }, 409);
    }
    if (path === "/api/v1/operations/session") return send({}, 403);
    if (path === "/api/v1/catalog/materials") {
      return send({
        count: 2,
        results: [
          { id: "subj-1", slug: "oral-histology", title: "Oral Histology", added: true,
            sheets: [{ learningObjectId: "sheet-a", slug: "sheet-a", title: "Sheet A" }] },
          { id: "subj-2", slug: "dental-anatomy", title: "Dental Anatomy", sheets: [] }
        ]
      });
    }

    if (path === "/api/v1/study-plan/v3/plans/preview-feasibility") {
      calls.previews.push(req.postDataJSON());
      if (calls.previews.length <= previewFailures) {
        return send({ detail: "Could not estimate plan." }, 503);
      }
      return send({
        estimated_required_minutes: 600,
        available_minutes: shortfall ? 300 : 900,
        days_available: 5,
        rescue_recommended: shortfall,
        estimated_shortfall_minutes: shortfall ? 300 : 0
      });
    }
    if (path === "/api/v1/study-plan/v3/plans" && req.method() === "POST") {
      calls.creations.push(req.postDataJSON());
      return send({ ...plans[0], generation: { status: "scheduled" } }, 201);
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
            recommended_actions: ["Complete Sheet 1 questions after reading"],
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
            confidence: "moderate",
            breakdown: { total_sheets: 3, verified_sheets: 1, due_reviews: 4 }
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

test("Starmo carries the plan conversation, confirms changes explicitly and marks fallback", async ({ page }) => {
  const calls = await mountStudyPlanV3(page);
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  const chat = page.getByTestId("study-companion-ai-chat");
  const input = chat.locator("textarea");
  const sendQuestion = async (question) => {
    await input.click();
    await input.fill(question);
    await expect(input).toHaveValue(question);
    await chat.getByRole("button", { name: "Send", exact: true }).click();
  };

  await sendQuestion("Why this task?");
  await expect(chat.getByText("Oral Histology is scheduled before the exam.")).toBeVisible();
  await expect(chat.getByText("Starmo · AI", { exact: true })).toBeVisible();

  await sendQuestion("Can I defer it?");
  await expect(chat.getByText("Oral Histology — Sheet 1", { exact: true })).toBeVisible();
  expect(calls.assistantMessages[1].thread_token).toBe("plan-thread");
  expect(calls.assistantConfirmations).toEqual([]);
  await chat.getByRole("button", { name: /^Confirm/ }).click();
  expect(calls.assistantConfirmations).toEqual([{ confirm_token: "proposal" }]);
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();

  await sendQuestion("Is tomorrow a rest day?");
  await expect(chat.getByText(/AI is unavailable right now/)).toBeVisible();
  await expect(chat.getByText("Starmo · Study plan", { exact: true })).toBeVisible();
  await expect(chat.getByText("Applied", { exact: true })).toHaveCount(0);
});

test("Starmo displays a plan explanation in Arabic", async ({ page }) => {
  const calls = await mountStudyPlanV3(page, { locale: "ar" });
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "Starmo", exact: true }).click();
  const chat = page.getByTestId("study-companion-ai-chat");
  await chat.locator("textarea").fill("لماذا هذه المهمة؟");
  await chat.locator("button[type=submit]").click();
  await expect(chat.getByText("مراجعة أنسجة الفم مقررة قبل الامتحان.")).toBeVisible();
  expect(calls.assistantMessages[0]).toMatchObject({
    message: "لماذا هذه المهمة؟", language: "ar",
  });
});

test("Study Plan 3.0 V3-enabled workspace covers Today, Plan (history and pool hidden, task recovery preserved), Analytics, and Settings privacy reset in EN", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });

  await page.goto("/#/study-plan");

  // Must mount V3 shell (not legacy fallback)
  await expect(page.locator(".sp3-shell")).toBeVisible();
  await expect(page.getByText("Oral Histology — Sheet 1")).toBeVisible();

  // Complete a task manually via the three-dots menu and pull the next task from backlog
  await page.locator(".sp3-task-more summary").first().click();
  await page.getByRole("button", { name: "Mark Done (Self-reported)" }).click();
  await expect.poll(() => calls.completedManual).toBe(1);
  await page.getByRole("button", { name: "Pull Next Task" }).click();
  await expect.poll(() => calls.pulledNext).toBe(1);
  await expect(page.getByText("Dental Anatomy — Overflow Backlog Sheet 81")).toBeVisible();

  // Plan tab retains the calendar but not student-facing revision history.
  const calendarResponse = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/study-plan/v3/calendar");
  await page.getByRole("tab", { name: "Plan", exact: true }).click();
  await calendarResponse;
  await expect(page.getByText("Midterm Dental Block")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Revision History & Rollback" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Roll Back Future" })).toHaveCount(0);
  await expect(page.getByText("auto_48h")).toHaveCount(0);

  // Internal pool is not a tab; restore remains available on demand.
  await expect(page.getByRole("tab", { name: "Task Pool", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab")).toHaveCount(4);
  await expect(page.locator("#sp3-task-recovery")).toHaveCount(0);
  await page.getByRole("button", { name: "Restore dismissed or deferred tasks" }).click();
  await expect(page.getByText("Optional Past Paper — 2024")).toBeVisible();
  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect.poll(() => calls.restoredIds).toEqual(["pool-dismissed-1"]);

  // Progress tab: study metrics and automatically generated recommendations.
  await page.getByRole("tab", { name: "Progress", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Your study progress" })).toBeVisible();
  await expect(page.getByText("Complete Sheet 1 questions after reading")).toBeVisible();

  // Settings tab: save availability + reset learning profile
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  await page.getByLabel("Custom time (minutes)").fill("150");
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

  // Four tabs in RTL, and old pool URLs fall back to Today.
  await expect(page.getByRole("tab")).toHaveCount(4);
  await expect(page.getByRole("tab", { name: "مخزون المهام" })).toHaveCount(0);
  await page.goto("/#/study-plan?tab=pool");
  await expect(page.getByRole("tab", { name: "اليوم", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "الخطة", exact: true }).click();
  await page.getByRole("button", { name: "استعادة المهام المستبعدة أو المؤجلة" }).click();
  await expect(page.getByText("Optional Past Paper — 2024")).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});


test("automatic Study Plan creation uses the selected goal, outside study, and days off", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });
  await page.goto("/#/study-plan");
  await expect(page.locator(".sp3-day-hero")).toBeVisible();
  await expect(page.locator(".sp3-hero-progress")).toHaveAttribute("aria-valuenow", "0");
  await page.getByRole("button", { name: "+ New Plan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Study Plan" });
  await expect(dialog).toBeVisible();
  const target = await dialog.getByLabel("Target completion date").inputValue();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByText("Studied outside Lock-in (0)", { exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Oral Histology · Sheet A" }).check();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByLabel("Custom time (minutes)").fill("150");
  await dialog.getByRole("checkbox", { name: "Mon", exact: true }).check();
  await dialog.getByLabel("Date", { exact: true }).fill("2026-12-20");
  await dialog.getByRole("button", { name: "Add date" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("region", { name: "Estimated feasibility" })).toBeVisible();
  expect(calls.previews[0].availability.daily_minutes).toBe(150);
  expect(calls.previews[0].availability.date_minutes).toEqual({ "2026-12-20": 0 });
  await dialog.getByRole("button", { name: "Create & Schedule Plan" }).click();
  await expect.poll(() => calls.creations.length).toBe(1);
  expect(calls.creations[0]).toMatchObject({
    client_request_id: expect.any(String),
    goal_type: "custom_date",
    target_date: target,
    availability: {
      expected_revision: 1, daily_minutes: 150, weekdays: [1, 2, 3, 4],
      weekly_minutes: {}, date_minutes: { "2026-12-20": 0 }, acknowledge_over_8h: false
    },
    exclusions: [{ sheet_id: "sheet-a", reason: "studied_externally" }]
  });
});


test("Study Plan 3.1 filters actual tasks, reflects completion, and opens selected calendar day", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mountStudyPlanV3(page, { locale: "en" });
  await page.goto("/#/study-plan");
  const bar = page.getByRole("progressbar", { name: "Today's progress" });
  await expect(bar).toHaveAttribute("aria-valuenow", "0");
  await page.locator(".sp3-task-filters").getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByText("No tasks in this view.")).toBeVisible();
  await page.locator(".sp3-task-filters").getByRole("button", { name: "To do", exact: true }).click();
  await page.locator(".sp3-task-more summary").first().click();
  await page.getByRole("button", { name: "Mark Done (Self-reported)" }).click();
  await expect.poll(() => calls.completedManual).toBe(1);
  await expect(bar).toHaveAttribute("aria-valuenow", "100");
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
    plan_patch_mutations_enabled: true,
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
  const chat = page.getByTestId("study-companion-ai-chat");
  const thread = chat.getByRole("log");
  await expect(thread.getByText("Review Oral Histology", { exact: true })).toHaveCount(0);
  await chat.locator("textarea").fill("What should I study?");
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await expect(thread.getByText("Oral Histology is scheduled before the exam.")).toBeVisible();
  expect(delivered).toBe(0);
});

test("automatic Study Plan settings save rest days and validate high daily availability", async ({page}) => {
  await page.setViewportSize({width:390,height:844});
  const calls = await mountStudyPlanV3(page,{locale:"en"});
  await page.goto("/#/study-plan");
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const settings = page.locator(".sp3-settings");
  await expect(settings).toBeVisible();
  const minutes = settings.getByLabel("Custom time (minutes)");
  await minutes.fill("500");
  await expect(minutes).toHaveValue("500");
  await expect(settings.getByRole("checkbox", { name: /confirm I intentionally/ })).toBeVisible();
  expect(await settings.locator("form").evaluate((form) => form.checkValidity())).toBe(false);
  await minutes.fill("180");
  await settings.getByRole("checkbox", { name: "Wed", exact: true }).check();
  await settings.getByLabel("Date", { exact: true }).fill("2026-12-22");
  await settings.getByRole("button", { name: "Add date" }).click();
  await expect(settings.getByText(/2026-12-22.*No study/)).toBeVisible();
  await settings.getByRole("button",{name:"Save Availability"}).click();
  await expect.poll(()=>calls.availabilitySaves.length).toBe(1);
  expect(calls.availabilitySaves[0]).toEqual({
    expected_revision: 1, daily_minutes: 180, weekdays: [0, 1, 3, 4],
    weekly_minutes: {}, date_minutes: { "2026-12-22": 0 }, acknowledge_over_8h: false
  });
  expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});

test("shortfall requires explicit consent and can be re-estimated", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mountStudyPlanV3(page, { shortfall: true });
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "+ New Plan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Study Plan" });
  for (let step = 0; step < 3; step++) await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByText("Your available time may not be enough.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const create = dialog.getByRole("button", { name: "Create & Schedule Plan" });
  await expect(create).toBeDisabled();
  expect(calls.creations).toHaveLength(0);
  await dialog.getByRole("checkbox", { name: "Create anyway with Rescue Mode if needed" }).check();
  await expect(create).toBeEnabled();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await dialog.getByLabel("Custom time (minutes)").fill("180");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(create).toBeDisabled();
  expect(calls.previews).toHaveLength(2);
  expect(calls.previews[1].availability.daily_minutes).toBe(180);
  await dialog.getByRole("checkbox", { name: "Create anyway with Rescue Mode if needed" }).check();
  await create.click();
  await expect.poll(() => calls.creations.length).toBe(1);
});


test("failed feasibility request retains schedule draft for retry", async ({ page }) => {
  const calls = await mountStudyPlanV3(page, { previewFailures: 1 });
  await page.goto("/#/study-plan");
  await page.getByRole("button", { name: "+ New Plan", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create Study Plan" });
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByRole("button", { name: "Next" }).click();
  await dialog.getByLabel("Custom time (minutes)").fill("150");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Custom time (minutes)")).toHaveValue("150");
  expect(calls.creations).toHaveLength(0);
  await dialog.getByRole("button", { name: "Next" }).click();
  await expect(dialog.getByRole("region", { name: "Estimated feasibility" })).toBeVisible();
  expect(calls.previews).toHaveLength(2);
  expect(calls.previews[1].availability.daily_minutes).toBe(150);
});

test("student loading shows plan tabs and the dashboard bar", async ({ page }) => {
  await mountStudyPlanV3(page, { locale: "ar" });
  await checkStudentLoading(page, { path: "study-plan", request: "study-plan/v3/today", ready: ".sp3-shell" });
});

for (const scenario of [
  { name: "Phone EN Light", viewport: { width: 390, height: 844 }, locale: "en", theme: "day" },
  { name: "iPad AR Dark", viewport: { width: 820, height: 1180 }, locale: "ar", theme: "night" },
  { name: "Desktop EN Dark", viewport: { width: 1280, height: 800 }, locale: "en", theme: "night" },
  { name: "Desktop AR Light", viewport: { width: 1280, height: 800 }, locale: "ar", theme: "day" },
]) {
  test(`Study Plan 0.1.7 redesign passes all tabs, plan menu & wizard on ${scenario.name}`, async ({ page }) => {
    await page.setViewportSize(scenario.viewport);
    await page.addInitScript((theme) => {
      localStorage.setItem("lock-in.theme", theme);
    }, scenario.theme);
    await mountStudyPlanV3(page, { locale: scenario.locale });
    await page.goto("/#/study-plan");
    await page.evaluate((theme) => {
      document.documentElement.setAttribute("data-theme", theme);
    }, scenario.theme);

    const ar = scenario.locale === "ar";
    await expect(page.locator(".sp3-shell")).toBeVisible();
    await expect(page.locator(".sp3-day-hero .sp3-hero-art")).toBeVisible();
    await expect(page.locator(".sp3-today-kpis .sp3-kpi")).toHaveCount(3);

    // Check overflow on Today
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Plan tab + unified three-dots plan menu
    await page.getByRole("tab", { name: ar ? "الخطة" : "Plan", exact: true }).click();
    await expect(page.locator(".sp3-plan-item")).toBeVisible();
    await page.locator(".sp3-plan-more summary").first().click();
    await expect(page.locator(".sp3-plan-more .sp3-menu-panel")).toBeVisible();
    await expect(page.getByRole("button", { name: ar ? "حذف الخطة" : "Delete plan" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Progress tab + approved subject art
    await page.getByRole("tab", { name: ar ? "تقدمي" : "Progress", exact: true }).click();
    await expect(page.locator(".sp3-analytics-hero-art")).toBeVisible();
    await expect(page.locator(".sp3-analytics-subject-art")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Settings tab + full clear hour & rest-day buttons
    await page.getByRole("tab", { name: ar ? "الإعدادات" : "Settings", exact: true }).click();
    await expect(page.locator(".sp3-time-presets button")).toHaveCount(6);
    await expect(page.locator(".sp3-rest-days .sp3-rest-day")).toHaveCount(7);
    await page.locator(".sp3-time-presets button").nth(2).click();
    await expect(page.locator(".sp3-time-presets button").nth(2)).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Create Plan wizard stages
    await page.getByRole("button", { name: ar ? "+ خطة جديدة" : "+ New Plan", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: ar ? "إنشاء خطة دراسية" : "Create Study Plan" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".sp3-wizard-steps li")).toHaveCount(4);
    await dialog.getByRole("button", { name: ar ? "التالي" : "Next" }).click();
    await dialog.getByRole("button", { name: ar ? "التالي" : "Next" }).click();
    await expect(dialog.locator(".sp3-time-presets button")).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: ar ? "إغلاق" : "Close" }).click();
  });
}
