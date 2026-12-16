import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { fulfillAccessContract, studentSession } from "./fixtures/productionApi.js";

test.use({ serviceWorkers: "block", hasTouch: true });

async function setup(page, language = "en", { completedBefore = [], wrong = () => false } = {}) {
  const calls = [];
  let run = null;
  let closed = null;
  const pdf = await readFile(new URL("./fixtures/pdf/sheet-41.pdf", import.meta.url));
  await page.clock.install();
  await page.addInitScript(() => localStorage.setItem("lock-in.pwa-launch.dismissed-at", String(Date.now())));
  await page.route("**/e2e-fixtures/pdf/**", (route) => route.fulfill({ contentType: "application/pdf", body: pdf }));
  await page.route("**/api/v1/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body, status = 200) => route.fulfill({ json: body, status });
    if (path === "/api/v1/auth/session") return json({ user: studentSession({ preferred_language: language }) });
    if (path === "/api/v1/auth/csrf") return json({ csrf_token: "test-token" });
    if (path === "/api/v1/operations/session") return json({ error: { code: "permission_denied", message: "Student" } }, 403);
    if (await fulfillAccessContract(route, path)) return;
    if (path === "/api/v1/focus/lock-in") return json({ active_session: null });
    if (path === "/api/v1/catalog/materials") return json({ results: [], count: 0 });
    if (path.startsWith("/api/v1/focus/managed-active-study/sheets/")) return json({ sheet_id: "e2e-vitamin-1", enabled: true, difficulties: ["easy", "medium", "hard"].map((difficulty) => ({ difficulty, status: "ready", number_of_parts: 8, page_ranges: [{ part: 1, start_page: 1, end_page: 41 }], progress: null, pomodoro_progress: run, completed: false, customization_available: true, pomodoro_available: true, eligible_study_pages: 41 })) });
    if (path.endsWith("/pomodoro-clock")) {
      calls.push({ action: "pomodoro-clock", body: route.request().postDataJSON() });
      return json({ run });
    }
    if (path === "/api/v1/focus/managed-active-study/start") {
      const body = route.request().postDataJSON();
      calls.push({ action: "start", body });
      const resumed = Boolean(run);
      run ||= { id: "pomodoro-run", sheet_id: "e2e-vitamin-1", difficulty: body.difficulty, study_mode: body.study_mode, status: "active", stage: "reading", current_part: 1, number_of_parts: 1, current_page_range: { part: 1, start_page: 1, end_page: 41 }, page_ranges: [{ part: 1, start_page: 1, end_page: 41 }], completed_parts: [...completedBefore], questions_per_checkpoint: 15 };
      return json({ resumed, run }, resumed ? 200 : 201);
    }
    if (path.endsWith("/complete-reading")) {
      closed = route.request().postDataJSON();
      calls.push({ action: "complete-reading", body: closed });
      const range = { ...run.current_page_range, end_page: closed.end_page, question_count: closed.question_count };
      run = { ...run, stage: "checkpoint", current_page_range: range, page_ranges: [...run.page_ranges.slice(0, run.current_part - 1), range, { part: run.current_part + 1, start_page: closed.end_page + 1, end_page: 41 }], number_of_parts: run.current_part + 1 };
      return json({ run });
    }
    if (path.endsWith("/questions")) return json({ run, kind: "checkpoint", attempt_id: `pomo-attempt-${run.current_part}`, total: closed.question_count, questions: Array.from({ length: closed.question_count }, (_, index) => ({ position: index + 1, question: `Timed question ${index + 1}`, options: { A: "First answer with a long medical explanation that must wrap onto multiple lines without overlapping the option letter or the neighboring choices. Electroencephalographically", B: "Second answer", C: "Third answer", D: "إجابة عربية طويلة تحتوي على مصطلح طبي باللغة الإنجليزية (Dental histology) ويجب أن تظهر كاملة دون تداخل مع الخيارات الأخرى." }, answered: null })) });
    if (path.endsWith("/submit")) {
      const body = route.request().postDataJSON();
      calls.push({ action: "submit", body });
      run = { ...run, stage: "reading", current_part: run.current_part + 1, completed_parts: [...run.completed_parts, run.current_part], current_page_range: run.page_ranges.at(-1), last_outcome: "passed" };
      const review = body.answers.map((item) => ({ position: item.position, page: Math.ceil(item.position / 2), correct: !wrong(item.position), correct_answer: "B", explanation: "Synthetic sheet evidence" }));
      const score = review.filter((item) => item.correct).length;
      return json({ run, result: { passed: true, score, total: closed.question_count, review, pomodoro_summary: { tests: run.completed_parts.map((part) => ({ part, score, total: closed.question_count })), average_percent: Math.round((100 * score) / closed.question_count), final_score: null, final_total: null } } });
    }
    return json({ count: 0, results: [], error: { code: "not_found", message: "Synthetic fixture" } }, 404);
  });
  await page.goto("/#/materials/catalog/biochemistry-1/sheets/vitamin-1/workspace");
  return calls;
}

async function expectLongAnswerLayout(quiz, name) {
  const answer = quiz.getByRole("radio", { name });
  const text = answer.locator("span").nth(1);
  await expect(text).toBeVisible();
  const checkLayout = () => answer.evaluate((button) => {
    const [letter, label] = button.querySelectorAll(":scope > span");
    const a = letter.getBoundingClientRect();
    const b = label.getBoundingClientRect();
    const row = button.getBoundingClientRect();
    const style = getComputedStyle(label);
    return Math.abs(a.width - 28) < 1 &&
      Math.abs(a.height - 28) < 1 &&
      b.width > 28 &&
      b.height > Number.parseFloat(style.lineHeight) &&
      label.scrollWidth <= label.clientWidth + 1 &&
      label.scrollHeight <= label.clientHeight + 1 &&
      b.left >= row.left - 1 && b.right <= row.right + 1 &&
      b.top >= row.top - 1 && b.bottom <= row.bottom + 1 &&
      (a.right <= b.left + 1 || b.right <= a.left + 1) &&
      style.backgroundColor === "rgba(0, 0, 0, 0)";
  });
  await expect.poll(checkLayout).toBe(true);
  await answer.click();
  await expect(answer).toHaveAttribute("aria-checked", "true");
  await expect.poll(checkLayout).toBe(true);
}

async function start(page) {
  const dialog = page.locator(".workspace-v2-mode-dialog");
  await dialog.getByRole("button", { name: /^Pomodoro style/ }).click();
  await dialog.locator(".workspace-v2-active-start").click();
  await expect(page.locator(".pomodoro-study-clock")).toBeVisible();
  await expect(page.locator(".workspace-v2-page-number")).toHaveAttribute("aria-label", /(?:PDF page|صفحة PDF)/, { timeout: 20000 });
}

test("Active Study long answers fit on phone, tablet and split-screen with mixed-direction text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.getByRole("button", { name: /^Normal Study/ }).click();
  const more = page.locator('[data-workspace-surface="more"]');
  await expect(more).toBeEnabled();
  await more.click();
  await page.locator('#workspace-more-popover [data-workspace-action="study"]').click();
  const study = page.locator("#workspace-study-popover");
  await expect(study).toBeVisible();
  // Let the retained popover's exit fallback finish. Study must stay open,
  // visible and interactive instead of inheriting More's closing state.
  await page.clock.runFor(750);
  await expect(study).toBeVisible();
  await expect(study).not.toHaveAttribute("data-exiting", "true");
  await expect(study).not.toHaveAttribute("inert", "");
  await study.locator('[data-study-action="mode"]').click();
  await expect(page.locator(".workspace-v2-mode-dialog")).toBeVisible();
  await start(page);
  await page.clock.fastForward(25 * 60 * 1000);
  const timerDialog = page.getByRole("dialog", { name: "25 minutes finished", exact: true });
  await expect(timerDialog).toBeVisible();
  await timerDialog.getByRole("button", { name: "Start page test", exact: true }).click();
  const quiz = page.locator(".workspace-v2-quiz-dialog");
  await expect(quiz).toBeVisible();
  for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 600, height: 820 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
    await page.setViewportSize(viewport);
    await expectLongAnswerLayout(quiz, /First answer/);
    await expectLongAnswerLayout(quiz, /إجابة عربية طويلة/);
  }
});
