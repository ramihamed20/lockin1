import { expect, test } from "@playwright/test";
import { studentSession } from "./fixtures/productionApi.js";

// These API fixtures require page.route to intercept requests after navigation.
test.use({ serviceWorkers: "block" });

/**
 * A student answering the questions an administrator published.
 *
 * Questions used to be a dead end: the page listed subject names from a table
 * compiled into the client and every subject ended at "No questions yet",
 * because nothing ever asked the server for a sheet or a question. It now reads
 * the same catalog Materials does, so a sheet appears here under the title the
 * administrator gave it, with the questions saved against it.
 */

const SHEET_ID = "7c4a0f92-2a2f-4a2a-8f4f-4bb1f0b5a001";

const DIRECTORY = {
  count: 1,
  results: [
    {
      slug: "dentistry-tripoli-year-1-oral-histology",
      title: "Oral Histology",
      questionCount: 2,
      sheets: [
        {
          id: SHEET_ID,
          slug: SHEET_ID,
          number: 1,
          title: "Sheet 1 - Epithelium",
          questionCount: 2
        }
      ]
    }
  ]
};

const SHEET_QUESTIONS = {
  sheet: {
    id: SHEET_ID,
    title: "Sheet 1 - Epithelium",
    material_slug: "dentistry-tripoli-year-1-oral-histology",
    subject_title: "Oral Histology"
  },
  count: 2,
  results: [
    {
      id: "question-one",
      question_type: "single_choice",
      prompt: "Which layer contains melanocytes?",
      topic: "Epidermis",
      difficulty: "easy",
      xp_value: 5,
      source_page: 7,
      answer: null,
      choices: [
        { id: "one-a", text: "Basal", position: 0 },
        { id: "one-b", text: "Spinous", position: 1 },
        { id: "one-c", text: "Granular", position: 2 }
      ]
    },
    {
      id: "question-two",
      question_type: "true_false",
      prompt: "Keratinocytes are the main epidermal cell.",
      topic: "Epidermis",
      difficulty: "medium",
      xp_value: 10,
      source_page: null,
      answer: null,
      choices: [
        { id: "two-a", text: "True", position: 0 },
        { id: "two-b", text: "False", position: 1 }
      ]
    }
  ]
};

/** The server's grading, keyed by question: correct choice, explanation, XP. */
const GRADING = {
  "question-one": { correct: "one-a", explanation: "Melanocytes reside in the basal layer.", xp: 5 },
  "question-two": { correct: "two-a", explanation: "They form most of the epidermis.", xp: 10 }
};

async function mockStudent(page, { directory = DIRECTORY, submissions = [], retries = [], retryGate = null, locale = "en", policyAccepted = false } = {}) {
  const recorded = {};
  const rewardedRetries = new Set();
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    const json = (body, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname === "/api/v1/auth/session") return json({ user: studentSession({
      preferred_language: locale,
      ...(policyAccepted ? { policy_version: "2026.10", policy_accepted_at: "2026-12-01T00:00:00Z" } : {})
    }) });
    if (pathname === "/api/v1/auth/csrf") return json({ csrf_token: "e2e-csrf-token" });
    if (pathname === "/api/v1/operations/session") {
      return json({ error: { code: "permission_denied", message: "Student" } }, 403);
    }
    if (pathname === "/api/v1/subscriptions/current") {
      return json({
        subscription: {
          id: "questions-subscription",
          status: "active",
          access_allowed: true,
          current_period_ends_at: "2999-01-01T00:00:00Z"
        }
      });
    }
    if (pathname === "/api/v1/entitlements/me") return json({ results: [] });
    if (pathname === "/api/v1/catalog/questions") return json(directory);
    if (pathname === `/api/v1/catalog/sheets/${SHEET_ID}/questions`) return json(SHEET_QUESTIONS);
    const answering = pathname.match(/^\/api\/v1\/catalog\/sheets\/[^/]+\/questions\/([^/]+)\/answer$/);
    if (answering && request.method() === "POST") {
      const questionId = answering[1];
      const { choice_ids: choiceIds } = request.postDataJSON();
      submissions.push({ questionId, choiceIds });
      const grading = GRADING[questionId];
      const created = !recorded[questionId];
      recorded[questionId] ||= {
        selected_choice_ids: choiceIds,
        correct_choice_ids: [grading.correct],
        is_correct: choiceIds.length === 1 && choiceIds[0] === grading.correct,
        explanation: grading.explanation,
        // XP is earned only by a correct answer.
        xp_awarded: choiceIds.length === 1 && choiceIds[0] === grading.correct ? grading.xp : 0,
        answered_at: "2026-09-18T10:00:00Z"
      };
      return json({ question_id: questionId, created, answer: recorded[questionId], xp_total: 0 }, created ? 201 : 200);
    }
    const retrying = pathname.match(/^\/api\/v1\/catalog\/sheets\/[^/]+\/questions\/([^/]+)\/retry$/);
    if (retrying && request.method() === "POST") {
      const questionId = retrying[1];
      const { choice_ids: choiceIds, retry_key: retryKey } = request.postDataJSON();
      retries.push({ questionId, choiceIds, retryKey });
      if (retryGate) await retryGate;
      const grading = GRADING[questionId];
      const isCorrect = choiceIds.length === 1 && choiceIds[0] === grading.correct;
      const award = isCorrect && !rewardedRetries.has(questionId) ? Math.floor(grading.xp / 2) : 0;
      if (award) rewardedRetries.add(questionId);
      return json({
        question_id: questionId,
        is_correct: isCorrect,
        correct_choice_ids: [grading.correct],
        mistake_count: 2,
        xp_awarded: award
      });
    }
    if (request.method() === "GET") return json({ count: 0, results: [] });
    return json({ error: { code: "not_found", message: "Unused" } }, 404);
  });
}

test("filtering subjects animates the cards without moving search focus", async ({ page }) => {
  const titles = ["Oral Histology", "Anatomy", "Dental Materials", "Physiology", "Pathology", "Biochemistry"];
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      if (this.matches(".catalog-tile")) document.documentElement.dataset.animatedQuestionCards = "true";
      return animate.apply(this, args);
    };
  });
  await mockStudent(page, {
    directory: {
      count: titles.length,
      results: titles.map((title, index) => ({ ...DIRECTORY.results[0], slug: `test-subject-${index}`, title }))
    }
  });
  await page.goto("/#/questions/categories/ai-sheet");
  const search = page.getByRole("searchbox");
  await expect(page.locator(".catalog-tile")).toHaveCount(titles.length);
  await expect.poll(() => page.locator("#root").evaluate(node => node.inert), { timeout: 8000 }).toBe(false);
  await search.fill("Oral");
  await expect(search).toBeFocused();
  await expect(page.getByRole("link", { name: /Oral Histology/ })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-animated-question-cards", "true");
  await expect(page.locator(".catalog-tile")).toHaveCount(1);
});

test("a published sheet is reachable from Questions and its questions can be answered", async ({
  page
}, testInfo) => {
  const submissions = [];
  await mockStudent(page, { submissions });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/#/questions");

  await page.getByRole("link", { name: /Normal Questions/ }).click();

  // The subject carries its live question count, so a student can see there is
  // something to answer before opening it.
  const subject = page.getByRole("link", { name: /Oral Histology/ });
  await expect(subject).toBeVisible();
  await expect(page.getByText("2 questions").first()).toBeVisible();
  await subject.click();

  // The sheet appears under the administrator's own title.
  const sheet = page.getByRole("link", { name: /Sheet 1 - Epithelium/ });
  await expect(sheet).toBeVisible();
  await sheet.click();

  // The sheet names the size of the practice set before asking the student to
  // begin; entering a directory row no longer submits them straight into Q1.
  await expect(page.getByRole("heading", { name: "Ready to practice?" })).toBeVisible();
  await expect(page.getByText("2 published questions")).toBeVisible();
  await page.getByRole("button", { name: "Start Questions" }).click();

  // One question at a time, with a compact counter and no redundant remaining counter.
  await expect(page.getByRole("heading", { name: "Which layer contains melanocytes?" })).toBeVisible();
  await expect(page.locator(".assessment-header__counter")).toHaveText("1 / 2");
  await expect(page.getByText(/remaining/i)).toHaveCount(0);
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");

  const card = page.locator(".question-card");
  await expect(card).toHaveCSS("border-radius", "20px");
  await expect(card.locator(".choices button").first()).toHaveCSS("border-radius", "14px");
  await expect(page.locator(".assessment-header__counter")).toHaveCSS("border-radius", "999px");
  // The answer is not given away before the student commits to one, and there
  // is no separate confirm step: the tap is the answer.
  await expect(card.getByText("Melanocytes reside in the basal layer.")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Check answer" })).toHaveCount(0);
  await card.getByRole("button", { name: /Spinous/ }).click();

  await expect(card.getByText("Not quite")).toBeVisible();
  // As on every question surface, the explanation sits behind its control.
  await expect(card.getByText("Melanocytes reside in the basal layer.")).toHaveCount(0);
  await card.getByRole("button", { name: "Explanation" }).click();
  await expect(card.getByText("Melanocytes reside in the basal layer.")).toBeVisible();
  // A wrong answer earns nothing, so no reward is shown.
  await expect(card.getByText(/\+\d+ XP/)).toHaveCount(0);
  await expect(card.getByRole("button", { name: /Basal/ })).toHaveClass(/correct/);
  await expect(card.getByRole("button", { name: /Spinous/ })).toHaveClass(/wrong/);
  // Locked: a second tap cannot submit again.
  await expect(card.getByRole("button", { name: /Basal/ })).toBeDisabled();
  expect(submissions).toEqual([{ questionId: "question-one", choiceIds: ["one-b"] }]);

  // The result stays until the student moves on.
  await expect(page.locator(".assessment-header__counter")).toHaveText("1 / 2");
  await page.getByRole("button", { name: /Next question/ }).click();
  await expect(page.locator(".assessment-header__counter")).toHaveText("2 / 2");
  await expect(page.getByText(/remaining/i)).toHaveCount(0);
  await card.getByRole("button", { name: /True/ }).click();
  await expect(card.getByText("Correct")).toBeVisible();
  await expect(card.getByText("+10 XP")).toBeVisible();
  expect(submissions).toHaveLength(2);

  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("1 of 2 correct")).toBeVisible();
  await expect(page.locator(".question-player-summary").getByText("+10 XP")).toBeVisible();
  await expect(page.locator(".assessment-completion")).toHaveCSS("border-radius", "20px");
  await expect(page.locator(".assessment-ring")).toHaveCSS("width", "116px");

  await page.screenshot({ path: testInfo.outputPath("questions-sheet-practice.png") });
});

async function openRestartFromMenu(page, { confirm = false } = {}) {
  await page.getByRole("button", { name: "Session actions" }).click();
  await page.getByRole("menuitem", { name: "Restart" }).click();
  if (confirm) {
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await page.getByRole("button", { name: "Restart session" }).click();
  }
}

test("a sheet can be restarted as a practice round that keeps the recorded answers and XP and counts wrong tries as mistakes", async ({
  page
}) => {
  const submissions = [];
  const retries = [];
  await mockStudent(page, { submissions, retries });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto(`/#/questions/categories/ai-sheet/subjects/dentistry-tripoli-year-1-oral-histology/sheets/${SHEET_ID}`);
  await page.getByRole("button", { name: "Start Questions" }).click();

  const card = page.locator(".question-card");
  // Restart is available inside Session actions with an empty round and does not submit an answer.
  await openRestartFromMenu(page, { confirm: false });
  await expect(page.locator(".assessment-header__counter")).toHaveText("1 / 2");
  expect(submissions).toHaveLength(0);
  await card.getByRole("button", { name: /Spinous/ }).click();
  await page.getByRole("button", { name: /Next question/ }).click();
  await card.getByRole("button", { name: /True/ }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("1 of 2 correct")).toBeVisible();
  expect(submissions).toHaveLength(2);

  await page.locator(".question-player-summary").getByRole("button", { name: "Restart" }).click();

  // Back at question 1, clean, with the round named.
  await expect(page.locator(".assessment-header__counter")).toHaveText("1 / 2");
  // Reward eligibility is checked by the actual retry response below, not a
  // removed explanatory banner.
  await expect(card.getByRole("button", { name: /Basal/ })).toBeEnabled();
  await expect(card.getByText("Not quite")).toHaveCount(0);
  await expect(card.getByText(/XP if correct/)).toHaveCount(0);

  // The retry earns reduced XP and preserves the first recorded answer.
  expect(retries).toHaveLength(0);
  await card.getByRole("button", { name: /Basal/ }).click();
  await expect(card.getByText("Correct")).toBeVisible();
  await expect(card.getByText("+2 XP", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Next question/ }).click();
  await card.getByRole("button", { name: /True/ }).click();
  await page.getByRole("button", { name: "Finish" }).click();
  await expect(page.getByText("2 of 2 correct")).toBeVisible();
  await expect(page.locator(".question-player-summary").getByText("+7 XP", { exact: true })).toBeVisible();
  expect(submissions).toHaveLength(2);
  expect(retries.map((retry) => [retry.questionId, retry.choiceIds[0]])).toEqual([
    ["question-one", "one-a"],
    ["question-two", "two-a"]
  ]);

  // The in-question Session actions menu restarts too, asking confirmation when progress exists.
  await page.locator(".question-player-summary").getByRole("button", { name: "Restart" }).click();
  await card.getByRole("button", { name: /Spinous/ }).click();
  await expect(card.getByText("Not quite")).toBeVisible();
  expect(retries).toHaveLength(3);
  expect(retries[2]).toMatchObject({ questionId: "question-one", choiceIds: ["one-b"] });
  expect(new Set(retries.map((retry) => retry.retryKey)).size).toBe(3);
  await openRestartFromMenu(page, { confirm: true });
  await expect(page.locator(".assessment-header__counter")).toHaveText("1 / 2");
  await expect(card.getByRole("button", { name: /Basal/ })).toBeEnabled();
  expect(submissions).toHaveLength(2);
});

test("a cohort with no published questions is told so, not shown an empty subject list", async ({
  page
}) => {
  await mockStudent(page, { directory: { count: 0, results: [] } });
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto("/#/questions/categories/ai-sheet");

  await expect(page.getByText("No questions yet")).toBeVisible();
});


test("practice feedback and navigation do not wait for a stalled retry request", async ({ page }) => {
  let release;
  const retryGate = new Promise((resolve) => { release = resolve; });
  const retries = [];
  await mockStudent(page, { retryGate, retries });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/questions/categories/ai-sheet/subjects/dentistry-tripoli-year-1-oral-histology/sheets/${SHEET_ID}`);
  await page.getByRole("button", { name: "Start Questions" }).click();
  const card = page.locator(".question-card");
  await card.getByRole("button", { name: /Basal/ }).click();
  await expect(card.getByText("Correct", { exact: true })).toBeVisible();
  await openRestartFromMenu(page, { confirm: true });
  await card.getByRole("button", { name: /Spinous/ }).click();
  // The server route is deliberately held open, so this proves local feedback.
  await expect(card.getByText("Not quite", { exact: true })).toBeVisible();
  await expect(card.getByText(/\+\d+ XP/)).toHaveCount(0);
  await page.getByRole("button", { name: /Next question/ }).click();
  await expect(page.locator(".assessment-header__counter")).toHaveText("2 / 2");
  await expect.poll(() => retries.length).toBe(1);
  release();
});

// PR #235 is a visual contract as well as functional markup. Test the
// computed cascade after the full application shell and lazy route CSS load.
for (const { viewport, locale } of [
  { viewport: { width: 390, height: 844 }, locale: "en" },
  { viewport: { width: 390, height: 844 }, locale: "ar" },
  { viewport: { width: 1180, height: 820 }, locale: "en" }
]) {
  test(`Questions redesign uses its intended card layout at ${viewport.width}px ${locale}`, async ({ page }, testInfo) => {
    await page.addInitScript(language => localStorage.setItem("lock-in.locale", language), locale);
    await mockStudent(page, { locale, policyAccepted: true });
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/#/questions");
    const grid = page.locator(".questions-category-grid").first();
    const card = grid.locator('.qcat-card[data-category="ai-sheet"]');
    await expect(card.getByRole("link", { name: locale === "ar" ? /الأسئلة العادية/ : /Normal Questions/ })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "ar" ? "rtl" : "ltr");
    await expect(grid.locator('.qcat-card[data-category="written"]')).toBeVisible();
    const read = () => card.evaluate(node => {
      const grid = node.parentElement;
      const link = node.querySelector(".qcat-card__surface");
      const art = node.querySelector("[data-question-category-art]");
      const cardStyle = getComputedStyle(node);
      const surfaceStyle = getComputedStyle(link);
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        gap: getComputedStyle(grid).gap,
        radius: cardStyle.borderRadius,
        minHeight: surfaceStyle.minHeight,
        has3dArt: Boolean(art && art.getBoundingClientRect().width >= 60),
        surfaceHeight: Math.round(link.getBoundingClientRect().height)
      };
    });
    const mobile = viewport.width < 640;
    await expect.poll(read).toMatchObject({
      columns: 2,
      gap: mobile ? "12px" : "14px",
      radius: "20px",
      minHeight: mobile ? "168px" : "176px",
      has3dArt: true
    });
    expect((await read()).surfaceHeight).toBeGreaterThanOrEqual(mobile ? 168 : 176);
    await page.screenshot({ path: testInfo.outputPath(`questions-hub-${viewport.width}-${locale}.png`) });
    await card.getByRole("link").click();
    await expect(page.getByRole("link", { name: /Oral Histology/ })).toBeVisible();
    await page.goBack();
    await expect(card).toBeVisible();
    await expect.poll(read).toMatchObject({ minHeight: mobile ? "168px" : "176px", columns: 2, has3dArt: true });
  });
}

test("Lab keeps image sets available and finishes directly in the group list, without Mix or a separate Practice card", async ({ page }, testInfo) => {
  await mockStudent(page, { policyAccepted: true });
  await page.addInitScript(() => localStorage.setItem("lock-in.locale", "en"));
  const setId = "9c4a0f92-2a2f-4a2a-8f4f-4bb1f0b5a001";
  const slideId = "9c4a0f92-2a2f-4a2a-8f4f-4bb1f0b5a002";
  const fileId = "9c4a0f92-2a2f-4a2a-8f4f-4bb1f0b5a003";
  const slug = "oral-histology";
  const stats = { total: 1, new: 1, missed: 0, due: 0, learned: 0, review: 0 };
  let checks = 0;
  let directoryReads = 0;
  await page.route("**/api/v1/catalog/practice**", async route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/api/v1/catalog/practice") {
      directoryReads++;
      return route.fulfill({ json: { results: [{ slug, title: "Oral Histology", slideCount: 1, sets: [{ id: setId, title: "Enamel images", slideCount: 1, stats: checks ? { ...stats, new: 0, learned: 1 } : stats }] }] } });
    }
    if (pathname.endsWith("/check")) {
      expect(route.request().postDataJSON().answer).toBe("Enamel");
      checks++;
      return route.fulfill({ json: { correct: true, expected: "Enamel", xp_awarded: 5, set_xp_awarded: 20 } });
    }
    return route.fulfill({ json: { id: setId, title: "Enamel images", subject: { slug, title: "Oral Histology" }, stats, slides: [{ id: slideId, position: 1, image_url: "/api/v1/files/" + fileId + "/view", state: "new" }] } });
  });
  await page.route("**/api/v1/files/" + fileId + "/view", route => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+Xf2cAAAAASUVORK5CYII=", "base64") }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/questions");
  const grid = page.locator(".questions-category-grid").first();
  await expect(grid.locator(".qcat-card")).toHaveCount(4);
  await expect(grid.locator('[data-category="mix"], [data-category="practice"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("questions-four-sections.png") });
  await grid.locator('[data-category="lab"] a').click();
  await expect(page.getByRole("link", { name: /Oral Histology/ })).toBeVisible();
  await page.getByRole("link", { name: /Oral Histology/ }).click();
  await page.getByRole("link", { name: /Enamel images/ }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("textbox", { name: /What is this called/ }).fill("Enamel");
  await page.getByRole("button", { name: "Check answer", exact: true }).click();
  await expect(page.locator(".practice-verdict.is-correct")).toBeVisible();
  await expect(page.locator(".practice-xp-gain")).toBeVisible();
  await page.getByRole("button", { name: "Finish", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("#/questions/categories/practice/subjects/" + slug + "$"));
  await expect(page.getByRole("link", { name: /Enamel images/ })).toBeVisible();
  await expect(page.locator(".practice-summary")).toHaveCount(0);
  expect(checks).toBe(1);
  await expect.poll(() => directoryReads).toBeGreaterThan(1);
  await page.goto("/#/questions/categories/mix");
  await expect(page).toHaveURL(/#\/questions$/);
  await expect(grid.locator('[data-category="mix"]')).toHaveCount(0);
});

test("Tripoli Dentistry Year 2 can choose both Lab multiple-choice and image banks; Mix redirects", async ({ page }) => {
  await mockStudent(page, { policyAccepted: true });
  await page.route("**/api/v1/auth/session", route => route.fulfill({ json: { user: studentSession({ cohort: { id: "tripoli-2", code: "year-2", program: { code: "dentistry-tripoli" } }, policy_version: "2026.10", policy_accepted_at: "2026-12-01T00:00:00Z" }) } }));
  await page.goto("/#/questions");
  const grid = page.locator(".questions-category-grid").first();
  await expect(grid.locator(".qcat-card")).toHaveCount(4);
  await grid.locator('[data-category="lab"] a').click();
  await expect(page.getByRole("link", { name: "Open Image Questions" })).toBeVisible();
  await page.getByRole("link", { name: "Open Lab Questions" }).click();
  await expect(page.getByRole("link", { name: /Oral Histology/ })).toBeVisible();
  await page.goto("/#/questions/categories/mix");
  await expect(page).toHaveURL(/#\/questions$/);
  await expect(page.locator('[data-category="mix"]')).toHaveCount(0);
});
