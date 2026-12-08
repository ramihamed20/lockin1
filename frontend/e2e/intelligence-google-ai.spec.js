import { test, expect } from "@playwright/test";
import { mockAdmin } from "./helpers/mock-admin-workspace.js";

test.use({ serviceWorkers: "block" });

const MOCK_OVERVIEW = {
  providers: {
    google_ai: {
      configured: false,
      project_id: "lookin-yt",
      billing_tier: "free_only",
      key_hint: "missing",
      env_var: "GEMINI_API_KEY",
    },
    cloudflare_workers_ai: {
      configured: true,
      purpose: "Written Questions 2.0 (preserved intact)",
      model_id: "@cf/google/gemma-4-26b-a4b-it",
    },
  },
  flags: {
    google_ai_gateway: { phase: "AI", raw: false, effective: false, parents: ["intelligence_core"], blocked_by: [] },
    google_ai_starmo: { phase: "AI", raw: false, effective: false, parents: ["google_ai_gateway", "starmo_proactive"], blocked_by: ["google_ai_gateway"] },
    google_ai_generation: { phase: "AI", raw: false, effective: false, parents: ["google_ai_gateway", "personal_bundle_deterministic"], blocked_by: ["google_ai_gateway"] },
    google_ai_decisions: { phase: "AI", raw: false, effective: false, parents: ["google_ai_gateway", "knowledge_map"], blocked_by: ["google_ai_gateway"] },
    google_ai_embeddings: { phase: "AI", raw: false, effective: false, parents: ["google_ai_gateway", "knowledge_map"], blocked_by: ["google_ai_gateway"] },
  },
  models: [
    {
      id: "m1",
      provider: "google_ai",
      model_id: "gemma-4-31b-it",
      display_name: "Gemma 4 31B",
      free_tier_verified: false,
      is_enabled: false,
      circuit_state: "closed",
      avg_latency_ms: 0,
      quota: { rpm_used_local: 0, rpm_effective_cap: 25, tpm_used_local: 0, tpm_effective_cap: 13600, rpd_used_local: 0, rpd_effective_cap: 12240 },
    },
    {
      id: "m2",
      provider: "google_ai",
      model_id: "gemini-3.5-flash-lite",
      display_name: "Gemini 3.5 Flash Lite",
      free_tier_verified: false,
      is_enabled: false,
      circuit_state: "closed",
      avg_latency_ms: 0,
      quota: { rpm_used_local: 0, rpm_effective_cap: 12, tpm_used_local: 0, tpm_effective_cap: 212500, rpd_used_local: 0, rpd_effective_cap: 425 },
    },
    {
      id: "m3",
      provider: "google_ai",
      model_id: "gemini-decision-1",
      display_name: "Gemini Decision 1",
      free_tier_verified: false,
      is_enabled: false,
      circuit_state: "closed",
      avg_latency_ms: 0,
      quota: { rpm_used_local: 0, rpm_effective_cap: 170, tpm_used_local: 0, tpm_effective_cap: 42500, rpd_used_local: 0, rpd_effective_cap: 8500 },
    },
    {
      id: "m4",
      provider: "google_ai",
      model_id: "gemini-embedding-2-preview",
      display_name: "Gemini Embedding 2",
      free_tier_verified: false,
      is_enabled: false,
      circuit_state: "closed",
      avg_latency_ms: 0,
      quota: { rpm_used_local: 0, rpm_effective_cap: 85, tpm_used_local: 0, tpm_effective_cap: 25500, rpd_used_local: 0, rpd_effective_cap: 850 },
    },
    {
      id: "m5",
      provider: "cloudflare_workers_ai",
      model_id: "@cf/google/gemma-4-26b-a4b-it",
      display_name: "Cloudflare Gemma 4 26B (Written Questions)",
      free_tier_verified: true,
      is_enabled: true,
      circuit_state: "closed",
      avg_latency_ms: 420,
      quota: { rpm_used_local: 2, rpm_effective_cap: 51, tpm_used_local: 1400, tpm_effective_cap: 51000, rpd_used_local: 12, rpd_effective_cap: 255 },
    },
  ],
  telemetry: {
    total_calls: 0,
    cache_hits: 0,
    cache_hit_rate: 0,
    rate_limited_429: 0,
    provider_errors: 0,
    deterministic_fallbacks: 0,
    total_cost_usd: 0,
  },
  scientific_queue: {
    pending_drafts: 1,
    validated: 0,
    rejected: 0,
    published: 0,
  },
};

const MOCK_ARTIFACTS = {
  items: [
    {
      id: "art-1",
      artifact_type: "personal_question",
      concept_title_en: "Enamel Prism",
      language: "en",
      model_id: "gemini-3.5-flash-lite",
      prompt_version: "edu_gen_v1",
      validation_status: "draft",
      is_ai_generated: true,
    },
  ],
};

test("Admin 3.0 AI Management console renders Google AI Free Tier registry, local quotas, kill switch & scientific review queue", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockAdmin(page, { locale: "en" });

  await page.route("**/api/v1/operations/admin/ai/**", async (route) => {
    const url = route.request().url();
    if (url.includes("/operations/admin/ai/overview")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MOCK_OVERVIEW) });
    }
    if (url.includes("/operations/admin/ai/artifacts")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(MOCK_ARTIFACTS) });
    }
    if (url.includes("/operations/admin/ai/emergency-kill-switch")) {
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, flags: MOCK_OVERVIEW.flags }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: [] }) });
  });

  await page.goto("/#/operations/admin/ai-management");

  await expect(page.getByTestId("admin-ai-management")).toBeVisible();
  await expect(page.getByText("lookin-yt")).toBeVisible();
  await expect(page.getByText("$0.00", { exact: true })).toBeVisible();
  await expect(page.getByTestId("ai-model-registry-table")).toContainText("Gemma 4 31B");
  await expect(page.getByTestId("ai-model-registry-table")).toContainText("Gemini Decision 1");
  await expect(page.getByTestId("ai-model-registry-table")).toContainText("Gemini Embedding 2");
  await expect(page.getByTestId("ai-artifacts-queue")).toContainText("Enamel Prism");

  await page.screenshot({
    path: "../docs/intelligence-integration-screenshots/06_admin_google_ai_management.png",
    fullPage: true,
  });

  await page.getByTestId("ai-kill-switch-btn").click();
  await expect(page.getByText(/Emergency kill switch activated/i)).toBeVisible();
});
