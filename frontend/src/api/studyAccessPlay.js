import { request } from "./client.js";
import { objectPayload } from "./payloads.js";

// Only the educational access snapshot is included in the Play build.
export const billingApi = {
  async accessSnapshot() {
    const [current, grants] = await Promise.all([
      request("/subscriptions/current"), request("/entitlements/me")
    ]);
    const payload = objectPayload(current, "Study access is unavailable.");
    const source = Array.isArray(grants) ? grants : objectPayload(grants, "Study access is unavailable.").results;
    if (!Array.isArray(source) || (payload.subscription !== null && typeof payload.subscription !== "object")) {
      throw new Error("Study access is unavailable.");
    }
    return { subscription: payload.subscription, entitlements: source,
      freeAccessV1Enabled: payload.free_access_v1_enabled === true,
      accessTier: typeof payload.access_tier === "string" ? payload.access_tier : "free" };
  },
  recordPaywallOpened() { return Promise.resolve(); }
};
