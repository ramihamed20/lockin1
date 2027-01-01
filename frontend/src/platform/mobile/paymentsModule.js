/**
 * Independent Payment & Distribution Policy Module for Lock-in.
 *
 * Owner Policy Decision:
 * - Preserve ALL existing Lock-in financial workflows (Libyana cards, Wallet,
 *   educational subscriptions, questions-only subscriptions, upgrades, renewals,
 *   installments, discount codes, and activation codes) during Android
 *   development and authorized Staging testing (`distributionMode = "standard"`).
 * - Keep payment surface gating centralized in one transparent, auditable
 *   module so distribution-specific store compliance can be configured cleanly
 *   at build time without rebuilding the app or introducing reviewer-specific
 *   cloaking or undisclosed remote switches.
 */

import { getMobilePlatform, isNativeApp } from "./bridge.js";

export const PAYMENT_SURFACES = Object.freeze({
  SUBSCRIPTIONS_CATALOG: "subscriptions_catalog",
  LIBYANA_MANUAL: "libyana_manual",
  WALLET: "wallet",
  QUESTIONS_ONLY: "questions_only",
  INSTALLMENTS: "installments",
  UPGRADES_RENEWALS: "upgrades_renewals",
  DISCOUNT_CODES: "discount_codes",
  ACTIVATION_CODES: "activation_codes",
  REFUNDS: "refunds",
  STORE_EARNED_REWARDS: "store_earned_rewards",
});

/**
 * Distribution mode is strictly a transparent build-time configuration:
 * - `"standard"`: Full existing Lock-in financial flows enabled (Web + Android Alpha/Staging).
 * - `"consumption_only"`: Read-only entitlement access (for optional store profiles if
 *   explicitly approved by the owner prior to public store submission).
 */
export function getPaymentDistributionMode() {
  const env = /** @type {Record<string, any> | undefined} */ (import.meta.env);
  const configured = String(env?.VITE_PAYMENT_DISTRIBUTION_MODE || "standard")
    .trim()
    .toLowerCase();
  // A consumption-only bundle remains restricted even if the native bridge is not ready.
  if (configured === "consumption_only") {
    return "consumption_only";
  }
  return "standard";
}

export function getPaymentDistributionConfig() {
  const mode = getPaymentDistributionMode();
  const standard = mode === "standard";
  return {
    mode,
    platform: getMobilePlatform(),
    isNative: isNativeApp(),
    billingProvider: "lockin_existing",
    surfaces: {
      [PAYMENT_SURFACES.SUBSCRIPTIONS_CATALOG]: standard,
      [PAYMENT_SURFACES.LIBYANA_MANUAL]: standard,
      [PAYMENT_SURFACES.WALLET]: standard,
      [PAYMENT_SURFACES.QUESTIONS_ONLY]: standard,
      [PAYMENT_SURFACES.INSTALLMENTS]: standard,
      [PAYMENT_SURFACES.UPGRADES_RENEWALS]: standard,
      [PAYMENT_SURFACES.DISCOUNT_CODES]: standard,
      [PAYMENT_SURFACES.ACTIVATION_CODES]: standard,
      [PAYMENT_SURFACES.REFUNDS]: standard,
      // Redeemable rewards are unavailable in the Play distribution.
      [PAYMENT_SURFACES.STORE_EARNED_REWARDS]: standard,
    },
  };
}

export function isPaymentSurfaceEnabled(surface) {
  const cfg = getPaymentDistributionConfig();
  return Boolean(cfg.surfaces[surface]);
}

/** Defence in depth for the bundled API client; server enforcement remains required. */
export function isFinancialRequestAllowed(path, method = "GET", mode = getPaymentDistributionMode()) {
  if (mode !== "consumption_only") return true;
  let route;
  try {
    route = new URL(String(path), "https://lockin.invalid").pathname
      .replace(/^\/api\/v1(?=\/|$)/, "").replace(/\/+$/, "");
  } catch {
    return false;
  }
  const read = ["GET", "HEAD", "OPTIONS"].includes(String(method).toUpperCase());
  if (route === "/subscriptions/current" && read) return true;
  return !/^\/(?:payments|subscriptions|wallet(?:-pilot|-admin-pilot|-gateway-pilot|-gateway-live)?|refunds|refund-requests|invoices|billing|store|cosmetics)(?:\/|$)/i.test(route)
    && route !== "/catalog/products"
    && !/^\/(?:admin|operations\/(?:admin|actions|configuration)|entitlements\/admin|wallet-gateway-live)(?:\/|$)/i.test(route);
}
