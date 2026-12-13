import { expect, test } from "@playwright/test";

const FIXTURE = "/e2e/fixtures/companion-ready/";
const CHAT_ENDPOINT = "**/api/v1/intelligence/starmo/message";

async function openChat(page, locale) {
  await page.addInitScript((language) => localStorage.setItem("lock-in.locale", language), locale);
  await page.route("**/api/v1/auth/csrf", (route) => route.fulfill({ json: { csrf_token: "test" } }));
  await page.goto(FIXTURE);
  if (locale === "ar") {
    await page.locator(".study-companion-preferences").click();
    await page.locator(".study-companion-characters button").last().click();
    await page.getByTestId("companion-settings-ai-chat").click();
  } else {
    await page.locator(".study-companion-pet").click();
  }
  return page.getByTestId("study-companion-ai-chat");
}

async function send(chat, message) {
  await chat.locator("textarea").fill(message);
  await chat.locator("button[type=submit]").click();
}

for (const locale of ["en", "ar"]) {
  test(`reader chat sends the page and continues in ${locale}`, async ({ page }) => {
    const requests = [];
    let cardRequests = 0;
    await page.route("**/api/v1/catalog/documents/**", (route) => {
      cardRequests += 1;
      return route.fulfill({ json: { results: [] } });
    });
    const answer = locale === "ar" ? "من نص الصفحة\nمصطلح Necrosis" : "From this page\nNecrosis";
    await page.route(CHAT_ENDPOINT, (route) => {
      requests.push(route.request().postDataJSON());
      return route.fulfill({
        json: { status: "answered", is_ai_generated: true, reply: answer, thread_token: "turn-1" },
      });
    });
    const chat = await openChat(page, locale);
    await send(chat, locale === "ar" ? "اشرح هذه الصفحة" : "Explain this page");
    await expect(chat.locator(".is-assistant").first()).toContainText("Necrosis");
    expect(requests[0]).toMatchObject({
      document_id: "test-document",
      version_id: "test-version",
      file_id: "test-file",
      edition: "university",
      view: "study",
      companion: locale === "ar" ? "starsea" : "starmo",
      language: locale,
      page: 1,
    });

    // Change the reader page without closing the overlay via an outside pointer event.
    await page.getByRole("button", { name: "Page 2", exact: true }).evaluate((button) => button.click());
    await expect(chat.locator(".study-companion-chat-page")).toHaveText(locale === "ar" ? "ص 2" : "p.2");
    await send(chat, locale === "ar" ? "قارن المصطلحين" : "Compare the terms");
    await expect(chat.locator("article.is-assistant")).toHaveCount(2);
    expect(requests[1]).toMatchObject({ page: 2, thread_token: "turn-1" });
    expect(cardRequests).toBe(0);
  });
}

test("rapid page changes discard late answers and a provider failure can be retried", async ({ page }) => {
  const requests = [];
  let releaseFirst;
  const firstResponse = new Promise((resolve) => { releaseFirst = resolve; });
  await page.route(CHAT_ENDPOINT, async (route) => {
    requests.push(route.request().postDataJSON());
    if (requests.length === 1) {
      await firstResponse;
      await route.fulfill({
        json: { status: "answered", is_ai_generated: true, reply: "Late page-one answer" },
      }).catch(() => {});
    } else if (requests.length === 2) {
      await route.fulfill({
        json: { status: "unavailable", is_ai_generated: false, reply: "AI is unavailable. Please try again." },
      });
    } else {
      await route.fulfill({
        json: { status: "answered", is_ai_generated: true, reply: "Page-two answer" },
      });
    }
  });
  const chat = await openChat(page, "en");
  await send(chat, "Page one question");
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator(".study-companion")).toHaveAttribute("data-motion-state", "thinking");
  await page.getByRole("button", { name: "Page 2", exact: true }).evaluate((button) => button.click());
  await expect(chat.locator("textarea")).toBeEnabled();
  await send(chat, "Page two question");
  releaseFirst();
  await expect(chat.getByRole("alert")).toHaveText("AI is unavailable. Please try again.");
  await expect(chat.locator("textarea")).toHaveValue("Page two question");
  await chat.getByRole("button", { name: "Send", exact: true }).click();
  await expect(chat.locator("article.is-assistant")).toContainText("Page-two answer");
  await expect(chat.getByText("Late page-one answer")).toHaveCount(0);
  expect(requests.map((request) => request.page)).toEqual([1, 2, 2]);
});
