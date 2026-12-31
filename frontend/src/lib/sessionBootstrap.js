import { normalizeUserError } from "./errors.js";

/**
 * Session bootstrap recovery policy.
 *
 * The application cannot render anything useful until `GET /auth/session`
 * resolves, so a single transient failure used to strand the reader on an
 * error screen. These helpers decide what is worth retrying automatically,
 * how long to wait, and what the reader is told — without ever surfacing a
 * transport or authentication detail.
 */

export const MAX_AUTOMATIC_BOOT_RETRIES = 3;

/** Deterministic backoff. Short enough to feel like loading, bounded so it cannot spin. */
const RETRY_DELAYS_MS = Object.freeze([600, 1_500, 3_200]);

const OFFLINE_MESSAGE = "You appear to be offline. Your saved work stays on this device, and the workspace reopens once the connection returns.";
const RECONNECTING_MESSAGE = "Reconnecting to your session…";
const UNREACHABLE_MESSAGE = "We could not reach the server. Check your connection and try again.";
const SERVER_MESSAGE = "The server is having trouble right now. Please try again in a moment.";
const GENERIC_MESSAGE = "We could not open your session. Please try again.";

/**
 * A failure worth retrying on the reader's behalf: no connection, a timeout,
 * a rate limit, or a server-side fault. Anything else is a real answer from the
 * server and repeating it would only waste the reader's time.
 * @param {unknown} error
 */
export function isTransientBootFailure(error) {
  const status = Number(/** @type {any} */ (error)?.status);
  if (!Number.isFinite(status)) return false;
  if (status === 0) return true;
  if (status === 408 || status === 429) return true;
  return status >= 500 && status <= 599;
}

/** @param {number} attempt 1-based attempt number */
export function bootRetryDelayMs(attempt) {
  const index = Math.min(RETRY_DELAYS_MS.length, Math.max(1, Math.round(Number(attempt) || 1))) - 1;
  return RETRY_DELAYS_MS[index];
}

/**
 * @param {unknown} error
 * @param {{ online?: boolean, attempts?: number }} [state]
 * @returns {boolean} whether another automatic attempt should be scheduled
 */
export function shouldRetryBootAutomatically(error, { online = true, attempts = 0 } = {}) {
  if (!online) return false;
  if (!isTransientBootFailure(error)) return false;
  return attempts < MAX_AUTOMATIC_BOOT_RETRIES;
}

/**
 * The reader-facing explanation. Server-authored copy is still allowed through
 * `normalizeUserError`, which drops HTML, stack-shaped, and oversized strings.
 * @param {unknown} error
 * @param {{ online?: boolean, retrying?: boolean, locale?: string }} [state]
 */
export function bootFailureMessage(error, { online = true, retrying = false, locale = typeof document === "undefined" ? "en" : document.documentElement.lang || "en" } = {}) {
  const ar = locale.startsWith("ar");
  if (!online) return ar ? "أنت غير متصل. يبقى عملك المحفوظ على الجهاز، ويمكنك المتابعة عند عودة الاتصال." : OFFLINE_MESSAGE;
  if (retrying) return ar ? "جارٍ إعادة الاتصال…" : RECONNECTING_MESSAGE;
  const status = Number(/** @type {any} */ (error)?.status);
  if (status === 0) return ar ? "تعذر الاتصال بـ Lock-in. تحقق من الإنترنت وحاول مجددًا." : UNREACHABLE_MESSAGE;
  if (Number.isFinite(status) && status >= 500) return ar ? "Lock-in غير متاح مؤقتًا. حاول بعد قليل." : SERVER_MESSAGE;
  return normalizeUserError(/** @type {any} */ (error)?.message, ar ? "تعذر فتح حسابك. حاول مجددًا." : GENERIC_MESSAGE);
}

/** Set while a sign-out made offline is waiting to reach the server. */
export const OFFLINE_PENDING_LOGOUT_KEY = "lock-in.offline-pending-logout";

let earlySessionCheck = null;

/**
 * Sends the first session check while the rest of the app is still arriving
 * (main.jsx calls this before the first render), so it is not queued behind
 * the language chunk and the first render. The first boot takes it with
 * takeEarlySessionCheck(); later boots and retries ask again.
 *
 * Not sent when the device is offline or a sign-out is still waiting to be
 * sent: the boot must run those cases in its own order.
 * @param {() => Promise<unknown>} check
 */
export function startEarlySessionCheck(check) {
  try {
    if (navigator.onLine === false || window.localStorage.getItem(OFFLINE_PENDING_LOGOUT_KEY)) return;
  } catch { /* Without storage there is no pending sign-out to respect. */ }
  earlySessionCheck = check();
  // The boot reads the outcome; an unread rejection is not an error here.
  earlySessionCheck.catch(() => undefined);
}

/** The early session check, once; null when there is none or it was taken. */
export function takeEarlySessionCheck() {
  const check = earlySessionCheck;
  earlySessionCheck = null;
  return check;
}
