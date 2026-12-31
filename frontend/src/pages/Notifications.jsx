import "../styles/route-notifications.css";
import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, Check, CheckCheck, ChevronRight, Settings } from "lucide-react";
import { notificationPresentation } from "../lib/notificationPresentation.js";
import { Icon } from "../lib/icons.jsx";
import { LoadingPanel, Page, Tab, TabList } from "../components/ui/index.jsx";
import { formatDateTime, formatNumber } from "../lib/i18n.js";
import { useMediaQuery } from "../hooks/useMediaQuery.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { useNotificationAction, useNotificationInbox } from "../components/notifications/NotificationInboxProvider.jsx";
import "./notifications-inbox.css";

function temporalBucket(isoDate) {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "earlier";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays <= 0) return "today";
  if (diffDays === 1) return "yesterday";
  return "earlier";
}

function bucketLabel(bucket, isAr) {
  if (bucket === "today") return isAr ? "اليوم" : "Today";
  if (bucket === "yesterday") return isAr ? "أمس" : "Yesterday";
  return isAr ? "سابقًا" : "Earlier";
}

export default function Notifications() {
  const { t, locale } = useI18n();
  const isAr = locale === "ar";
  const navigate = useNavigate();
  const [mode, setMode] = useState("all");
  const [limits, setLimits] = useState({ all: 8, unread: 8 });
  const card = useRef(null);
  const { inbox, feed, unread, busy, act } = useNotificationInbox(mode);
  const action = useNotificationAction(act);
  const compact = useMediaQuery("(max-width: 639px)");
  const limit = compact ? limits[mode] : Infinity;

  const groups = useMemo(() => {
    const ordered = { today: [], yesterday: [], earlier: [] };
    (feed.items || []).slice(0, limit).forEach((item, index) => {
      const key = temporalBucket(item.created_at);
      ordered[key].push({ item, index });
    });
    return ["today", "yesterday", "earlier"]
      .filter((key) => ordered[key].length > 0)
      .map((key) => [key, bucketLabel(key, isAr), ordered[key]]);
  }, [feed.items, isAr, limit]);

  function refresh() {
    void inbox.load(mode, { force: true });
    void inbox.checkSummary({ force: true });
  }

  async function handleItem(item, open) {
    const focused = document.activeElement;
    const row = focused?.closest(".notification-feed-row");
    const openButton = row?.querySelector("button.notification-row");
    const result = await action.perform(item, { open });
    if (!result) return;
    if (result.route) {
      navigate(result.route);
    } else if (row && result.status !== "error") {
      window.requestAnimationFrame(() => {
        if (focused?.isConnected || document.activeElement !== document.body) return;
        const control = openButton?.isConnected ? openButton : card.current?.querySelector("[role='tab'][aria-selected='true']");
        if (control instanceof HTMLElement) control.focus({ preventScroll: true });
      });
    }
  }

  const count = formatNumber(unread, {}, locale);
  const canMarkAll = unread > 0 || Boolean(feed.items?.some((item) => !item.read_at));
  const revealMore = Boolean(feed.items && feed.items.length > limit);

  async function showMore() {
    if (revealMore) {
      setLimits((current) => ({ ...current, [mode]: current[mode] + 8 }));
    } else if (feed.cursor) {
      await inbox.load(mode, { append: true });
      if (compact) setLimits((current) => ({ ...current, [mode]: current[mode] + 8 }));
    }
  }

  if (mode === "all" && feed.items === null && !feed.error) return <Page width="reading" title={t("common.notifications")}><LoadingPanel variant="notifications" routePending /></Page>;

  return (
    <Page width="reading" title={t("common.notifications")}>
      <section className="notifications-inbox-card notifications-v2 notifications-inbox-refined notifications-017" ref={card}>
        <div className="notifications-v2-bar">
          <TabList className="notification-filter-actions" label={t("notifications.filterLabel")} value={mode} onChange={setMode}>
            <Tab value="all">{t("notifications.all")}</Tab>
            <Tab value="unread">{unread ? t("notifications.unreadCount", { count }) : t("notifications.unread")}</Tab>
          </TabList>
          <div className="notifications-toolbar-actions">
            {canMarkAll && (
              <button
                className="notifications-v2-mark notification-mark-all"
                type="button"
                aria-disabled={Boolean(busy) || !canMarkAll}
                aria-busy={busy === "all"}
                onClick={() => { if (!busy && canMarkAll) void action.perform(); }}
              >
                <CheckCheck size={16} aria-hidden="true" />
                <span>{t(busy === "all" ? "notifications.marking" : "common.markAllRead")}</span>
              </button>
            )}
            <Link
              className="notifications-settings-link"
              to="/settings?section=notifications"
              aria-label={t("notifications.manage")}
            >
              <Settings size={17} aria-hidden="true" />
            </Link>
          </div>
        </div>

        <span className="visually-hidden" role="status">{action.status ? t(action.status) : ""}</span>
        {action.error && <p className="notification-panel-error" role="status">{t(action.error)}</p>}
        {feed.error && feed.error !== "notifications.loadMoreError" && (
          <div className="notification-panel-error" role="status">
            <span>{t(feed.error)}</span>
            <button className="text-link" type="button" onClick={refresh}>{t("common.tryAgain")}</button>
          </div>
        )}

        {feed.items === null && !feed.error ? (
          <LoadingPanel variant="list" />
        ) : feed.items?.length ? (
          <div className="notification-feed" key={mode}>
            {groups.map(([key, label, items]) => (
              <section className="notification-day" key={key} data-group={key}>
                <h2>{label}</h2>
                <ul>
                  {items.map(({ item, index }) => {
                    const presentation = notificationPresentation(item.category);
                    const read = Boolean(item.read_at);
                    const canOpen = item.has_target || !read;
                    return (
                      <li
                        key={item.id}
                        data-new-row={index < 6 || undefined}
                        data-unread={!read || undefined}
                        data-target={item.has_target || undefined}
                        className={`notification-feed-row notification-tone-${presentation.tone}`}
                      >
                        <button
                          className="notification-row"
                          type="button"
                          aria-disabled={Boolean(busy) || !canOpen}
                          aria-busy={busy === item.id}
                          onClick={() => { if (!busy && canOpen) void handleItem(item, true); }}
                        >
                          <span className="notification-category-icon" aria-hidden="true">
                            <Icon name={presentation.icon} size={20} />
                          </span>
                          <span className="notification-row-copy">
                            <span className="notification-row-meta-top">
                              <span className="notification-row-cat">{t(presentation.labelKey)}</span>
                              <time dateTime={item.created_at}>
                                {formatDateTime(item.created_at, { dateStyle: undefined, timeStyle: "short" }, locale)}
                              </time>
                            </span>
                            <strong dir="auto">{item.title}</strong>
                            {item.body && <span className="notification-row-body" dir="auto">{item.body}</span>}
                            {!read && <span className="visually-hidden">{t("notifications.unread")}</span>}
                          </span>
                          {item.has_target && <ChevronRight className="notification-row-arrow" size={17} aria-hidden="true" />}
                        </button>
                        <span className="notification-unread-dot notification-status-dot" aria-hidden="true" />
                        {item.has_target && (!read || busy === item.id) && (
                          <button
                            className="notification-mark-one"
                            type="button"
                            aria-label={t("notifications.markItemRead", { title: item.title })}
                            title={t("notifications.markRead")}
                            aria-disabled={Boolean(busy)}
                            onClick={() => { if (!busy) void handleItem(item, false); }}
                          >
                            <Check size={16} aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        ) : feed.items && (
          <div className="notifications-017-empty" data-testid="notifications-empty">
            <Bell size={34} className="notifications-017-empty-icon" aria-hidden="true" />
            <strong>{t(mode === "unread" ? "notifications.noUnreadTitle" : "notifications.emptyTitle")}</strong>
            <p>{t(mode === "unread" ? "notifications.noUnreadText" : "notifications.emptyText")}</p>
          </div>
        )}

        {feed.error === "notifications.loadMoreError" && (
          <p className="notification-panel-error" role="status">{t(feed.error)}</p>
        )}

        {(revealMore || feed.cursor) && (
          <button
            className="notifications-017-load-more notification-load-more"
            type="button"
            disabled={feed.adding || feed.loading || Boolean(busy)}
            aria-busy={feed.adding}
            onClick={() => { void showMore(); }}
          >
            {t(feed.adding ? "notifications.loadingMore" : revealMore ? "notifications.showMore" : "notifications.loadMore")}
          </button>
        )}
      </section>
    </Page>
  );
}
