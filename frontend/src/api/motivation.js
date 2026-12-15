import { objectPayload } from "./payloads.js";
import { ApiError, request, API_BASE_PATH } from "./client.js";
import { normalizePaginatedResponse } from "./contracts.js";
import { buildQueryString } from "./pagination.js";

// Share only overlapping reads from the same live user object. A new session
// gets a new scope, and settled responses are never cached.
const pendingStreakReads = new WeakMap();

function pagePayload(payload, message) {
  const source = objectPayload(payload, message);
  if (!Array.isArray(source.results)) {
    throw new ApiError(500, payload, message, "invalid_response");
  }
  return normalizePaginatedResponse(source);
}

function listPayload(payload, message) {
  if (!Array.isArray(payload)) {
    throw new ApiError(500, payload, message, "invalid_response");
  }
  return payload;
}

function notificationCursor(next) {
  if (typeof next !== "string" || !next) return null;
  try {
    const url = new URL(next, "http://lock-in.invalid");
    const endpoint = `${API_BASE_PATH === "/" ? "" : API_BASE_PATH}/notifications`;
    return url.pathname === endpoint ? url.searchParams.get("cursor") : null;
  } catch {
    return null;
  }
}

/** Server-authoritative personal motivation, ranking, and notification APIs. */
export const motivationApi = {
  async studyReminder() {
    return objectPayload(await request("/notifications/study-reminder"), "The reminder could not be loaded.");
  },

  async saveStudyReminder(value, expectedRevision) {
    return objectPayload(await request("/notifications/study-reminder", {
      method: "PUT",
      body: { ...value, expected_revision: expectedRevision }
    }), "The reminder could not be saved.");
  },
  /** @param {{ signal?: AbortSignal }} [options] */
  async xpSummary({ signal } = {}) {
    return objectPayload(await request("/progression/xp", { signal }), "The XP summary response was incomplete.");
  },

  /** @param {{page?: number, pageSize?: number, period?: string, timezone?: string, signal?: AbortSignal}} [options] */
  async xpLedger({ page = 1, pageSize = 25, period = null, timezone = null, signal } = {}) {
    return pagePayload(
      await request("/progression/xp/ledger" + buildQueryString({ page, page_size: pageSize, period, timezone }), { signal }),
      "The XP ledger response was incomplete."
    );
  },

  /** @param {{ scope?: object, force?: boolean, signal?: AbortSignal }} [options] */
  async streakSummary({ scope, force = false, signal } = {}) {
    if (scope && !force && pendingStreakReads.has(scope)) return pendingStreakReads.get(scope);
    if (scope && force) pendingStreakReads.delete(scope);
    const pending = request("/progression/streak", { signal })
      .then((payload) => objectPayload(payload, "The streak response was incomplete."))
      .finally(() => {
        if (scope && pendingStreakReads.get(scope) === pending) pendingStreakReads.delete(scope);
      });
    if (scope && !force) pendingStreakReads.set(scope, pending);
    return pending;
  },

  async achievements() {
    return listPayload(await request("/progression/achievements"), "The achievement response was incomplete.");
  },

  /** @param {{code?: string}} [options] */
  async currentRanking(options = {}) {
    const code = options.code;
    return objectPayload(
      await request("/progression/rankings/current" + buildQueryString({ code })),
      "The ranking response was incomplete."
    );
  },

  /** @param {string} [period] @param {{ signal?: AbortSignal }} [options] */
  async liveRanking(period = "weekly", { signal } = {}) {
    return objectPayload(
      await request("/progression/rankings/live" + buildQueryString({ period }), { signal }),
      "The ranking response was incomplete."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async rankingProfile({ signal } = {}) {
    return objectPayload(
      await request("/progression/rankings/profile", { signal }),
      "The ranking-profile response was incomplete."
    );
  },

  async updateRankingProfile({ included, displayMode }) {
    return objectPayload(
      await request("/progression/rankings/profile", {
        method: "PUT",
        body: { included, display_mode: displayMode }
      }),
      "The ranking-profile response was incomplete."
    );
  },

  async listNotifications({ cursor = null, pageSize = 30, unreadOnly = false, signal = /** @type {AbortSignal | undefined} */ (undefined) } = {}) {
    const payload = objectPayload(
      await request("/notifications" + buildQueryString({ cursor, page_size: pageSize, unread: unreadOnly ? "true" : null }), { signal }),
      "The notification response was incomplete."
    );
    if (!Array.isArray(payload.results)) {
      throw new ApiError(500, payload, "The notification response was incomplete.", "invalid_response");
    }
    return {
      results: payload.results,
      nextCursor: notificationCursor(payload.next),
      previousCursor: notificationCursor(payload.previous)
    };
  },

  async notificationSummary(signal = /** @type {AbortSignal | undefined} */ (undefined)) {
    return objectPayload(
      await request("/notifications/summary", { signal }),
      "The notification-summary response was incomplete."
    );
  },

  async markNotificationRead(notificationId) {
    return objectPayload(
      await request(`/notifications/${notificationId}/read`, { method: "POST", body: {} }),
      "The notification read response was incomplete."
    );
  },

  async openNotification(notificationId) {
    return objectPayload(
      await request(`/notifications/${notificationId}/open`, { method: "POST", body: {} }),
      "The notification destination response was incomplete."
    );
  },

  async markAllNotificationsRead() {
    return objectPayload(
      await request("/notifications/read-all", { method: "POST", body: {} }),
      "The notification read-all response was incomplete."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async notificationPreferences({ signal } = {}) {
    return listPayload(
      await request("/notifications/preferences", { signal }),
      "The notification-preference response was incomplete."
    );
  },

  async updateNotificationPreferences(preferences) {
    const body = Array.isArray(preferences)
      ? preferences.map((item) => ({
          category: item?.category,
          channel: item?.channel,
          enabled: item?.enabled === true
        }))
      : [];
    return listPayload(
      await request("/notifications/preferences", { method: "PUT", body }),
      "The notification-preference response was incomplete."
    );
  }
};
