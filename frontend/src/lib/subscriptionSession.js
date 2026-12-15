const CACHE_PREFIX = "lock-in.subscription-session.";
const CACHE_VERSION = 2;
const ACCESS_RECHECK_MS = 30_000;

const DIRECT_STUDY_ENTITLEMENTS = new Set([
  "focus.workspace",
  "content.premium",
  "files.download",
  "questions.access"
]);

function sessionStorageOrNull() {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function cacheKey(userId) {
  return `${CACHE_PREFIX}${String(userId)}`;
}

export function hasDirectStudyAccess(entitlements) {
  return Array.isArray(entitlements) && entitlements.some((grant) => (
    grant?.source_type === "manual" && DIRECT_STUDY_ENTITLEMENTS.has(grant.code)
  ));
}

export function hasSubscriptionExemption(subscription) {
  return subscription?.access_exempt === true;
}

export function subscriptionExpiresAt(subscription) {
  if (!subscription || typeof subscription !== "object") return null;
  const value = subscription.expires_at || (
    subscription.status === "trialing"
      ? subscription.trial_ends_at
      : subscription.status === "grace"
        ? subscription.grace_ends_at
        : subscription.current_period_ends_at
  );
  if (typeof value !== "string" || !value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function subscriptionRefreshAt(snapshot) {
  if (!snapshot || hasDirectStudyAccess(snapshot.entitlements) || hasSubscriptionExemption(snapshot.subscription)) return null;
  const subscription = snapshot.subscription;
  if (!subscription?.access_allowed) return null;
  if (!["trialing", "active", "grace"].includes(subscription.status)) return null;
  return subscriptionExpiresAt(subscription);
}

function hasTimedSubscriptionAccess(subscription) {
  return Boolean(
    subscription?.access_allowed &&
    ["trialing", "active", "grace"].includes(subscription.status)
  );
}

/**
 * Is this stored snapshot still usable without asking the server again?
 *
 * The answer used to be an unconditional yes for any reader who did **not**
 * currently have access — a pending card, a lapsed trial, no subscription at
 * all. Those snapshots never went stale, so the one state a reader most needs
 * to see change was the one state the client would never re-read: an
 * administrator approved the payment and the tab kept the "subscribe" screen
 * for the life of the session, on every route, until the reader happened to
 * open a new tab.
 *
 * Every snapshot now ages out after {@link ACCESS_RECHECK_MS}. Access that is
 * time-bounded must additionally still be inside its own window, which is the
 * rule that was already here and is still the stricter one.
 */
export function isSubscriptionSnapshotFresh(snapshot, userId, now = Date.now()) {
  if (
    !snapshot ||
    snapshot.version !== CACHE_VERSION ||
    String(snapshot.userId) !== String(userId) ||
    !Object.prototype.hasOwnProperty.call(snapshot, "subscription") ||
    !Array.isArray(snapshot.entitlements)
  ) {
    return false;
  }
  // A manual grant and a Founder exemption are not clock-bound and are not
  // revoked by a payment decision, so re-reading them buys nothing.
  if (hasDirectStudyAccess(snapshot.entitlements) || hasSubscriptionExemption(snapshot.subscription)) return true;
  const storedAt = Date.parse(snapshot.storedAt || "");
  if (!Number.isFinite(storedAt) || now - storedAt >= ACCESS_RECHECK_MS) return false;
  if (!hasTimedSubscriptionAccess(snapshot.subscription)) return true;
  const refreshAt = subscriptionRefreshAt(snapshot);
  return refreshAt !== null && now < refreshAt;
}

/** The review state of the most recent manual card, as the server reports it. */
export function manualPaymentReview(subscription) {
  const review = subscription?.manual_payment_review;
  return review && typeof review === "object" ? review : null;
}

export function hasPendingManualPayment(subscription) {
  return manualPaymentReview(subscription)?.status === "pending";
}

export function readSubscriptionSnapshot(userId, now = Date.now()) {
  const storage = sessionStorageOrNull();
  if (!storage || !userId) return null;
  try {
    const snapshot = JSON.parse(storage.getItem(cacheKey(userId)) || "null");
    if (isSubscriptionSnapshotFresh(snapshot, userId, now)) return snapshot;
    storage.removeItem(cacheKey(userId));
  } catch {
    try { storage.removeItem(cacheKey(userId)); } catch { /* Storage is optional. */ }
  }
  return null;
}

/**
 * @param {string | number} userId
 * @param {any} subscription
 * @param {any[]} [entitlements]
 * @param {{ freeAccessV1Enabled?: boolean, accessTier?: string }} [options]
 */
export function writeSubscriptionSnapshot(
  userId, subscription, entitlements = [], { freeAccessV1Enabled = undefined, accessTier = undefined } = {}
) {
  const snapshot = {
    version: CACHE_VERSION,
    userId: String(userId),
    subscription: subscription ?? null,
    entitlements: Array.isArray(entitlements) ? entitlements : [],
    ...(typeof freeAccessV1Enabled === "boolean" ? { freeAccessV1Enabled } : {}),
    ...(accessTier ? { accessTier } : {}),
    storedAt: new Date().toISOString()
  };
  const storage = sessionStorageOrNull();
  if (storage && userId) {
    try { storage.setItem(cacheKey(userId), JSON.stringify(snapshot)); } catch { /* Storage is optional. */ }
  }
  return snapshot;
}

export function clearSubscriptionSnapshots() {
  const storage = sessionStorageOrNull();
  if (!storage) return;
  try {
    Object.keys(storage)
      .filter((key) => key.startsWith(CACHE_PREFIX))
      .forEach((key) => storage.removeItem(key));
  } catch { /* Storage is optional. */ }
}
