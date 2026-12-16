import { request } from "./client.js";

export const walletPilotEnabled = import.meta.env?.VITE_WALLET_PILOT === "true";
export const walletLiveEnabled = import.meta.env?.VITE_WALLET_LIVE === "true";
export const walletAdminPath = walletLiveEnabled ? "/wallet/live/admin" : "/wallet-admin-pilot";
const walletPath = walletLiveEnabled ? "/wallet/live" : "/wallet-pilot";

export const walletApi = {
  capability(signal) {
    return request("/wallet/summary", { signal });
  },
  async summary(signal) {
    const result = await request(walletPath, { signal });
    if (walletLiveEnabled && result?.test_only !== false) throw new Error("Live wallet unavailable");
    return result;
  },
  operation(kind, idempotencyKey) {
    return request(`${walletPath}/operation?kind=${encodeURIComponent(kind)}`, { idempotencyKey });
  },
  catalog(signal) {
    return request("/catalog/products", { signal });
  },
  action(body, idempotencyKey) {
    return request(walletPath, {
      method: "POST", body, idempotencyKey, retryable: false, allowOfflineQueue: false
    });
  }
};
