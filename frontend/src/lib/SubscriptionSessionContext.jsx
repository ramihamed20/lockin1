import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { billingApi } from "../api/billing.js";
import {
  hasDirectStudyAccess,
  hasPendingManualPayment,
  hasSubscriptionExemption,
  isSubscriptionSnapshotFresh,
  manualPaymentReview,
  readSubscriptionSnapshot,
  subscriptionRefreshAt,
  writeSubscriptionSnapshot
} from "./subscriptionSession.js";

const MAX_TIMER_DELAY = 2_147_000_000;
const RETRY_BASE_DELAY_MS = 1_000;
const RETRY_MAX_DELAY_MS = 30_000;
const SubscriptionSessionContext = createContext(null);

const STEADY_POLL_INTERVAL_MS = 300_000;
const ACTIVE_WATCH_POLL_INTERVAL_MS = 30_000;

function sameSubscriptionState(current, next) {
  if (current === next) return true;
  if (current.ready !== next.ready || current.error !== next.error) return false;
  if (current.freeAccessV1Enabled !== next.freeAccessV1Enabled || current.accessTier !== next.accessTier) return false;
  try {
    return (
      JSON.stringify(current.subscription) === JSON.stringify(next.subscription)
      && JSON.stringify(current.entitlements) === JSON.stringify(next.entitlements)
    );
  } catch {
    return false;
  }
}

function initialState(userId) {
  const cached = readSubscriptionSnapshot(userId);
  return cached
    ? { ready: true, error: "", ...cached }
    : { ready: false, error: "", subscription: null, entitlements: [] };
}

export function SubscriptionSessionProvider({ user, children }) {
  const userId = String(user?.id || "");
  const [state, setState] = useState(() => initialState(userId));
  const requestRef = useRef(0);
  const refreshRef = useRef(null);
  const revalidatedRef = useRef(false);
  const retryAttemptRef = useRef(0);
  const directAccess = hasDirectStudyAccess(state.entitlements);
  const accessExempt = hasSubscriptionExemption(state.subscription);
  const accessAllowed = Boolean(state.subscription?.access_allowed || directAccess);
  const pendingManual = hasPendingManualPayment(state.subscription);

  const commit = useCallback((subscription, entitlements) => {
    const next = writeSubscriptionSnapshot(
      userId,
      subscription,
      entitlements === undefined ? state.entitlements : entitlements,
      { freeAccessV1Enabled: state.freeAccessV1Enabled }
    );
    if (!isSubscriptionSnapshotFresh(next, userId)) {
      retryAttemptRef.current += 1;
      const failedState = { ready: false, error: "Subscription access did not include a valid expiration.", ...next };
      setState((current) => (sameSubscriptionState(current, failedState) ? current : failedState));
      return null;
    }
    retryAttemptRef.current = 0;
    const readyState = { ready: true, error: "", ...next };
    setState((current) => (sameSubscriptionState(current, readyState) ? current : readyState));
    return next;
  }, [state.entitlements, state.freeAccessV1Enabled, userId]);

  const refresh = useCallback(({ blocking = true } = {}) => {
    if (!userId) return Promise.resolve(null);
    revalidatedRef.current = true;
    // Focus, visibility and the poll often arrive together after an app switch.
    // Share the read, while allowing an expiry check to make it blocking.
    const active = refreshRef.current;
    if (active) {
      if (blocking && !active.blocking) {
        active.blocking = true;
        setState((current) => ({ ...current, ready: false, error: "" }));
      }
      return active.promise;
    }
    const requestId = ++requestRef.current;
    const operation = { blocking, promise: null };
    refreshRef.current = operation;
    if (blocking) setState((current) => ({ ...current, ready: false, error: "" }));
    operation.promise = (async () => {
      try {
        const snapshot = await billingApi.accessSnapshot();
        if (requestRef.current !== requestId) return null;
        const next = writeSubscriptionSnapshot(userId, snapshot.subscription, snapshot.entitlements, {
          freeAccessV1Enabled: snapshot.freeAccessV1Enabled === true,
          accessTier: snapshot.accessTier || "free"
        });
        if (!isSubscriptionSnapshotFresh(next, userId)) {
          throw new Error("Subscription access did not include a valid expiration.");
        }
        retryAttemptRef.current = 0;
        const readyState = {
          ready: true,
          error: "",
          ...next
        };
        setState((current) => (sameSubscriptionState(current, readyState) ? current : readyState));
        return next;
      } catch (error) {
        if (requestRef.current === requestId) {
          retryAttemptRef.current += 1;
          setState((current) => {
            const failed = { ...current, ready: !operation.blocking && current.ready, error: error?.message || "Subscription access could not be loaded." };
            return sameSubscriptionState(current, failed) ? current : failed;
          });
        }
        return null;
      } finally {
        if (refreshRef.current === operation) refreshRef.current = null;
      }
    })();
    return operation.promise;
  }, [userId]);

  useEffect(() => {
    if (state.ready || !userId) return undefined;
    if (!state.error) {
      void refresh();
      return undefined;
    }
    const delay = Math.min(
      RETRY_MAX_DELAY_MS,
      RETRY_BASE_DELAY_MS * (2 ** Math.max(0, retryAttemptRef.current - 1))
    );
    const timer = window.setTimeout(() => void refresh(), delay);
    return () => window.clearTimeout(timer);
  }, [refresh, state.error, state.ready, userId]);

  // A cached snapshot renders the screen immediately; it does not get to decide
  // anything. Reloading the page used to show the reader whatever was true when
  // the tab was last open, for as long as that cache stayed fresh — so someone
  // whose payment had just been approved reloaded, and was told again that a
  // payment was already under review. Ask the server once on mount, without
  // blocking, and let the answer replace the cache as soon as it lands.
  useEffect(() => {
    if (!userId || revalidatedRef.current) return;
    void refresh({ blocking: false });
  }, [refresh, userId]);

  useEffect(() => {
    if (!state.ready) return undefined;
    const refreshAt = subscriptionRefreshAt(state);
    if (refreshAt === null) return undefined;
    let timer = 0;
    let cancelled = false;
    const schedule = () => {
      if (cancelled) return;
      const remaining = refreshAt - Date.now();
      if (remaining <= 0) {
        void refresh({ blocking: true });
        return;
      }
      timer = window.setTimeout(schedule, Math.min(remaining, MAX_TIMER_DELAY));
    };
    schedule();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refresh, state]);

  // Polled for every signed-in reader, not only for one who currently has
  // access. Keep fast 30s polling while a reader is waiting for payment
  // approval or has no active access; once access is active and steady, back
  // off to 5 minutes while still revalidating on tab focus and exact expiry.
  const polls = Boolean(state.ready && !directAccess && !accessExempt);
  const pollIntervalMs = (!accessAllowed || pendingManual)
    ? ACTIVE_WATCH_POLL_INTERVAL_MS
    : STEADY_POLL_INTERVAL_MS;
  useEffect(() => {
    if (!polls) return undefined;
    const refreshIfVisible = () => {
      if (document.visibilityState !== "hidden") void refresh({ blocking: false });
    };
    const timer = window.setInterval(refreshIfVisible, pollIntervalMs);
    window.addEventListener("focus", refreshIfVisible);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshIfVisible);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [pollIntervalMs, polls, refresh]);

  const freeAccessV1Enabled = state.freeAccessV1Enabled === true;
  const accessTier = state.accessTier || (accessAllowed ? "paid" : "free");
  const isFreeTier = freeAccessV1Enabled && !accessAllowed;

  const value = useMemo(() => ({
    ...state,
    directAccess,
    accessExempt,
    accessAllowed: Boolean(state.subscription?.access_allowed || directAccess),
    freeAccessV1Enabled,
    accessTier,
    isFreeTier,
    manualPaymentReview: manualPaymentReview(state.subscription),
    pendingManualPayment: hasPendingManualPayment(state.subscription),
    canAccessNow: () => {
      if (accessExempt) return true;
      if (directAccess) return true;
      if (!state.subscription?.access_allowed) return false;
      const refreshAt = subscriptionRefreshAt(state);
      if (["trialing", "active", "grace"].includes(state.subscription.status)) {
        return refreshAt !== null && Date.now() < refreshAt;
      }
      return true;
    },
    refresh,
    setAuthoritativeSubscription: (subscription) => commit(subscription)
  }), [accessExempt, accessTier, commit, directAccess, freeAccessV1Enabled, isFreeTier, refresh, state]);

  return <SubscriptionSessionContext.Provider value={value}>{children}</SubscriptionSessionContext.Provider>;
}

export function useSubscriptionSession() {
  const context = useContext(SubscriptionSessionContext);
  if (!context) throw new Error("useSubscriptionSession must be used within a SubscriptionSessionProvider");
  return context;
}
