import { useEffect, useId, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CheckCheck, ChevronRight } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { SkeletonAvatar, SkeletonText } from "../ui/index.jsx";
import { Icon } from "../../lib/icons.jsx";
import { formatDateTime, formatNumber } from "../../lib/i18n.js";
import { usePresence } from "../../lib/motion.js";
import { notificationPresentation } from "../../lib/notificationPresentation.js";
import { useNotificationAction, useNotificationInbox } from "./NotificationInboxProvider.jsx";
import "./notification-bell.css";

export function NotificationBell({ open, onOpenChange }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const id = useId();
  const wrap = useRef(null);
  const bell = useRef(null);
  const presence = usePresence(open, 150);
  const { inbox, feed, unread, busy, arrived, arrivalCount, act } = useNotificationInbox("all", open);
  const action = useNotificationAction(act);

  useEffect(() => {
    if (!open) return undefined;
    const closeOutside = (event) => { if (!wrap.current?.contains(event.target)) onOpenChange(false); };
    const escape = (event) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      onOpenChange(false);
      if (wrap.current?.contains(document.activeElement)) bell.current?.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [onOpenChange, open]);

  async function openItem(item) {
    const result = await action.perform(item, { open: true });
    if (result?.route) {
      onOpenChange(false);
      navigate(result.route);
    }
  }

  const count = formatNumber(unread, {}, locale);
  const canMarkAll = unread > 0 || Boolean(feed.items?.some((item) => !item.read_at));
  const marked = action.status === "notifications.allRead" && !canMarkAll;
  const recent = feed.items?.slice(0, 6);
  return (
    <div className="notifications-menu-wrap" ref={wrap}>
      <button className="icon-btn notification-bell" type="button" ref={bell}
        onClick={() => onOpenChange(!open)} aria-expanded={open}
        aria-controls={presence.mounted ? id : undefined}
        aria-label={unread ? `${t("common.notifications")} · ${t("notifications.unreadCount", { count })}` : t("common.notifications")}
      >
        <Bell key={arrived} className={arrived ? "notification-bell-arrived" : undefined} size={20} aria-hidden="true" />
        {unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? `${formatNumber(99, {}, locale)}+` : count}</span>}
      </button>
      <span className="visually-hidden" role="status">{arrived ? t("notifications.arrived", { count: formatNumber(arrivalCount, {}, locale) }) : ""}</span>
      {presence.mounted && (
        <section className={`notifications-dropdown${presence.closing ? " is-closing" : ""}`} id={id} aria-label={t("common.notifications")} inert={presence.closing ? "" : undefined} aria-hidden={presence.closing || undefined}>
          <header className="notifications-header notification-panel-heading">
            <h3>{t("common.notifications")}</h3>
            <button className="notification-mark-all" type="button" aria-disabled={Boolean(busy) || !canMarkAll} aria-busy={busy === "all"}
              onClick={() => { if (!busy && canMarkAll) void action.perform(); }}>
              <CheckCheck size={16} aria-hidden="true" />
              <span>{t(marked ? "notifications.allRead" : busy === "all" ? "notifications.marking" : "common.markAllRead")}</span>
            </button>
          </header>
          <span className="visually-hidden" role="status">{action.status ? t(action.status) : ""}</span>
          {(action.error || feed.error) && <div className="notification-panel-error" role="status">
            <span>{t(action.error || feed.error)}</span>
            {feed.error && <button className="text-link" type="button" onClick={() => { void inbox.load("all", { force: true }); }}>{t("common.tryAgain")}</button>}
          </div>}
          <div className="notifications-list" aria-busy={feed.items === null && !feed.error || undefined}>
            {feed.items === null && !feed.error ? <div className="notifications-loading" aria-label={t("common.loading")}>
              {Array.from({ length: 3 }, (_, index) => <div className="notifications-loading-row" key={index}><SkeletonAvatar /><SkeletonText lines={2} /></div>)}
            </div> : recent?.length ? recent.map((item) => {
              const presentation = notificationPresentation(item.category);
              const viewable = !item.read_at || item.has_target;
              return <button key={item.id} className={`notification-item notification-item--${presentation.tone} ${item.read_at ? "read" : "unread"}`} type="button"
                aria-disabled={Boolean(busy) || !viewable} aria-busy={busy === item.id} onClick={() => { if (!busy && viewable) void openItem(item); }}>
                <span className="notification-item-icon" aria-hidden="true"><Icon name={presentation.icon} size={17} /></span>
                <span className="notification-item-copy">
                  <span className="notification-item-heading"><strong dir="auto">{item.title}</strong><i className="notification-status-dot" aria-hidden="true" /></span>
                  {item.body && <small dir="auto">{item.body}</small>}
                  <span className="notification-item-meta">
                    <span>{t(presentation.labelKey)}</span>
                    <time dateTime={item.created_at}>{formatDateTime(item.created_at, { dateStyle: undefined, timeStyle: "short" })}</time>
                    {!item.read_at && <span className="visually-hidden">{t("notifications.unread")}</span>}
                  </span>
                </span>
              </button>;
            }) : !feed.error && <div className="notifications-empty">
              <Bell size={23} aria-hidden="true" />
              <p>{t("common.noNotifications")}</p>
            </div>}
          </div>
          <footer className="notifications-header notification-panel-footer">
            <Link className="text-link" to="/notifications" onClick={() => onOpenChange(false)}>
              {t("common.viewAllNotifications")}<ChevronRight size={16} aria-hidden="true" />
            </Link>
          </footer>
        </section>
      )}
    </div>
  );
}
