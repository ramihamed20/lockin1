import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";

const TODAY = "2026-10-16";
const MATERIALS = [{ slug: "oral-histology", title: "Oral Histology", sheets: [] }, { slug: "dental-anatomy", title: "Dental Anatomy", sheets: [] }];
async function planner(page, { configured = false, locale = "en", materials = [], items: seeded = [], v3Denial = { detail: "Study Plan 3.0 not enabled." } } = {}) {
  let profile = { configured, mode: "normal", revision: configured ? 1 : 0, daily_minutes: 60, session_minutes: 25, weekdays: [0,1,2,3,4], subjects: [], timezone: "Africa/Tripoli" };
  let items = seeded.map(item => ({ ...item }));
  let rejectSave = false;
  let stalePreview = false;
  await page.addInitScript(locale => { localStorage.setItem("lock-in.locale", locale); localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())); }, locale);
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const send = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (await fulfillAccessContract(route, path)) return;
    if (path === "/api/v1/auth/session") return send({ user: studentSession({ id: "planner-student", preferred_language: locale }) });
    if (path === "/api/v1/auth/csrf") return send({ csrf_token: "planner-csrf" });
    if (path === "/api/v1/operations/session") return send({}, 403);
    if (path === "/api/v1/study-plan/v3/today") return send(v3Denial, 403);
    if (path === "/api/v1/catalog/materials") return send({ count: materials.length, results: materials });
    if (path === "/api/v1/study-plan") {
      const overdue = items.filter(item => item.status === "planned" && item.scheduled_date < TODAY);
      const selected = items.filter(item => item.scheduled_date >= url.searchParams.get("from") && item.scheduled_date <= url.searchParams.get("to"));
      return send({ profile, today: TODAY, progress: { completed_days: 3, session_minutes: 15, ready_for_normal: false }, overdue, overdue_count: overdue.length, count: selected.length, results: selected, summary: { planned_count: selected.length, completed_count: selected.filter(item => item.status === "completed").length, planned_minutes: selected.reduce((sum,item) => sum+item.duration_minutes,0), completed_minutes: selected.filter(item => item.status === "completed").reduce((sum,item) => sum+item.duration_minutes,0), today_minutes: selected.filter(item => item.scheduled_date === TODAY).reduce((sum,item) => sum+item.duration_minutes,0) } });
    }
    if (path === "/api/v1/study-plan/profile") {
      const body = request.postDataJSON();
      expect(body.expected_revision).toBe(profile.revision);
      if (rejectSave) return send({ error: { code: "invalid", message: "The request could not be completed.", fields: { timezone: ["Choose a valid timezone."] }, field_codes: { timezone: ["invalid_timezone"] }, request_id: "planner-field-error" } }, 400);
      profile = { ...profile, ...body, revision: profile.revision + 1, configured: true };
      return send(profile);
    }
    if (path === "/api/v1/study-plan/preview") { stalePreview = false; return send({ count: 1, minutes: profile.mode === "beginning" ? 15 : 25, preview_token: "a".repeat(64), items: [{ title: "Study session", subject: "", scheduled_date: TODAY, duration_minutes: profile.mode === "beginning" ? 15 : 25 }] }); }
    if (path === "/api/v1/study-plan/generate") {
      if (stalePreview) return send({error:{code:"plan_changed",message:"Refresh your plan"}},409);
      expect(request.postDataJSON().preview_token).toBe("a".repeat(64));
      items.push({ id: "generated", title: "Study session", subject: "", generated: true, plan_mode: profile.mode, scheduled_date: TODAY, duration_minutes: 25, status: "planned", revision: 1 });
      return send({ count: 1, results: items });
    }
    if (path === "/api/v1/study-plan/items") {
      const body = request.postDataJSON();
      expect(body.client_request_id).toMatch(/^[\da-f-]{36}$/);
      const item = { ...body, id: "manual", status: "planned", generated: false, revision: 1 };
      items.push(item); return send(item, 201);
    }
    if (path.startsWith("/api/v1/study-plan/items/")) {
      const id = path.split("/").at(-1);
      const item = items.find(item => item.id === id);
      if (request.method() === "DELETE") { items = items.filter(item => item.id !== id); return route.fulfill({ status: 204 }); }
      const body = request.postDataJSON();
      if (body.expected_revision !== item.revision) return send({error:{code:"plan_changed",message:"Refresh your plan"}},409);
      Object.assign(item, body, { revision: item.revision + 1 }); return send(item);
    }
    return send({ count: 0, results: [] });
  });
  return { reject: value => { rejectSave = value; }, getProfile: () => profile, getItems: () => items, changeItem: (id, changes) => { Object.assign(items.find(item => item.id === id), changes); stalePreview = true; } };
}

async function saveWizard(page) {
  const steps = page.locator(".plan-wizard-steps > button");
  for (let index = 0; index < 4; index += 1) {
    if (await steps.last().getAttribute("aria-current") === "step") break;
    await page.locator(".plan-wizard-next").click();
  }
  await page.locator(".plan-wizard-next").click();
}


async function selectStage(page, title) { await page.locator(".plan-journey-steps button").filter({ hasText: title }).click(); }

test("wizard reveals one step at a time, validates days and preserves earlier answers", async ({ page }) => {
  const state = await planner(page);
  await page.goto("/#/study-plan");
  await expect(page.locator(".plan-wizard-steps > button")).toHaveCount(4);
  await expect(page.getByLabel("Minutes per day", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Subjects", { exact: true })).toHaveCount(0);
  await page.locator(".plan-wizard-next").click();
  await page.getByLabel("Minutes per day", { exact: true }).fill("75");
  await page.locator(".plan-wizard-next").click();
  while (await page.locator(".plan-weekdays input:checked").count()) {
    await page.locator(".plan-weekdays input:checked").first().locator("..").click();
  }
  await page.locator(".plan-wizard-next").click();
  await expect(page.locator(".plan-error[role=alert]")).toContainText("Choose at least one study day.");
  await page.locator(".plan-weekdays label").first().click();
  await page.getByLabel("Subjects", { exact: true }).fill("Anatomy");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByLabel("Minutes per day", { exact: true })).toHaveValue("75");
  await page.locator(".plan-wizard-next").click();
  await expect(page.getByLabel("Subjects", { exact: true })).toHaveValue("Anatomy");
  await page.locator(".plan-wizard-next").click();
  await expect(page.getByLabel("Timezone", { exact: true })).toHaveCount(0);
  await expect(page.locator(".plan-wizard-timezone")).toHaveCount(0);
  await page.locator(".plan-wizard-next").click();
  await expect(page.locator(".plan-hero")).toBeVisible();
  // The server still receives a timezone for correct local-day scheduling,
  // even though students never need to enter or see this technical setting.
  expect(state.getProfile().timezone).toBeTruthy();
});

for (const [width, locale] of [[390, "en"], [820, "ar"]]) {
  test(`first normal plan goes from onboarding to real session completion at ${width}px in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 844 : 1180 });
    const state = await planner(page, { locale, materials: MATERIALS });
    await page.goto("/#/study-plan");
    await page.locator(".plan-wizard-next").click();
    await page.locator(".plan-wizard-next").click();
    // Choose actual catalog material, rather than generating an unlinked subject.
    await page.locator(".plan-chips[role='group'] .plan-chip").first().click();
    await saveWizard(page);
    await expect(page.locator(".plan-hero")).toBeVisible();
    await expect(page.locator(".plan-preview")).toBeVisible();
    await expect(page.locator(".plan-preview .btn-primary")).toBeVisible();
    await expect(page.locator(".plan-wizard-timezone")).toHaveCount(0);
    expect(state.getProfile().configured).toBe(true);
    expect(state.getProfile().subjects.length).toBe(1);
    // Saving preferences MUST NOT generate tasks without student confirmation.
    expect(state.getItems()).toHaveLength(0);
    await page.screenshot({ path: `output/study-plan/first-review-${width}-${locale}.png`, fullPage: true });
    await page.locator(".plan-preview .btn-primary").click();
    await expect(page.locator(".plan-preview")).toHaveCount(0);
    await expect(page.locator(".plan-task-list li")).toHaveCount(1);
    expect(state.getItems()).toHaveLength(1);
    // Student completion is persisted and survives reloading the browser.
    await page.locator(".plan-task-list .plan-check").first().click();
    expect(state.getItems()[0].status).toBe("completed");
    await page.reload();
    await expect(page.locator(".plan-task-list .plan-check").first()).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: `output/study-plan/first-completed-${width}-${locale}.png`, fullPage: true });
  });
}

test("first custom plan opens a ready-to-use session editor and persists its first task", async ({ page }) => {
  const state = await planner(page);
  await page.goto("/#/study-plan");
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  await saveWizard(page);
  await expect(page.locator(".plan-editor")).toBeVisible();
  await expect(page.locator(".plan-preview")).toHaveCount(0);
  expect(state.getProfile().mode).toBe("custom");
  await page.getByLabel("What will you study?", { exact: true }).fill("Review dental anatomy");
  await page.getByRole("button", { name: "Save session", exact: true }).click();
  await expect(page.locator(".plan-editor")).toHaveCount(0);
  await expect(page.locator(".plan-task-list")).toContainText("Review dental anatomy");
  await page.reload();
  await expect(page.locator(".plan-task-list")).toContainText("Review dental anatomy");
});

test("long subject catalogs stay compact and can be searched before saving", async ({ page }) => {
  const materials = Array.from({ length: 10 }, (_, index) => ({
    slug: `subject-${index + 1}`, title: `Subject ${index + 1}`, sheets: []
  }));
  await planner(page, { materials });
  await page.goto("/#/study-plan");
  await page.locator(".plan-wizard-next").click();
  await page.locator(".plan-wizard-next").click();
  const choices = page.getByRole("group", { name: "Your subjects" });
  await expect(choices.getByRole("button")).toHaveCount(6);
  await page.getByLabel("Find a subject").fill("Subject 9");
  await expect(choices.getByRole("button")).toHaveCount(1);
  await choices.getByRole("button", { name: "Subject 9" }).click();
  await page.getByLabel("Find a subject").fill("");
  await expect(choices.getByRole("button", { name: "Subject 9" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".plan-show-subjects")).toBeVisible();
  await page.locator(".plan-show-subjects").click();
  await expect(choices.getByRole("button", { name: /^Subject \d+$/ })).toHaveCount(10);
  await saveWizard(page);
  await expect(page.locator(".plan-hero")).toBeVisible();
});

test("Beginning and Normal persist preferences, preview sessions and retain completion after reload", async ({ page }) => {
  await planner(page);
  await page.goto("/#/study-plan");
  await page.getByRole("radio", { name: "Beginning", exact: true }).check();
  await page.locator(".plan-wizard-next").click();
  await expect(page.getByText(/Every 3 completed study days/)).toBeVisible();
  await saveWizard(page);
  await expect(page.getByText("3 completed days · new sessions: 15 min")).toBeVisible();
  await page.getByRole("button", { name: "Preview this week" }).click();
  await expect(page.getByRole("heading", { name: "Your week, before you add it" })).toBeVisible();
  await page.getByRole("button", { name: "Add these sessions" }).click();
  await page.getByRole("button", { name: "Complete Study session", exact: true }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Reopen Study session", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Plan settings", exact: true }).click();
  await page.getByRole("radio", { name: "Normal", exact: true }).check();
  await page.locator(".plan-wizard-next").click();
  await page.getByLabel("Minutes per day", { exact: true }).fill("90");
  await saveWizard(page);
  await expect(page.getByRole("button", { name: "Reopen Study session", exact: true })).toBeVisible();
});

test("Custom can create, reschedule and delete a task with an accessible confirmation", async ({ page }) => {
  await planner(page);
  await page.goto("/#/study-plan");
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  await saveWizard(page);
  await page.getByRole("button", { name: "Add session", exact: true }).click();
  await page.getByLabel("What will you study?", { exact: true }).fill("Review anatomy");
  await page.getByRole("button", { name: "Save session", exact: true }).click();
  await page.getByRole("button", { name: "Edit Review anatomy", exact: true }).click();
  await page.getByLabel("Minutes", { exact: true }).fill("40");
  await page.getByRole("button", { name: "Save session", exact: true }).click();
  await expect(page.locator(".plan-task-list")).toContainText("40 min");
  await page.getByRole("button", { name: "Edit Review anatomy", exact: true }).click();
  await page.getByRole("button", { name: "Delete session", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Delete session", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".plan-task-list")).toHaveCount(0);
});

test("a rejected settings save keeps the student's draft for retry", async ({ page }) => {
  const state = await planner(page);
  state.reject(true);
  await page.goto("/#/study-plan");
  await page.locator(".plan-wizard-next").click();
  await page.locator(".plan-wizard-next").click();
  await page.getByLabel("Subjects", { exact: true }).fill("Anatomy, Physiology");
  await saveWizard(page);
  await expect(page.getByRole("alert").filter({ hasText: "Timezone: Choose a valid timezone." })).toBeVisible();
  // Preserve actionable field feedback without exposing an internal request ID.
  await expect(page.getByRole("alert")).not.toContainText("planner-field-error");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(page.getByLabel("Subjects", { exact: true })).toHaveValue("Anatomy, Physiology");
  state.reject(false);
  await saveWizard(page);
  await expect(page.locator(".plan-hero")).toBeVisible();
});

test("students pick their own subjects, use quick choices and pull an overdue session into today", async ({ page }) => {
  const state = await planner(page, { configured: true, materials: MATERIALS, items: [
    { id: "late", title: "Solve questions", subject: "Dental Anatomy", scheduled_date: "2026-10-13", duration_minutes: 30, status: "planned", generated: false, revision: 1 },
    { id: "done", title: "Read the lecture", subject: "Oral Histology", scheduled_date: "2026-10-12", duration_minutes: 30, status: "completed", generated: false, revision: 1 }
  ] });
  await page.goto("/#/study-plan");
  await selectStage(page, "Progress");
  await expect(page.getByRole("progressbar", { name: "This week: 30 of 60 min done" })).toBeVisible();
  await selectStage(page, "My week");
  await expect(page.getByRole("button", { name: /Monday, October 12, 2026 · all sessions done/ })).toBeVisible();
  await selectStage(page, "Catch up");
  await page.getByRole("button", { name: "Move to today", exact: true }).click();
  await expect(page.getByText("Moved to today.")).toBeVisible();
  expect(state.getItems().find(item => item.id === "late").scheduled_date).toBe(TODAY);
  await selectStage(page, "Today");
  await expect(page.getByRole("link", { name: "Study Dental Anatomy", exact: true })).toHaveAttribute("href", /materials\/catalog\/dental-anatomy$/);
  await page.getByRole("button", { name: "Plan settings", exact: true }).click();
  await page.getByRole("radio", { name: "Normal", exact: true }).check();
  await page.locator(".plan-wizard-next").click();
  await page.locator(".plan-wizard-next").click();
  await page.getByRole("group", { name: "Your subjects" }).getByRole("button", { name: "Oral Histology", exact: true }).click();
  await page.getByLabel("Subjects", { exact: true }).fill("Pharmacology");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Remove Pharmacology", exact: true })).toBeVisible();
  await expect(page.getByText("2 of 12 chosen")).toBeVisible();
  const saved = page.waitForRequest(request => request.url().endsWith("/study-plan/profile"));
  await saveWizard(page);
  const savedProfile = (await saved).postDataJSON();
  expect(savedProfile.subjects).toEqual(["Oral Histology", "Pharmacology"]);
  expect(savedProfile.timezone).toBe("Africa/Tripoli");
  expect(state.getProfile().timezone).toBe("Africa/Tripoli");
  await expect(page.locator(".plan-wizard-timezone")).toHaveCount(0);
  await selectStage(page, "Today");
  await page.locator(".plan-hero").getByRole("button", { name: "Add session", exact: true }).click();
  await page.getByRole("button", { name: "Pharmacology", exact: true }).click();
  await page.getByRole("button", { name: "Review my mistakes", exact: true }).click();
  await page.getByRole("button", { name: "45 min", exact: true }).click();
  await expect(page.getByLabel("Minutes", { exact: true })).toHaveValue("45");
  await page.screenshot({ path: "output/study-plan/editor-quick-picks.png", fullPage: true });
  await page.getByRole("button", { name: "Save session", exact: true }).click();
  await expect(page.locator(".plan-task-list")).toContainText("Review my mistakes");
  expect(state.getItems().find(item => item.id === "manual")).toMatchObject({ subject: "Pharmacology", duration_minutes: 45 });
});

for (const [width, height, locale] of [[320,740,"ar"],[390,844,"en"],[820,1180,"ar"],[1194,834,"en"],[1440,900,"en"],[844,390,"ar"]]) {
  test(`planner reflows at ${width}x${height} in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await planner(page, { locale, materials: MATERIALS });
    await page.goto("/#/study-plan");
    await expect(page.locator(".plan-modes")).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(page.locator(".plan-week")).toHaveCount(0);
    await saveWizard(page);
    await selectStage(page, locale === "ar" ? "جدولي" : "My week");
    const strip = page.locator(".plan-day-strip");
    const selected = strip.locator('[aria-pressed="true"]');
    await expect.poll(async () => {
      const [container, button] = await Promise.all([strip.boundingBox(), selected.boundingBox()]);
      return Boolean(container && button && button.x >= container.x - 1 && button.x + button.width <= container.x + container.width + 1);
    }).toBe(true);
    for (const button of await strip.getByRole("button").all()) {
      const bounds = await button.boundingBox();
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: `output/study-plan/setup-${width}-${locale}.png`, fullPage: true });
  });
}


test("moving an overdue session from another week returns to today", async ({page}) => {
  await planner(page,{configured:true,items:[{id:"late",title:"Overdue anatomy",subject:"Anatomy",scheduled_date:"2026-10-01",duration_minutes:25,status:"planned",generated:false,revision:1}]});
  await page.goto("/#/study-plan");
  await selectStage(page,"My week");
  await page.getByRole("button",{name:"Next week",exact:true}).click();
  await selectStage(page,"Catch up");
  await page.getByRole("button",{name:"Move to today",exact:true}).click();
  await expect(page.locator(".plan-week .plan-task-list")).toContainText("Overdue anatomy");
  await expect(page.locator(".plan-day-strip button[aria-pressed=true]")).toHaveAttribute("aria-label",/Friday, October 16/);
});

test("a stale editor refresh keeps changed fields and reloads untouched fields", async ({page}) => {
  const state=await planner(page,{configured:true,items:[{id:"task",title:"Read anatomy",subject:"Anatomy",scheduled_date:TODAY,duration_minutes:25,status:"planned",generated:false,revision:1}]});
  await page.goto("/#/study-plan");
  await page.getByRole("button",{name:"Edit Read anatomy",exact:true}).click();
  await page.getByLabel("What will you study?",{exact:true}).fill("My revised title");
  state.changeItem("task",{duration_minutes:40,revision:2});
  await page.getByRole("button",{name:"Save session",exact:true}).click();
  await page.getByRole("button",{name:"Refresh plan",exact:true}).click();
  await expect(page.getByLabel("What will you study?",{exact:true})).toHaveValue("My revised title");
  await expect(page.getByLabel("Minutes",{exact:true})).toHaveValue("40");
  await page.getByRole("button",{name:"Save session",exact:true}).click();
  await expect(page.locator(".plan-editor")).toHaveCount(0);
  expect(state.getItems()[0]).toMatchObject({title:"My revised title",duration_minutes:40,revision:3});
});

test("refreshing a stale week discards its obsolete generation preview", async ({page}) => {
  const state=await planner(page,{configured:true,items:[{id:"task",title:"Existing task",subject:"",scheduled_date:TODAY,duration_minutes:25,status:"planned",generated:false,revision:1}]});
  await page.goto("/#/study-plan");
  await page.getByRole("button",{name:"Preview this week"}).click();
  await expect(page.locator(".plan-preview")).toBeVisible();
  state.changeItem("task",{revision:2});
  await page.getByRole("button",{name:"Add these sessions"}).click();
  await page.getByRole("button",{name:"Refresh plan",exact:true}).click();
  await expect(page.locator(".plan-preview")).toHaveCount(0);
  await page.getByRole("button",{name:"Preview this week"}).click();
  await expect(page.locator(".plan-preview")).toBeVisible();
  await page.getByRole("button",{name:"Add these sessions"}).click();
  await expect(page.locator(".plan-preview")).toHaveCount(0);
});

for (const locale of ["ar", "en"]) {
  test(`selected day stays reachable when resizing the planner in ${locale}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await planner(page, { configured: true, locale });
    await page.goto("/#/study-plan");
    await selectStage(page, locale === "ar" ? "جدولي" : "My week");
    const strip = page.locator(".plan-day-strip");
    await expect(strip).toBeVisible();
    for (const width of [320, 820, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(async () => {
        const [container, selected] = await Promise.all([
          strip.boundingBox(), strip.locator('[aria-pressed="true"]').boundingBox()
        ]);
        return Boolean(container && selected && selected.x >= container.x - 1 && selected.x + selected.width <= container.x + container.width + 1);
      }).toBe(true);
    }
  });
}


test("settings focus on configuration and return without changing study tasks", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await planner(page, { configured: true, items: [
    { id: "done", title: "Completed task", scheduled_date: TODAY, duration_minutes: 25, status: "completed", revision: 1 },
    { id: "pending", title: "Pending task", scheduled_date: TODAY, duration_minutes: 25, status: "planned", revision: 1 }
  ] });
  await page.goto("/#/study-plan");
  await expect(page.locator(".plan-task-list li").first()).toContainText("Pending task");
  await selectStage(page, "My week");
  await expect(page.locator(".plan-week")).toBeVisible();
  await selectStage(page, "Progress");
  await expect(page.locator(".plan-stats")).toBeVisible();
  await page.getByRole("button", { name: "Plan settings", exact: true }).click();
  await expect(page.locator(".plan-week")).toHaveCount(0);
  await expect(page.locator(".plan-stats")).toHaveCount(0);
  await page.getByRole("radio", { name: "Custom", exact: true }).check();
  await page.getByRole("button", { name: "Back to plan", exact: true }).click();
  await selectStage(page, "Today");
  await expect(page.locator(".plan-task-list li")).toHaveCount(2);
  await expect(page.locator(".plan-task-list li").last()).toContainText("Completed task");
  await selectStage(page, "My week");
  const strip = page.locator(".plan-day-strip");
  await expect.poll(async () => {
    const [container, selected] = await Promise.all([strip.boundingBox(), strip.locator('[aria-pressed="true"]').boundingBox()]);
    return selected.x >= container.x - 1 && selected.x + selected.width <= container.x + container.width + 1;
  }).toBe(true);
});

test("the selected day's add action keeps the chosen date", async ({ page }) => {
  await planner(page, { configured: true });
  await page.goto("/#/study-plan");
  await selectStage(page, "My week");
  await page.locator(".plan-day-strip button").first().click();
  await page.getByRole("button", { name: "Add a session for the selected day", exact: true }).click();
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue("2026-10-12");
});


test("Today stage resets a browsed week and always creates a session on today", async ({ page }) => {
  await planner(page, { configured: true, items: [
    { id: "today-item", title: "Anatomy for today", subject: "Anatomy", scheduled_date: TODAY,
      duration_minutes: 25, status: "planned", revision: 1 }
  ] });
  await page.goto("/#/study-plan");
  await selectStage(page, "My week");
  await page.getByRole("button", { name: "Next week", exact: true }).click();
  await expect(page.locator(".plan-day-strip button[aria-pressed=true]")).not.toHaveAttribute("aria-label", /Friday, October 16/);
  await selectStage(page, "Today");
  await expect(page.locator(".plan-today-list")).toContainText("Anatomy for today");
  await page.locator(".plan-hero").getByRole("button", { name: "Add session", exact: true }).click();
  await expect(page.getByLabel("Date", { exact: true })).toHaveValue(TODAY);
});

test("editing a session keeps navigation locked until its draft is closed", async ({ page }) => {
  await planner(page, { configured: true });
  await page.goto("/#/study-plan");
  await page.locator(".plan-hero").getByRole("button", { name: "Add session", exact: true }).click();
  await page.getByLabel("What will you study?", { exact: true }).fill("Unfinished notes");
  await expect(page.locator(".plan-journey-steps button").first()).toBeDisabled();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.locator(".plan-journey-steps button").first()).toBeEnabled();
  await expect(page.getByText("Unfinished notes")).toHaveCount(0);
});


test("subject sections link to the original activity and browser Back restores the section", async ({ page }) => {
  await planner(page, { configured: true, materials: MATERIALS, items: [
    { id: "read", title: "Read Oral Histology", subject: "Oral Histology", scheduled_date: TODAY, duration_minutes: 25, status: "planned", revision: 1, activity: "reading", start_url: "/materials/catalog/oral-histology?plan_item=read&edition=lockin" },
    { id: "questions", title: "Answer Anatomy", subject: "Dental Anatomy", scheduled_date: TODAY, duration_minutes: 15, status: "planned", revision: 1, activity: "questions", start_url: "/questions/categories/anatomy?plan_item=questions" }
  ] });
  await page.goto("/#/study-plan");
  await expect(page.locator(".plan-daily-summary")).toContainText("40 min remaining today");
  await selectStage(page, "My subjects");
  await page.getByRole("button", { name: /Oral Histology.*1 upcoming/ }).click();
  await expect(page.locator(".plan-subjects .plan-task-list")).toContainText("Read Oral Histology");
  await expect(page.locator(".plan-subjects .plan-task-list a")).toHaveAttribute("href", "#/materials/catalog/oral-histology?plan_item=read&edition=lockin");
  await selectStage(page, "Catch up");
  await expect(page.locator(".plan-catchup")).toContainText("no overdue");
  await page.goBack();
  await expect(page.locator(".plan-subjects")).toBeVisible();
  await page.reload();
  await expect(page.locator(".plan-subjects")).toBeVisible();
});

test("returning from study refreshes completion without generating or changing tasks", async ({ page }) => {
  const state = await planner(page, { configured: true, items: [
    { id: "read", title: "Read anatomy", subject: "Anatomy", scheduled_date: TODAY, duration_minutes: 25, status: "planned", revision: 1 }
  ] });
  await page.goto("/#/study-plan");
  await expect(page.locator(".plan-daily-summary")).toContainText("0 of 1 completed");
  state.changeItem("read", { status: "completed", revision: 2 });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".plan-daily-summary")).toContainText("1 of 1 completed");
  await expect(page.locator(".plan-daily-summary")).toContainText("0 min remaining");
  expect(state.getItems()).toHaveLength(1);
});


test("a production cohort-rollout denial still opens the legacy planner", async ({ page }) => {
  await planner(page, { configured: true, v3Denial: { error: { code: "permission_denied", message: "Study Plan 3.0 is not enabled for your cohort yet." } } });
  await page.goto("/#/study-plan");
  await expect(page.locator(".plan-daily-summary")).toBeVisible();
});

test("a subscription denial does not silently open the legacy planner", async ({ page }) => {
  await planner(page, { configured: true, v3Denial: { error: { code: "permission_denied", message: "An active Lock-in subscription is required for this study feature." } } });
  await page.goto("/#/study-plan");
  await expect(page.getByText("Study planning is not available for this account. Check your subscription or sign in again.")).toBeVisible();
  await expect(page.locator(".plan-daily-summary")).toHaveCount(0);
});
