import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";
import { POLICY_VERSION } from "../src/lib/policyContent.js";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

const subject = "00000000-0000-4000-8000-000000000801";
const sheet = "00000000-0000-4000-8000-000000000802";
const exam = "00000000-0000-4000-8000-000000000803";
const sessionId = "00000000-0000-4000-8000-000000000804";
const nextSessionId = "00000000-0000-4000-8000-000000000805";
const endpoint = `/api/v1/written-exams/sessions/${sessionId}`;
const questions = [
  { prompt: "أكمل أسماء العظام: ___ و___ و___ و___ و___", kind: "complete", response_slots: 5, ordered: false },
  { prompt: "اذكر عظمتَي الساعد", kind: "mention", response_slots: 2, ordered: false },
  { prompt: "اشرح كيف يتغير حجم التجويف الصدري", kind: "discuss", response_slots: 1, ordered: false },
];
const empty = { count: 0, results: [] };

test.use({ serviceWorkers: "block" });

async function studentApi(page) {
  const summary = { id: sessionId, subject, sheet, exam, status: "in_progress", total: 20,
    title: "الامتحان الكتابي في التشريح", score: null, question_count: 3, answered: 0, graded: 0,
    revision: 1, created_at: "2026-12-05T12:00:00Z" };
  const examInfo = { id: exam, title: summary.title, question_count: 3, total: 20, available: true };
  const student = studentSession({ preferred_language: "ar", policy_version: POLICY_VERSION, policy_accepted_at: "2026-12-01T10:00:00Z" });
  const initial = { ...summary, questions, responses: {}, position: 0, ai_available: true, practice_available: true };
  let draft = initial;
  const status = { value: "in_progress", offline: false, payload: null };
  const details = questions.map((row, index) => ({ ...row, score: index ? 10 : 2,
    reference_answer: `الإجابة المرجعية ${index + 1}`, responses: [], corrections: [], assessment: [], criteria: [] }));
  const result = { percentage: 73.33, counts: { correct: 2, partial: 1, incorrect: 0 },
    by_type: { complete: { count: 1, average: 2 }, mention: { count: 1, average: 10 }, discuss: { count: 1, average: 10 } }, questions: details };
  await page.addInitScript(() => {
    localStorage.setItem("lock-in.locale", "ar");
    localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now()));
  });
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body, code = 200) => route.fulfill({ status: code, json: body });
    if (pathname.endsWith("/auth/session")) return json({ user: student });
    if (pathname.endsWith("/auth/csrf")) return json({ csrf_token: "synthetic-csrf" });
    if (pathname.endsWith("/operations/session")) return json({ error: { code: "permission_denied" } }, 403);
    if (await fulfillAccessContract(route, pathname)) return;
    if (pathname === "/api/v1/written-exams") return json({ enabled: true, results: [{ id: subject, title: "التشريح", sheets: 2, exam_sheets: 1, questions: 3 }] });
    if (pathname.endsWith(`/subjects/${subject}`)) return json({ title: "التشريح", results: [
      { id: sheet, title: "شيت العظام", exams: [examInfo] }, { id: "empty-sheet", title: "شيت الأعصاب", exams: [] },
    ] });
    if (pathname.endsWith(`/${exam}/start`)) {
      const body = request.postDataJSON();
      if (body.previous) {
        status.restart = body;
        return json({ ...initial, id: nextSessionId });
      }
      return json(draft);
    }
    if (pathname.endsWith(`/sessions/${nextSessionId}`)) return json({ ...initial, id: nextSessionId });
    if (pathname.endsWith(`/${exam}/history`)) return json({ results: [summary], before: null });
    if (pathname === endpoint && request.method() === "PATCH") {
      if (status.offline) return route.abort("internetdisconnected");
      const patch = request.postDataJSON();
      draft = { ...draft, position: patch.position, revision: draft.revision + 1, responses: { ...draft.responses, ...patch.responses } };
      return json(draft);
    }
    if (pathname === `${endpoint}/submit`) {
      const submission = request.postDataJSON();
      status.payload = { ...submission, responses: { ...draft.responses, ...submission.responses } };
      status.value = "submitted";
      return json({ ...summary, status: status.value, practice_available: true }, 202);
    }
    if (pathname === endpoint) {
      if (status.value === "in_progress") return json(draft);
      if (status.value === "completed") return json({ ...summary, status: status.value, score: 14.67, graded: 3, result, practice_available: true });
      return json({ ...summary, status: status.value, graded: status.value === "grading" ? 2 : 0 });
    }
    return json(empty);
  });
  return status;
}

for (const discard of [true, false]) {
  test(`start a blank written exam after ${discard ? "discarding a draft" : "submitting"}`, async ({ page }) => {
    const status = await studentApi(page);
    await page.goto(`/#/questions/categories/written?subject=${subject}&session=${sessionId}`);
    await page.getByRole("textbox", { name: "الفراغ 1", exact: true }).fill("frontal");
    if (discard) {
      await page.getByRole("button", { name: "البدء من جديد", exact: true }).click();
      await page.getByRole("button", { name: "البدء دون حفظ", exact: true }).click();
    } else {
      await page.getByRole("button", { name: "إنهاء الامتحان", exact: true }).click();
      await page.getByRole("button", { name: "تسليم الامتحان", exact: true }).click();
      await page.getByRole("button", { name: "بدء محاولة جديدة", exact: true }).click();
    }
    await expect(page).toHaveURL(new RegExp(`session=${nextSessionId}$`));
    await expect(page.getByRole("textbox", { name: "الفراغ 1", exact: true })).toHaveValue("");
    expect(status.restart).toMatchObject({ previous: sessionId, discard_draft: discard });
  });
}

for (const [device, viewport] of Object.entries({ phone: { width: 390, height: 844 }, ipad: { width: 820, height: 1180 } })) {
  test.describe(device, () => {
    test.use({ viewport, hasTouch: true, reducedMotion: "reduce" });
    test("Arabic student exam, draft recovery, backend stages and result", async ({ page }, testInfo) => {
      const status = await studentApi(page);
      await page.goto("/#/questions/categories/written");
      await page.getByRole("link", { name: /التشريح/ }).click();
      await expect(page.getByRole("link", { name: /شيت الأعصاب/ })).toHaveCount(0);
      await page.getByRole("link", { name: /شيت العظام/ }).click();
      await page.getByRole("button", { name: /بدء الامتحان/ }).click();
      await expect(page.getByRole("textbox", { name: /الفراغ/ })).toHaveCount(5);
      await expect(page.getByText(/الإجابة المرجعية/)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.dir)).toBe("rtl");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.getByRole("textbox", { name: "الفراغ 1", exact: true }).fill("frontal");
      await expect(page.getByText("محفوظ في حسابك")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${device}-exam.png`), fullPage: true });
      await page.getByRole("button", { name: "التالي", exact: true }).click();
      await expect(page.getByRole("textbox", { name: "النقطة 2" })).toBeVisible();
      await expect(page.getByText("محفوظ في حسابك")).toBeVisible();
      status.offline = true;
      await page.getByRole("textbox", { name: "النقطة 1" }).fill("radius");
      await expect(page.getByText("محفوظ في علامة التبويب")).toBeVisible();
      await page.reload();
      await expect(page.getByRole("textbox", { name: "النقطة 1" })).toHaveValue("radius");
      status.offline = false;
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
      await expect(page.getByText("محفوظ في حسابك")).toBeVisible();
      await page.getByRole("button", { name: "التالي", exact: true }).click();
      await page.getByRole("textbox", { name: "إجابتك" }).fill("يزيد الحجم عند الانقباض");
      await page.getByRole("button", { name: "إنهاء الامتحان" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.getByRole("dialog").getByRole("checkbox").check();
      await page.getByRole("button", { name: "تسليم الامتحان", exact: true }).click();
      await expect(page.getByRole("heading", { name: "يتم تحليل إجاباتك" })).toBeVisible();
      expect(status.payload.allow_ai).toBe(true);
      expect(status.payload.responses[2][0]).toBe("يزيد الحجم عند الانقباض");
      await expect(page.getByRole("heading", { name: "نتيجة الامتحان" })).toHaveCount(0);
      status.value = "grading";
      await expect(page.getByRole("progressbar", { name: "الأسئلة المصححة" })).toHaveAttribute("value", "2");
      await page.locator(".written-exam-analysis").screenshot({ path: testInfo.outputPath(`${device}-grading.png`) });
      status.value = "completed";
      await expect(page.getByRole("heading", { name: "نتيجة الامتحان" })).toBeVisible();
      await expect(page.getByText("14.67", { exact: false })).toBeVisible();
      await page.locator(".written-exam-detail summary").first().click();
      await expect(page.getByText("الإجابة المرجعية 1")).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath(`${device}-result.png`), fullPage: true });
    });
  });
}

test("Admin 3.0 university to sheet to exam and rubric preview", async ({ page }, testInfo) => {
  await mockAdmin(page, { locale: "ar" });
  const rubric = [{ concept: "الزند", points: 10, phrases: ["ulna", "الزند"] }];
  const sample = { id: exam, title: "امتحان التشريح", question_count: 1, total: 20, published: false, revision: 1, source_reviewed: false,
    questions: [{ kind: "mention", prompt: "اذكر العظمة الإنسية في الساعد", response_slots: 1, ordered: false, reference_answer: "الزند", source_quote: "الزند هي العظمة الإنسية في الساعد", rubric }] };
  await page.route("**/operations/admin/written/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith("exam-subjects")) return route.fulfill({ json: { results: [{ id: subject, title: "التشريح", university: "جامعة الاختبار", year: "السنة الثانية" }] } });
    if (pathname.endsWith("exam-sheets")) return route.fulfill({ json: { title: "التشريح", results: [{ id: sheet, title: "الشيت الأول", exams: [sample] }] } });
    if (pathname.endsWith(`/exams/${exam}`)) return route.fulfill({ json: sample });
    if (pathname.endsWith("/preview")) return route.fulfill({ json: { results: [{ verdicts: ["supported"], corrections: [], score: 10 }] } });
    return route.fulfill({ json: { results: [], page: 1, pages: 1 } });
  });
  await page.goto("/#/operations/admin/written");
  await page.getByRole("combobox", { name: "الجامعة", exact: true }).selectOption("جامعة الاختبار");
  await page.getByRole("combobox", { name: "السنة", exact: true }).selectOption("السنة الثانية");
  await page.getByRole("button", { name: /التشريح/ }).click();
  await page.getByRole("combobox", { name: "الشيت", exact: true }).selectOption(sheet);
  await page.getByRole("button", { name: "فتح الامتحان" }).click();
  await expect(page.getByRole("textbox", { name: "المفهوم 1" })).toHaveValue("الزند");
  await page.getByText("معاينة تجربة الطالب وتجربة التصحيح المحلي", { exact: true }).click();
  await page.getByRole("textbox", { name: "النقطة 1" }).fill("ulna");
  await page.getByRole("button", { name: "جرّب التصحيح" }).click();
  await expect(page.getByText("الزند · صحيح")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("admin-exam.png"), fullPage: true });
});


test("practice-only sheet opens its own written questions and filters by type", async ({ page }) => {
  await studentApi(page);
  const practiceSheet = "00000000-0000-4000-8000-000000000806";
  await page.route(`**/api/v1/written-exams/subjects/${subject}`, (route) => route.fulfill({ json: {
    title: "التشريح", has_legacy: true, results: [
      { id: sheet, title: "شيت العظام", exams: [], practice_count: 1 },
      { id: practiceSheet, title: "شيت الأسنان", exams: [], practice_count: 2 },
    ],
  } }));
  await page.route(`**/api/v1/written-questions/subjects/${subject}?sheet=*`, (route) => {
    expect(new URL(route.request().url()).searchParams.get("sheet")).toBe(practiceSheet);
    return route.fulfill({ json: {
      title: "التشريح", ai_available: false, sheets: [{ id: practiceSheet, title: "شيت الأسنان", count: 2 }],
      results: [
        { id: "practice-1", prompt: "اذكر وظيفة المينا", kind: "explain", response_slots: 1, result: null },
        { id: "practice-2", prompt: "أكمل: ___", kind: "complete", response_slots: 1, result: null },
      ],
    } });
  });
  await page.goto(`/#/questions/categories/written?subject=${subject}`);
  await page.getByRole("link", { name: /شيت الأسنان/ }).click();
  await page.getByRole("link", { name: /تدرب على الأسئلة الكتابية/ }).click();
  await expect(page.getByText("اذكر وظيفة المينا", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "أكمل", exact: true }).click();
  await expect(page.getByText("اذكر وظيفة المينا", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "الفراغ 1", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "العودة إلى الشيتات", exact: true }).click();
  await expect(page.getByRole("link", { name: /شيت العظام/ })).toBeVisible();
});


test("written practice centers navigation and starts a fresh round", async ({ page }) => {
  await studentApi(page);
  let round = "";
  await page.route(`**/api/v1/written-questions/subjects/${subject}?*`, (route) => {
    round = new URL(route.request().url()).searchParams.get("practice_round") || "";
    return route.fulfill({ json: {
      title: "التشريح", ai_available: false, sheets: [{ id: sheet, title: "شيت العظام", count: 2 }],
      results: [
        { id: "practice-a", prompt: "اذكر وظيفة المينا", kind: "explain", response_slots: 1,
          result: round ? null : { final: true, answer: "حماية السن", score: 10, criteria: [], corrections: [], reference_answer: "حماية السن" } },
        { id: "practice-b", prompt: "اشرح وظيفة العاج", kind: "explain", response_slots: 1, result: null },
      ],
    } });
  });
  await page.goto(`/#/questions/categories/written?subject=${subject}&sheet=${sheet}&legacy=1`);
  await expect(page.getByText("اذكر وظيفة المينا", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "التالي", exact: true }).click();
  await expect(page.getByRole("heading", { name: "اشرح وظيفة العاج" })).toBeInViewport();
  await page.getByRole("button", { name: "بدء محاولة جديدة", exact: true }).click();
  await page.getByRole("button", { name: "تأكيد المحاولة الجديدة", exact: true }).click();
  await expect(page).toHaveURL(/practice_round=[0-9a-f-]+/);
  await expect(page.getByRole("heading", { name: "اذكر وظيفة المينا" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "إجابتك" })).toHaveValue("");
  expect(round).toMatch(/^[0-9a-f-]{36}$/);
});


test("pending review consent recovery requeues exam without repeating and completes in Arabic RTL", async ({ page }) => {
  await studentApi(page);
  let state = {
    id: sessionId, subject, sheet, exam, status: "pending_review", status_reason: "consent_required",
    ai_available: true, ai_consent_available: true, retry_available: false, retry_after_seconds: null,
    total: 20, title: "الامتحان الكتابي في التشريح", score: null, question_count: 3, answered: 3,
    graded: 2, revision: 3, created_at: "2026-12-05T12:00:00Z", practice_available: true,
  };
  let authorizePayload = null;
  const details = questions.map((row, index) => ({ ...row, score: 10,
    reference_answer: `الإجابة المرجعية ${index + 1}`, responses: ["إجابة محفوظة"], corrections: [], assessment: [], criteria: [] }));
  const result = { percentage: 100, counts: { correct: 3, partial: 0, incorrect: 0 },
    by_type: { complete: { count: 1, average: 10 }, mention: { count: 1, average: 10 }, discuss: { count: 1, average: 10 } }, questions: details };

  await page.route(`**${endpoint}/authorize-ai`, async (route) => {
    authorizePayload = route.request().postDataJSON();
    state = { ...state, status: "queued", status_reason: null, ai_consent_available: false, revision: 4 };
    await route.fulfill({ json: state });
  });
  await page.route(`**${endpoint}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    if (state.status === "queued") {
      state = { ...state, status: "completed", score: 20, graded: 3, result };
    }
    return route.fulfill({ json: state });
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/questions/categories/written?subject=${subject}&session=${sessionId}`);
  await expect(page.getByRole("heading", { name: "مطلوب موافقة التصحيح بالذكاء الاصطناعي" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const consentBtn = page.getByRole("button", { name: /تصحيح الآن بالذكاء الاصطناعي/ });
  await expect(consentBtn).toBeVisible();
  await consentBtn.click();
  await expect(page.getByRole("heading", { name: "نتيجة الامتحان" })).toBeVisible();
  expect(authorizePayload).toEqual({ allow_ai: true, revision: 3 });
  await expect(page.locator(".written-exam-total")).toContainText("20");
});


test("English LTR displays auto-retry scheduled, retry available, and manual review without internal provider codes", async ({ page }) => {
  await studentApi(page);
  await page.addInitScript(() => { localStorage.setItem("lock-in.locale", "en"); });
  await page.route("**/api/v1/auth/session", async (route) => {
    const enStudent = studentSession({ preferred_language: "en", policy_version: POLICY_VERSION, policy_accepted_at: "2026-12-01T10:00:00Z" });
    await route.fulfill({ json: { user: enStudent } });
  });
  let current = {
    id: sessionId, subject, sheet, exam, status: "grading", status_reason: "auto_retry_scheduled",
    ai_available: true, ai_consent_available: false, retry_available: false, retry_after_seconds: 15,
    total: 20, title: "Anatomy Written Exam", score: null, question_count: 3, answered: 3,
    graded: 1, revision: 2, created_at: "2026-12-05T12:00:00Z", practice_available: true,
  };
  let retried = false;

  await page.route(`**${endpoint}/retry`, async (route) => {
    retried = true;
    current = { ...current, status: "queued", status_reason: null, retry_available: false };
    await route.fulfill({ json: current });
  });
  await page.route(`**${endpoint}`, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({ json: current });
  });

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto(`/#/questions/categories/written?subject=${subject}&session=${sessionId}`);
  await expect(page.getByRole("heading", { name: "Automatic retry scheduled" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.dir)).toBe("ltr");
  await expect(page.getByText(/invalid_json|provider_/)).toHaveCount(0);

  current = { ...current, status: "failed", status_reason: "retry_available", retry_available: true, retry_after_seconds: null };
  await page.reload();
  await expect(page.getByRole("heading", { name: "Retry available" })).toBeVisible();
  await page.getByRole("button", { name: "Retry grading" }).click();
  await expect(page.getByRole("heading", { name: "Analyzing your answers" })).toBeVisible();
  expect(retried).toBe(true);

  current = { ...current, status: "pending_review", status_reason: "manual_review", retry_available: false, ai_consent_available: false };
  await page.reload();
  await expect(page.getByRole("heading", { name: "Manual review required" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Grade with AI now/ })).toHaveCount(0);
});
