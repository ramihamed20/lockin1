import { ApiError, request } from "./client.js";
import { buildQueryString, generateIdempotencyKey } from "./pagination.js";
import { isConnectivityError } from "../offline/queue.js";
import { rememberPlan, restorePlan, submitPlanProgress } from "../offline/studyPlan.js";

function objectPayload(payload, message) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new ApiError(500, payload, message, "invalid_response");
  }
  return payload;
}

/**
 * Study Plan 3.0 student API client (`/api/v1/study-plan/v3/*`).
 * Preserves server authority, optimistic revisions (409), entitlement/rollout
 * gating (403), quota ceilings (429), and account+cohort-scoped offline reads.
 */
export const studyPlanV3Api = {
  /** @param {{ signal?: AbortSignal, user?: any }} [options] */
  async getToday({ signal, user } = {}) {
    let raw;
    try {
      raw = await request("/study-plan/v3/today", { signal });
    } catch (error) {
      if (isConnectivityError(error)) {
        const saved = await restorePlan(user, "v3:today");
        if (saved) return { ...saved.payload, offline: true, saved_at: saved.savedAt };
      }
      throw error;
    }
    const payload = objectPayload(raw, "The Study Plan 3.0 response was incomplete.");
    if (payload.schema_version !== 3 || !Array.isArray(payload.today_tasks) || !Array.isArray(payload.plans)) {
      throw new ApiError(500, payload, "The Study Plan 3.0 response was incomplete.", "invalid_response");
    }
    await rememberPlan(user, "v3:today", payload);
    return payload;
  },

  /** @param {{ from?: string, to?: string, signal?: AbortSignal, user?: any }} [options] */
  async getCalendar({ from = "", to = "", signal, user } = {}) {
    const query = buildQueryString({ from, to });
    const cacheKey = `v3:cal:${from || "default"}:${to || "default"}`;
    let raw;
    try {
      raw = await request(`/study-plan/v3/calendar${query}`, { signal });
    } catch (error) {
      if (isConnectivityError(error)) {
        const saved = await restorePlan(user, cacheKey);
        if (saved) return { ...saved.payload, offline: true, saved_at: saved.savedAt };
      }
      throw error;
    }
    const payload = objectPayload(raw, "The study calendar could not be loaded.");
    await rememberPlan(user, cacheKey, payload);
    return payload;
  },

  /** @param {{ tier?: string, state?: string, planId?: string, subjectId?: string, limit?: number, offset?: number, signal?: AbortSignal, user?: any }} [options] */
  async getPool({ tier = "", state = "", planId = "", subjectId = "", limit = 50, offset = 0, signal, user } = {}) {
    const query = buildQueryString({
      tier,
      state,
      plan_id: planId,
      subject_id: subjectId,
      limit,
      offset
    });
    const cacheKey = `v3:pool:${tier || "all"}:${state || "all"}`;
    let raw;
    try {
      raw = await request(`/study-plan/v3/pool${query}`, { signal });
    } catch (error) {
      if (isConnectivityError(error)) {
        const saved = await restorePlan(user, cacheKey);
        if (saved) return { ...saved.payload, offline: true, saved_at: saved.savedAt };
      }
      throw error;
    }
    const payload = objectPayload(raw, "The task pool could not be loaded.");
    if (!tier && !state && !planId && !subjectId && offset === 0) {
      await rememberPlan(user, cacheKey, payload);
    }
    return payload;
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getPlans({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/plans", { signal }), "Could not load plans.");
  },

  async createPlan(body) {
    return objectPayload(
      await request("/study-plan/v3/plans", {
        method: "POST",
        body: { client_request_id: generateIdempotencyKey(), ...body },
        retryable: true,
        allowOfflineQueue: false
      }),
      "Could not create study plan."
    );
  },

  async updatePlan(planId, body) {
    return objectPayload(
      await request(`/study-plan/v3/plans/${encodeURIComponent(planId)}`, { method: "PATCH", body }),
      "Could not update study plan."
    );
  },

  async pausePlan(planId, pausedUntil = null) {
    return objectPayload(
      await request(`/study-plan/v3/plans/${encodeURIComponent(planId)}/pause`, {
        method: "POST",
        body: pausedUntil ? { paused_until: pausedUntil } : {}
      }),
      "Could not pause study plan."
    );
  },

  async resumePlan(planId) {
    return objectPayload(
      await request(`/study-plan/v3/plans/${encodeURIComponent(planId)}/resume`, { method: "POST", body: {} }),
      "Could not resume study plan."
    );
  },

  /** @param {any} body @param {{ signal?: AbortSignal }} [options] */
  async previewFeasibility(body, { signal } = {}) {
    return objectPayload(
      await request("/study-plan/v3/plans/preview-feasibility", { method: "POST", body, signal }),
      "Could not preview plan feasibility."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getAvailability({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/availability", { signal }), "Could not load availability.");
  },

  async saveAvailability(body) {
    return objectPayload(
      await request("/study-plan/v3/availability", { method: "PUT", body }),
      "Could not save availability."
    );
  },

  async replan(clientRequestId = generateIdempotencyKey()) {
    return objectPayload(
      await request("/study-plan/v3/replan", {
        method: "POST",
        body: { client_request_id: clientRequestId },
        retryable: true,
        allowOfflineQueue: false
      }),
      "Could not rebalance the schedule."
    );
  },

  async pullNextTask() {
    return objectPayload(
      await request("/study-plan/v3/today/pull-next", { method: "POST", body: {} }),
      "Could not pull the next task."
    );
  },

  async updateTask(taskId, body) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(taskId)}`, { method: "PATCH", body }),
      "Could not update task."
    );
  },

  async dismissTask(taskId, { planId = null, reason = "" } = {}) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(taskId)}/dismiss`, {
        method: "POST",
        body: { ...(planId ? { plan_id: planId } : {}), reason }
      }),
      "Could not dismiss task."
    );
  },

  async restoreTask(poolItemId) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(poolItemId)}/restore`, { method: "POST", body: {} }),
      "Could not restore task."
    );
  },

  async deferTask(taskId, untilDate) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(taskId)}/defer`, {
        method: "POST",
        body: { until_date: untilDate }
      }),
      "Could not defer task."
    );
  },

  async replaceTask(taskId, replacementPoolItemId = null) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(taskId)}/replace`, {
        method: "POST",
        body: replacementPoolItemId ? { replacement_pool_item_id: replacementPoolItemId } : {}
      }),
      "Could not replace task."
    );
  },

  async completeManualTask(taskId) {
    return objectPayload(
      await request(`/study-plan/v3/tasks/${encodeURIComponent(taskId)}/complete-manual`, {
        method: "POST",
        body: {}
      }),
      "Could not mark task complete."
    );
  },

  recordTaskProgress(userId, taskId, body) {
    return submitPlanProgress(
      userId,
      `/study-plan/v3/tasks/${encodeURIComponent(taskId)}/progress`,
      { client_request_id: generateIdempotencyKey(), ...body }
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getReadingTrackingAccess({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/tracking/reading", { signal }), "Could not check tracking access.");
  },

  async recordReadingTracking(payload, { keepalive = false } = {}) {
    return objectPayload(
      await request("/study-plan/v3/tracking/reading", {
        method: "POST",
        body: payload,
        retryable: !keepalive,
        allowOfflineQueue: true,
        keepalive
      }),
      "Could not record reading progress."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getRevisions({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/revisions", { signal }), "Could not load revision history.");
  },

  async rollbackRevision(revisionId, clientRequestId = generateIdempotencyKey()) {
    return objectPayload(
      await request(`/study-plan/v3/revisions/${encodeURIComponent(revisionId)}/rollback`, {
        method: "POST",
        body: { client_request_id: clientRequestId },
        retryable: true,
        allowOfflineQueue: false
      }),
      "Could not roll back plan revision."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getAnalytics({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/analytics", { signal }), "Could not load analytics.");
  },

  async refreshAnalytics() {
    return objectPayload(
      await request("/study-plan/v3/analytics/refresh", { method: "POST", body: {} }),
      "Could not refresh analysis report."
    );
  },

  async resetLearningProfile() {
    return objectPayload(
      await request("/study-plan/v3/profile/reset", { method: "POST", body: {} }),
      "Could not reset learning profile."
    );
  },

  /** @param {{ signal?: AbortSignal }} [options] */
  async getAssistantStatus({ signal } = {}) {
    return objectPayload(await request("/study-plan/v3/assistant/status", { signal }), "Could not load assistant status.");
  },

  async sendAssistantMessage({ message, language, threadToken, signal, clientRequestId = generateIdempotencyKey() }) {
    return objectPayload(
      await request("/study-plan/v3/assistant/message", {
        method: "POST",
        body: { message, language, thread_token: threadToken, client_request_id: clientRequestId },
        signal,
        retryable: true,
        allowOfflineQueue: false
      }),
      "Could not reach the Study Plan assistant."
    );
  },

  async confirmAssistantAction({ confirmToken, acknowledgeOver8h = undefined }) {
    return objectPayload(
      await request("/study-plan/v3/assistant/confirm", {
        method: "POST",
        body: {
          confirm_token: confirmToken,
          ...(acknowledgeOver8h !== undefined ? { acknowledge_over_8h: Boolean(acknowledgeOver8h) } : {})
        },
        retryable: true,
        allowOfflineQueue: false
      }),
      "Could not confirm assistant action."
    );
  }
};
