/**
 * Offline-resilient submission & feedback dispatch for Automatic Study Tracking 1.0.
 *
 * Uses the existing `/offline/sync/` server-batch operation (`study_reading_tracking`)
 * with idempotent `client_event_id` so offline replays never double-count progress or XP.
 */

import { studyPlanV3Api } from "../api/studyPlanV3.js";
import { enqueueOperation, isConnectivityError } from "./queue.js";

export const STUDY_TRACKING_FEEDBACK_EVENT = "lockin:study-tracking-feedback";

export function dispatchStudyTrackingFeedback(result) {
  if (typeof window === "undefined" || !result || typeof result !== "object") return;
  const hasFeedback = Array.isArray(result.feedback) && result.feedback.length > 0;
  const hasTaskUpdates =
    (Array.isArray(result.completed_task_ids) && result.completed_task_ids.length > 0) ||
    (Array.isArray(result.updated_task_ids) && result.updated_task_ids.length > 0) ||
    Number(result.additional_pages_count || 0) > 0;
  if (!hasFeedback && !hasTaskUpdates) return;
  if (typeof window.CustomEvent === "function") {
    window.dispatchEvent(new window.CustomEvent(STUDY_TRACKING_FEEDBACK_EVENT, { detail: result }));
  }
}

export async function submitReadingTracking(userId, payload, { keepalive = false } = {}) {
  const isBrowserOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  const offlineOp = {
    type: "study_reading_tracking",
    entityType: "study_reading_tracking",
    entityId: payload.client_event_id,
    orderingKey: `study_reading_tracking:${payload.content_version_id || "default"}`,
    payload
  };
  if (isBrowserOffline && userId) {
    await enqueueOperation(userId, offlineOp);
    return { queued: true, accepted: false };
  }

  try {
    const result = await studyPlanV3Api.recordReadingTracking(payload, { keepalive });
    dispatchStudyTrackingFeedback(result);
    return result;
  } catch (error) {
    if (userId && isConnectivityError(error)) {
      await enqueueOperation(userId, offlineOp);
      return { queued: true, accepted: false };
    }
    return null;
  }
}
