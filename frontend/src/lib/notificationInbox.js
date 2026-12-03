import { motivationApi } from "../api/motivation.js";
import { isApiError } from "../api/client.js";
import { isKnownNotificationRoute } from "./notificationRoutes.js";

const FEEDS = ["all", "unread"];
const RESUME_INTERVAL = 8_000;

function emptyFeed() {
  return { items: null, cursor: null, pages: 0, loading: false, adding: false, stale: true, error: "" };
}

function mergeItems(current, incoming) {
  return [...new Map([...current, ...incoming].map((item) => [item.id, item])).values()];
}

export function createNotificationInbox(api = motivationApi) {
  let state = { unread: 0, arrived: 0, arrivalCount: 0, busy: null, feeds: { all: emptyFeed(), unread: emptyFeed() } };
  let revision = null;
  let checkedAt = -Infinity;
  let summary = null;
  let pendingAction = null;
  const pendingFeeds = new Map();
  const watchers = new Map();
  const listeners = new Set();

  function publish(patch) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
  }

  function updateFeed(mode, patch) {
    publish({ feeds: { ...state.feeds, [mode]: { ...state.feeds[mode], ...patch } } });
  }

  function invalidateFeeds() {
    publish({ feeds: {
      all: { ...state.feeds.all, stale: true },
      unread: { ...state.feeds.unread, stale: true }
    } });
  }

  function load(mode, { force = false, append = false } = {}) {
    if (pendingAction) return Promise.resolve();
    if (pendingFeeds.has(mode)) return pendingFeeds.get(mode).promise;
    const previous = state.feeds[mode];
    if (append ? !previous.cursor : !force && !previous.stale) return Promise.resolve();

    const controller = new globalThis.AbortController();
    const job = { controller, promise: null };
    pendingFeeds.set(mode, job);
    updateFeed(mode, { loading: !append, adding: append, error: "", stale: false });

    job.promise = (async () => {
      let items = append ? previous.items : [];
      let cursor = append ? previous.cursor : null;
      let pages = append ? previous.pages : 0;
      const requested = new Set();
      try {
        // Refresh the already loaded depth when the server revision changes so
        // a mid-scroll update doesn't collapse the inbox back to one page.
        do {
          requested.add(cursor);
          const result = await api.listNotifications({ cursor, unreadOnly: mode === "unread", signal: controller.signal });
          if (controller.signal.aborted) return;
          items = mergeItems(items, result.results);
          pages += 1;
          cursor = requested.has(result.nextCursor) ? null : result.nextCursor;
        } while (cursor && !append && pages < previous.pages);

        updateFeed(mode, { items, cursor, pages });
      } catch {
        if (!controller.signal.aborted) updateFeed(mode, { error: append ? "notifications.loadMoreError" : "notifications.feedError", stale: true });
      } finally {
        if (pendingFeeds.get(mode) === job) {
          pendingFeeds.delete(mode);
          updateFeed(mode, { loading: false, adding: false });
          if (!state.feeds[mode].error && state.feeds[mode].stale && watchers.get(mode)) void load(mode);
        }
      }
    })();
    return job.promise;
  }

  function checkSummary({ force = false, reconcile = false } = {}) {
    if (pendingAction) return Promise.resolve();
    if (summary) return summary.promise;
    if (!force && Date.now() - checkedAt < RESUME_INTERVAL) return Promise.resolve();

    const controller = new globalThis.AbortController();
    const job = { controller, promise: null };
    const lastRevision = revision;
    summary = job;
    checkedAt = Date.now();

    job.promise = (async () => {
      try {
        const result = await api.notificationSummary(controller.signal);
        if (controller.signal.aborted) return;
        const unread = Math.max(0, Number(result.unread_count) || 0);
        const increase = unread > state.unread;
        const nextRevision = result.revision ?? 0;
        const changed = lastRevision !== nextRevision;
        const countChanged = unread !== state.unread;
        const extraChanges = lastRevision !== null && nextRevision > lastRevision + 1;
        const refresh = reconcile ? countChanged || extraChanges : lastRevision !== null && (changed || countChanged);
        revision = nextRevision;
        const arrival = lastRevision !== null && increase && (!reconcile || extraChanges);
        if (countChanged) publish({ unread, ...(arrival ? { arrived: state.arrived + 1, arrivalCount: unread } : {}) });
        if (refresh) {
          invalidateFeeds();
          for (const mode of FEEDS) if (watchers.get(mode)) void load(mode);
        }
      } catch {
        // Keep the last known unread badge while disconnected.
      } finally {
        if (summary === job) summary = null;
      }
    })();
    return job.promise;
  }

  function cancelReads() {
    summary?.controller.abort();
    summary = null;
    if (!pendingFeeds.size) return;
    for (const { controller } of pendingFeeds.values()) controller.abort();
    pendingFeeds.clear();
    publish({ feeds: {
      all: { ...state.feeds.all, loading: false, adding: false, stale: state.feeds.all.stale || state.feeds.all.loading },
      unread: { ...state.feeds.unread, loading: false, adding: false, stale: state.feeds.unread.stale || state.feeds.unread.loading }
    } });
  }

  async function act(item = null, { open = false } = {}) {
    if (pendingAction) return null;
    if (item && !open && item.read_at) return null;
    const action = { id: item?.id ?? "all" };
    pendingAction = action;
    cancelReads();
    const previous = state;
    const readAt = new Date().toISOString();
    const mark = (feed) => ({
      ...feed,
      items: feed.items?.map((row) => (!item || row.id === item.id) && !row.read_at ? { ...row, read_at: readAt } : row) ?? null
    });
    publish({
      busy: action.id,
      unread: item ? Math.max(0, previous.unread - (item.read_at ? 0 : 1)) : 0,
      feeds: { all: mark(previous.feeds.all), unread: mark(previous.feeds.unread) }
    });

    let outcome;
    try {
      if (!item) {
        await api.markAllNotificationsRead();
        outcome = { status: "read" };
      } else if (open && item.has_target) {
        const result = await api.openNotification(item.id);
        outcome = isKnownNotificationRoute(result.route)
          ? { status: "open", route: result.route }
          : { status: "unknown" };
      } else {
        await api.markNotificationRead(item.id);
        outcome = { status: "read" };
      }
    } catch (error) {
      outcome = { status: open && isApiError(error) && error.status === 410 ? "gone" : "error" };
    }

    if (pendingAction !== action) return null;
    pendingAction = null;
    if (outcome.status !== "error") {
      // The open endpoint acknowledges the notification even if the target has
      // disappeared. Remove acknowledged rows from the unread view on commit.
      const unread = state.feeds.unread;
      publish({ busy: null, feeds: { ...state.feeds, unread: {
        ...unread,
        items: item ? unread.items?.filter((row) => !row.read_at) ?? null : [],
        cursor: item ? unread.cursor : null,
        pages: item ? unread.pages : 0,
        stale: Boolean(item && unread.cursor) || (Boolean(item) && unread.stale),
        error: item ? unread.error : ""
      } } });
    } else {
      publish({ unread: previous.unread, feeds: previous.feeds, busy: null });
    }
    for (const mode of FEEDS) if (watchers.get(mode)) void load(mode);
    void checkSummary({ force: true, reconcile: outcome.status !== "error" });
    return outcome;
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    watch(mode) {
      watchers.set(mode, (watchers.get(mode) || 0) + 1);
      void load(mode);
      return () => { watchers.set(mode, (watchers.get(mode) || 1) - 1); };
    },
    load,
    checkSummary,
    act,
    stop() {
      pendingAction = null;
      checkedAt = -Infinity;
      cancelReads();
      if (state.busy) {
        publish({ busy: null });
        invalidateFeeds();
      }
    }
  };
}

export function notificationActionMessage(result, all = false) {
  if (result?.status === "unknown") return "notifications.unknownRoute";
  if (result?.status === "gone") return "notifications.targetGone";
  if (result?.status === "error") return all ? "notifications.markAllError" : "notifications.openError";
  return "";
}
