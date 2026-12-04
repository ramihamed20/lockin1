import { request } from "./client.js";

export const walletPilotEnabled = import.meta.env?.VITE_WALLET_PILOT === "true";

export const walletApi = {
  summary(signal) {
    return request("/wallet-pilot", { signal });
  },
  operation(kind, idempotencyKey) {
    return request(`/wallet-pilot/operation?kind=${encodeURIComponent(kind)}`, { idempotencyKey });
  },
  catalog(signal) {
    return request("/catalog/products", { signal });
  },
  action(body, idempotencyKey) {
    return request("/wallet-pilot", {
      method: "POST", body, idempotencyKey, retryable: false, allowOfflineQueue: false
    });
  }
};
