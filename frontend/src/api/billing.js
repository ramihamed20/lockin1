import { objectPayload } from "./payloads.js";
import { ApiError, request } from "./client.js";

/**
 * The server requires at least 12 characters and treats the key as the identity
 * of one logical payment. Refusing a missing key here rather than inventing one
 * keeps that identity where it belongs -- with the caller that knows whether
 * this is a retry or a new attempt.
 * @param {unknown} idempotencyKey
 */
function requireAttemptKey(idempotencyKey) {
  if (typeof idempotencyKey !== "string" || idempotencyKey.length < 12) {
    throw new ApiError(
      0,
      null,
      "This payment could not be prepared. Reload the page and try again.",
      "missing_idempotency_key"
    );
  }
  return idempotencyKey;
}

function resultsPayload(payload, message) {
  if (Array.isArray(payload)) return payload;
  const source = objectPayload(payload, message);
  if (!Array.isArray(source.results)) {
    throw new ApiError(500, payload, message, "invalid_response");
  }
  return source.results;
}

function currentSubscriptionPayload(payload) {
  const source = objectPayload(payload, "The current-subscription response was incomplete.");
  if (source.subscription !== null && (typeof source.subscription !== "object" || Array.isArray(source.subscription))) {
    throw new ApiError(500, payload, "The current-subscription response was incomplete.", "invalid_response");
  }
  return source.subscription;
}

function catalogPayload(payload) {
  const source = objectPayload(payload, "The plan catalog response was incomplete.");
  if (!Array.isArray(source.results) || typeof source.checkout_available !== "boolean") {
    throw new ApiError(500, payload, "The plan catalog response was incomplete.", "invalid_response");
  }
  return {
    results: source.results,
    checkoutAvailable: source.checkout_available,
    manualPaymentAvailable: source.manual_payment_available === true,
    manualPaymentUnavailableReason: source.manual_payment_unavailable_reason || null,
    firstSubscriptionOfferEligible: source.first_subscription_offer_eligible === true
  };
}

function checkoutPayload(payload) {
  const source = objectPayload(payload, "The checkout response was incomplete.");
  const payment = objectPayload(source.payment, "The checkout payment response was incomplete.");
  const checkout = objectPayload(source.checkout, "The checkout provider response was incomplete.");
  return { payment, checkout };
}

export const billingApi = {
  async paymentHistory(page = 1, signal) {
    const payload = await request(`/payments?page=${Math.max(1, Math.trunc(page))}&page_size=10`, { signal });
    const source = objectPayload(payload, "The payment history response was incomplete.");
    const results = resultsPayload(payload, "The payment history response was incomplete.");
    if (typeof source.count !== "number" || !Number.isInteger(source.count) || source.count < 0) {
      throw new ApiError(500, payload, "The payment history response was incomplete.", "invalid_response");
    }
    return { results, count: source.count, hasNext: Boolean(source.next), hasPrevious: Boolean(source.previous) };
  },

  currentSubscription() {
    return request("/subscriptions/current").then(currentSubscriptionPayload);
  },

  currentEntitlements() {
    return request("/entitlements/me").then((payload) => resultsPayload(payload, "The entitlement response was incomplete."));
  },

  async accessSnapshot() {
    const [currentPayload, entitlements] = await Promise.all([
      request("/subscriptions/current"),
      this.currentEntitlements()
    ]);
    const subscription = currentSubscriptionPayload(currentPayload);
    return {
      subscription,
      entitlements,
      freeAccessV1Enabled: currentPayload?.free_access_v1_enabled === true,
      accessTier: typeof currentPayload?.access_tier === "string" ? currentPayload.access_tier : "free"
    };
  },

  recordPaywallOpened(payload = {}) {
    return request("/entitlements/free-access/paywall-event", {
      method: "POST",
      body: payload
    });
  },

  async details() {
    const [catalog, payments, invoices, refunds] = await Promise.all([
      request("/catalog/products").then(catalogPayload),
      request("/payments").then((payload) => resultsPayload(payload, "The payment history response was incomplete.")),
      request("/invoices").then((payload) => resultsPayload(payload, "The invoice history response was incomplete.")),
      request("/refunds").then((payload) => resultsPayload(payload, "The refund history response was incomplete."))
    ]);
    return { catalog, payments, invoices, refunds };
  },

  async summary() {
    const [subscription, entitlements, catalog, payments, invoices, refunds] = await Promise.all([
      request("/subscriptions/current").then(currentSubscriptionPayload),
      this.currentEntitlements(),
      request("/catalog/products").then(catalogPayload),
      request("/payments").then((payload) => resultsPayload(payload, "The payment history response was incomplete.")),
      request("/invoices").then((payload) => resultsPayload(payload, "The invoice history response was incomplete.")),
      request("/refunds").then((payload) => resultsPayload(payload, "The refund history response was incomplete."))
    ]);
    return { subscription, entitlements, catalog, payments, invoices, refunds };
  },

  async cancelCurrent() {
    return objectPayload(
      await request("/subscriptions/current/cancel", { method: "POST", body: {} }),
      "The cancellation response was incomplete."
    );
  },

  /**
   * The key identifies the attempt, not the call.
   *
   * These used to mint a key inside the request, so a retry after a lost
   * response was a different logical payment to the server -- which is exactly
   * the case an idempotency key exists to cover. The caller owns the key and
   * holds it across retries; it makes a new one only when the reader starts a
   * new attempt. See `paymentAttemptKey` in pages/Subscription.jsx.
   *
   * @param {string} priceId
   * @param {string} idempotencyKey
   */
  async startCheckout(priceId, idempotencyKey) {
    return checkoutPayload(await request("/payments/intents", {
      method: "POST",
      body: { price_id: priceId },
      idempotencyKey: requireAttemptKey(idempotencyKey)
    }));
  },

  /**
   * @param {string} planId
   * @param {string[]} rechargeCodes
   * @param {string} idempotencyKey
   * @param {boolean} [payInInstallments]
   * @param {string} [lockinCode]
   */
  async submitLibyana(planId, rechargeCodes, idempotencyKey, payInInstallments = false, lockinCode = "") {
    const body = { plan_id: planId, recharge_codes: rechargeCodes, pay_in_installments: payInInstallments };
    if (typeof lockinCode === "string" && lockinCode.trim()) {
      body.lockin_code = lockinCode.trim();
    }
    return manualPaymentPayload(await request("/payments/manual-libyana", {
      method: "POST",
      body,
      idempotencyKey: requireAttemptKey(idempotencyKey)
    }));
  },

  /**
   * Validates a Lock-in code (25%/50%/75% discount or free subscription) against the server.
   * @param {string} code
   * @param {string|null} [planId]
   */
  async previewLockinCode(code, planId = null) {
    const body = { code: String(code || "").trim() };
    if (planId) body.plan_id = planId;
    return objectPayload(
      await request("/payments/lockin-codes/preview", { method: "POST", body }),
      "The Lock-in code preview response was incomplete."
    );
  },

  /**
   * Redeems a free-subscription Lock-in code immediately.
   * @param {string} code
   * @param {string} idempotencyKey
   */
  async redeemLockinCode(code, idempotencyKey) {
    const payload = objectPayload(
      await request("/payments/lockin-codes/redeem", {
        method: "POST",
        body: { code: String(code || "").trim() },
        idempotencyKey: requireAttemptKey(idempotencyKey)
      }),
      "The Lock-in code redemption response was incomplete."
    );
    return {
      redemption: objectPayload(payload.redemption, "The redemption record was incomplete."),
      subscription: objectPayload(payload.subscription, "The subscription response was incomplete.")
    };
  },

  myLockinCodes() {
    return request("/payments/lockin-codes/mine").then((payload) =>
      resultsPayload(payload, "The Lock-in codes history response was incomplete.")
    );
  },

  /**
   * Pays the next installment of a term bought in parts; the server decides
   * which one and how much.
   * @param {string} agreementId
   * @param {string[]} rechargeCodes
   * @param {string} idempotencyKey
   */
  async payInstallment(agreementId, rechargeCodes, idempotencyKey) {
    return manualPaymentPayload(await request("/payments/manual-libyana/installment", {
      method: "POST",
      body: { agreement_id: agreementId, recharge_codes: rechargeCodes },
      idempotencyKey: requireAttemptKey(idempotencyKey)
    }));
  }
};

function manualPaymentPayload(payload) {
  const source = objectPayload(payload, "The Libyana payment response was incomplete.");
  return {
    payment: objectPayload(source.payment, "The payment record was incomplete."),
    submission: objectPayload(source.submission, "The payment submission was incomplete."),
    subscription: objectPayload(source.subscription, "The subscription response was incomplete.")
  };
}
