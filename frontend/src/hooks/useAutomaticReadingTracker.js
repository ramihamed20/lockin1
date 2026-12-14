/**
 * Passive, zero-rerender Automatic Reading Tracker (Lock-in Intelligence 1.0).
 *
 * Design invariants:
 * - Zero React state updates on scroll/page turn/tick (pure ref-based accumulator).
 * - Pauses immediately on hidden tabs, inactive split-screen panes, and idle (>60s).
 * - Ignores virtual/blank pages (only tracks real physical PDF pages >= 1).
 * - Privacy-minimal: never records handwriting, notes, screenshots, or keystrokes.
 * - Batches flushes every 30s, on doc/edition switch, visibility hide, and pagehide (keepalive).
 */

import { useEffect, useRef } from "react";
import { generateIdempotencyKey } from "../api/pagination.js";
import { submitReadingTracking } from "../offline/studyTracking.js";
import { studyPlanV3Api } from "../api/studyPlanV3.js";

export const READING_FLUSH_INTERVAL_MS = 30_000;
export const READING_IDLE_TIMEOUT_MS = 60_000;
export const READING_MAX_PAGES_PER_BATCH = 10;

const DEVICE_ID_STORAGE_KEY = "lockin:tracking:device-id";

function getOrCreateDeviceId() {
  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.length >= 8) return existing.slice(0, 64);
    const created = generateIdempotencyKey();
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return generateIdempotencyKey();
  }
}

/**
 * Pure deterministic accumulator for reading dwell & interactions per physical page.
 * Exported separately so unit tests can verify background tabs, idle timeouts,
 * split-screen inactive panes, rapid scrolling, and batch flush behavior directly.
 */
export function createReadingTrackingAccumulator({
  idleTimeoutMs = READING_IDLE_TIMEOUT_MS,
  now = () => Date.now()
} = {}) {
  /** @type {Map<number, { activeSeconds: number, interactionCount: number, logicalPageLabel: string }>} */
  const pages = new Map();
  let windowStartedAt = null;
  let lastInteractionAt = now();
  let lastInteractionBumpAt = 0;

  function recordInteraction(physicalPage) {
    const ts = now();
    lastInteractionAt = ts;
    // Coalesce high-frequency scroll/pointer events to at most 1 increment per second.
    if (ts - lastInteractionBumpAt < 1000) return;
    lastInteractionBumpAt = ts;
    if (!Number.isInteger(physicalPage) || physicalPage < 1) return;
    const entry = pages.get(physicalPage) || {
      activeSeconds: 0,
      interactionCount: 0,
      logicalPageLabel: ""
    };
    entry.interactionCount += 1;
    pages.set(physicalPage, entry);
  }

  function tick({ physicalPage, logicalPageLabel = "", visible = true, paneActive = true, deltaSeconds = 1 }) {
    if (!visible || !paneActive) return false;
    if (!Number.isInteger(physicalPage) || physicalPage < 1) return false;
    const ts = now();
    if (ts - lastInteractionAt > idleTimeoutMs) return false;
    if (deltaSeconds <= 0) return false;

    if (windowStartedAt === null) {
      windowStartedAt = ts - deltaSeconds * 1000;
    }
    const entry = pages.get(physicalPage) || {
      activeSeconds: 0,
      interactionCount: 0,
      logicalPageLabel: ""
    };
    entry.activeSeconds += deltaSeconds;
    if (logicalPageLabel) {
      entry.logicalPageLabel = String(logicalPageLabel).slice(0, 32);
    }
    pages.set(physicalPage, entry);
    return true;
  }

  function hasPending() {
    for (const entry of pages.values()) {
      if (entry.activeSeconds > 0) return true;
    }
    return false;
  }

  function distinctPageCount() {
    return pages.size;
  }

  function drainPayload({
    contentVersionId,
    sourceFileId = null,
    edition = "university",
    activity = "reading",
    deviceId = "",
    sessionId = null,
    clientEventId = generateIdempotencyKey()
  }) {
    const pageList = [];
    for (const [physicalPage, entry] of pages.entries()) {
      if (entry.activeSeconds <= 0) continue;
      pageList.push({
        physical_page: physicalPage,
        logical_page_label: entry.logicalPageLabel || "",
        active_seconds: entry.activeSeconds,
        interaction_count: entry.interactionCount,
        visible: true
      });
    }
    const startedMs = windowStartedAt ?? now();
    const endedMs = Math.max(startedMs, now());
    pages.clear();
    windowStartedAt = null;
    if (!pageList.length || !contentVersionId) return null;
    return {
      client_event_id: clientEventId,
      device_id: deviceId,
      ...(sessionId ? { session_id: sessionId } : {}),
      content_version_id: contentVersionId,
      ...(sourceFileId ? { source_file_id: sourceFileId } : {}),
      edition: edition === "lockin" ? "lockin" : "university",
      activity,
      started_at: new Date(startedMs).toISOString(),
      ended_at: new Date(endedMs).toISOString(),
      pages: pageList
    };
  }

  return {
    recordInteraction,
    tick,
    hasPending,
    distinctPageCount,
    drainPayload
  };
}

export function useAutomaticReadingTracker({
  enabled = false,
  userId = null,
  contentVersionId = "",
  sourceFileId = "",
  edition = "university",
  physicalPage = 0,
  logicalPageLabel = "",
  paneActive = true,
  activity = "reading"
}) {
  const deviceIdRef = useRef("");
  const latestRef = useRef({
    enabled,
    userId,
    contentVersionId,
    sourceFileId,
    edition,
    physicalPage,
    logicalPageLabel,
    paneActive,
    activity
  });
  latestRef.current = {
    enabled,
    userId,
    contentVersionId,
    sourceFileId,
    edition,
    physicalPage,
    logicalPageLabel,
    paneActive,
    activity
  };

  useEffect(() => {
    if (!enabled || !contentVersionId || !userId) return undefined;
    if (!deviceIdRef.current) {
      deviceIdRef.current = getOrCreateDeviceId();
    }
    const acc = createReadingTrackingAccumulator();
    const controller = new AbortController();
    let authorized = false;
    let checking = false;
    const checkAccess = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      try {
        const access = await studyPlanV3Api.getReadingTrackingAccess({ signal: controller.signal });
        authorized = !controller.signal.aborted && access.enabled === true && access.user_id === String(userId);
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) authorized = false;
      } finally {
        checking = false;
      }
    };
    void checkAccess();
    window.addEventListener("online", checkAccess);

    const flush = ({ keepalive = false } = {}) => {
      if (!authorized || !acc.hasPending()) return;
      const current = latestRef.current;
      if (current.userId !== userId) return;
      const payload = acc.drainPayload({
        contentVersionId,
        sourceFileId: sourceFileId || null,
        edition,
        activity: current.activity || "reading",
        deviceId: deviceIdRef.current
      });
      if (!payload) return;
      void submitReadingTracking(userId, { ...payload, user_id: String(userId) }, { keepalive }).catch(() => {});
    };

    const onActivity = () => {
      const current = latestRef.current;
      if (!authorized || current.userId !== userId || !current.enabled || !current.paneActive || document.visibilityState !== "visible") return;
      acc.recordInteraction(current.physicalPage);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") {
        flush({ keepalive: true });
      } else {
        onActivity();
      }
    };

    const onPageHide = () => {
      flush({ keepalive: true });
    };

    const tickId = window.setInterval(() => {
      const current = latestRef.current;
      if (!authorized || current.userId !== userId || !current.enabled) return;
      acc.tick({
        physicalPage: current.physicalPage,
        logicalPageLabel: current.logicalPageLabel,
        visible: document.visibilityState === "visible",
        paneActive: current.paneActive,
        deltaSeconds: 1
      });
      if (acc.distinctPageCount() >= READING_MAX_PAGES_PER_BATCH) {
        flush({ keepalive: false });
      }
    }, 1000);

    const flushId = window.setInterval(() => {
      flush({ keepalive: false });
    }, READING_FLUSH_INTERVAL_MS);

    const passive = { passive: true };
    window.addEventListener("pointerdown", onActivity, passive);
    window.addEventListener("wheel", onActivity, passive);
    window.addEventListener("touchstart", onActivity, passive);
    window.addEventListener("keydown", onActivity, passive);
    window.addEventListener("scroll", onActivity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      controller.abort();
      window.removeEventListener("online", checkAccess);
      window.clearInterval(tickId);
      window.clearInterval(flushId);
      window.removeEventListener("pointerdown", onActivity);
      window.removeEventListener("wheel", onActivity);
      window.removeEventListener("touchstart", onActivity);
      window.removeEventListener("keydown", onActivity);
      window.removeEventListener("scroll", onActivity, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      flush({ keepalive: true });
    };
  }, [enabled, userId, contentVersionId, sourceFileId, edition]);
}
