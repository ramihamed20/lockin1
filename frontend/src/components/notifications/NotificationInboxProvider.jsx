import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { createNotificationInbox, notificationActionMessage } from "../../lib/notificationInbox.js";

const InboxContext = createContext(null);
const SYNC_CHANNEL = "lock-in:notifications";

export function NotificationInboxProvider({ children, userId }) {
  const [inbox] = useState(createNotificationInbox);
  const channel = useRef(null);

  useEffect(() => {
    let refreshOnResume = false;
    if (userId && typeof window.BroadcastChannel === "function") {
      channel.current = new window.BroadcastChannel(`${SYNC_CHANNEL}:${userId}`);
      // The other tab still fetches its own authorized data.
      channel.current.onmessage = () => {
        refreshOnResume = true;
        resume();
      };
    }

    function resume(force = false) {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      void inbox.checkSummary({ force: force || refreshOnResume });
      refreshOnResume = false;
    }

    const onResume = () => resume();
    const onOnline = () => resume(true);
    onResume();
    const timer = window.setInterval(onResume, 45_000);
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("online", onOnline);
    return () => {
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
    const result = await inbox.act(item, options);
    if (result && result.status !== "error") channel.current?.postMessage("changed");
    return result;
  }, [inbox]);

  const value = useMemo(() => ({ inbox, act }), [act, inbox]);

  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useNotificationInbox(mode, active = true) {
  const { inbox, act } = useContext(InboxContext);
  const snapshot = useSyncExternalStore(inbox.subscribe, inbox.getSnapshot);
  useEffect(() => active ? inbox.watch(mode) : undefined, [active, inbox, mode]);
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
