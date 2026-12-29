import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { createNotificationInbox, notificationActionMessage } from "../../lib/notificationInbox.js";

const InboxContext = createContext(null);
const SYNC_CHANNEL = "lock-in:notifications";

export function NotificationInboxProvider({ children, userId }) {
  // Rotate feeds and unread state when a session is reverified or replaced.
  // The route subtree keeps its component state during that handoff.
  const inbox = useMemo(createNotificationInbox, [userId]);
  const channel = useRef(null);

  useEffect(() => {
    let refreshOnResume = false;
    let active = true;
    if (userId && typeof window.BroadcastChannel === "function") {
      channel.current = new window.BroadcastChannel(`${SYNC_CHANNEL}:${userId}`);
      // The other tab still fetches its own authorized data.
      channel.current.onmessage = () => {
        refreshOnResume = true;
        resume();
      };
    }

    let warmIdleId = null;
    function cancelWarm() {
      if (warmIdleId == null) return;
      if (typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(warmIdleId);
      else window.clearTimeout(warmIdleId);
      warmIdleId = null;
    }

    function resume(force = false) {
      if (!userId || !active || document.visibilityState !== "visible" || !navigator.onLine) return;
      const refresh = inbox.checkSummary({ force: force || refreshOnResume });
      refreshOnResume = false;
      // Warm the bell's shared feed once the browser is idle so boot-time
      // dashboard requests are not competing with the full notification list.
      void refresh.then(() => {
        if (!active || document.visibilityState !== "visible" || !navigator.onLine) return;
        cancelWarm();
        const runWarm = () => {
          warmIdleId = null;
          if (active && document.visibilityState === "visible" && navigator.onLine) {
            void inbox.load("all");
          }
        };
        warmIdleId = typeof window.requestIdleCallback === "function"
          ? window.requestIdleCallback(runWarm, { timeout: 3500 })
          : window.setTimeout(runWarm, 1800);
      });
    }

    const onResume = () => resume();
    const onOnline = () => resume(true);
    onResume();
    const timer = window.setInterval(onResume, 45_000);
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onOnline);
    return () => {
      active = false;
      cancelWarm();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("online", onOnline);
      channel.current?.close();
      channel.current = null;
      inbox.stop();
    };
  }, [inbox, userId]);

  const act = useCallback(async (item, options) => {
    if (!userId) return null;
    const result = await inbox.act(item, options);
    if (result && result.status !== "error") channel.current?.postMessage("changed");
    return result;
  }, [inbox, userId]);

  const contextValue = useMemo(
    () => ({ inbox, act, enabled: Boolean(userId) }),
    [inbox, act, userId]
  );

  return <InboxContext.Provider value={contextValue}>{children}</InboxContext.Provider>;
}

export function useNotificationInbox(mode, active = true) {
  const { inbox, act, enabled } = useContext(InboxContext);
  const snapshot = useSyncExternalStore(inbox.subscribe, inbox.getSnapshot);
  useEffect(() => enabled && active ? inbox.watch(mode) : undefined, [active, enabled, inbox, mode]);
  return { ...snapshot, feed: snapshot.feeds[mode], inbox, act };
}

export function useNotificationAction(act) {
  const location = useLocation();
  const active = useRef(false);
  const route = useRef(location.key);
  const [feedback, setFeedback] = useState({ error: "", status: "" });
  route.current = location.key;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function perform(item = null, options = {}) {
    const start = route.current;
    setFeedback({ error: "", status: "" });
    const result = await act(item, options);
    if (!result || !active.current || start !== route.current) return null;
    setFeedback({
      error: notificationActionMessage(result, !item),
      status: result.status === "read" ? (item ? "notifications.readSuccess" : "notifications.allRead") : ""
    });
    return result;
  }

  return { ...feedback, perform };
}
