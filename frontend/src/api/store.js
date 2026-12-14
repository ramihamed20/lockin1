import { request } from "./client.js";

export const storeApi = {
  summary: (signal) => request("/store/summary", { signal }),
  ledger: (page = 1, signal) => request(`/store/ledger?page=${encodeURIComponent(page)}`, { signal }),
  rules: (signal) => request("/store/rules", { signal }),
  themes: (signal) => request("/store/themes", { signal }),
  purchaseTheme: (productId, idempotencyKey) =>
    request(`/store/themes/${encodeURIComponent(productId)}/purchase`, {
      method: "POST",
      body: { idempotency_key: idempotencyKey },
      allowOfflineQueue: false
    }),
  applyTheme: (themeCode, autoTheme = false, signal) =>
    request("/store/themes/apply", {
      method: "POST",
      body: { theme_code: themeCode, auto_theme: Boolean(autoTheme) },
      signal,
      allowOfflineQueue: false
    })
};
