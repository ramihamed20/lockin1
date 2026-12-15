import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { Bell, CheckCheck, ChevronRight } from "lucide-react";
import { useI18n } from "../I18nProvider.jsx";
import { SkeletonAvatar, SkeletonText } from "../ui/index.jsx";
import { Icon } from "../../lib/icons.jsx";
import { formatDateTime, formatNumber } from "../../lib/i18n.js";
import { mergeRefs, usePresence } from "../../lib/motion.js";
import { cssVars } from "../../lib/utils.js";
import { notificationPresentation } from "../../lib/notificationPresentation.js";
import { useNotificationAction, useNotificationInbox } from "./NotificationInboxProvider.jsx";
import "./notification-bell.css";

const FOCUSABLE_SELECTOR = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

export function NotificationBell({ open, onOpenChange }) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const id = useId();
  const wrap = useRef(null);
  const bell = useRef(null);
  const panelRef = useRef(null);
  const positionFrameRef = useRef(0);
  const [position, setPosition] = useState({ left: 12, top: 64, origin: 24, bellLeft: 0, bellTop: 0, bellRight: 0, bellBottom: 0 });
  const presence = usePresence(open, 300);
  const { inbox, feed, unread, busy, arrived, arrivalCount, act } = useNotificationInbox("all", open);
  const action = useNotificationAction(act);

  const updatePosition = useCallback(() => {
    const trigger = bell.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const rect = trigger.getBoundingClientRect();
    const isRtl = document.documentElement.dir === "rtl";
    const width = panel.offsetWidth;
    const left = Math.round(Math.max(12, Math.min(isRtl ? rect.left : rect.right - width, window.innerWidth - width - 12)));
    const top = Math.round(Math.max(12, rect.bottom + 6));
    const origin = Math.round(Math.max(12, Math.min(width - 12, rect.left + rect.width / 2 - left)));
    const next = { left, top, origin, bellLeft: Math.floor(rect.left), bellTop: Math.floor(rect.top), bellRight: Math.ceil(rect.right), bellBottom: Math.ceil(rect.bottom) };
    setPosition(current => Object.keys(next).every(key => current[key] === next[key]) ? current : next);
  }, []);

  useLayoutEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const scheduleReposition = () => {
      if (positionFrameRef.current) return;
      positionFrameRef.current = window.requestAnimationFrame(() => {
        positionFrameRef.current = 0;
        updatePosition();
      });
    };
    window.addEventListener("resize", scheduleReposition, { passive: true });
    window.addEventListener("scroll", scheduleReposition, { capture: true, passive: true });
    return () => {
      window.cancelAnimationFrame(positionFrameRef.current);
      positionFrameRef.current = 0;
      window.removeEventListener("resize", scheduleReposition);
      window.removeEventListener("scroll", scheduleReposition, true);
    };
  }, [open, updatePosition, locale]);

  useEffect(() => {
    if (!open) return undefined;
    const focusTimer = window.setTimeout(() => {
      panelRef.current?.focus({ preventScroll: true });
    }, 0);
    const handleKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onOpenChange(false);
        if (wrap.current?.contains(document.activeElement) || panelRef.current?.contains(document.activeElement)) {
          bell.current?.focus({ preventScroll: true });
        }
        return;
      }
      if (event.key === "Tab" && panelRef.current) {
        const focusable = Array.from(panelRef.current.querySelectorAll(FOCUSABLE_SELECTOR));
        if (!focusable.length) {
          event.preventDefault();
          panelRef.current.focus({ preventScroll: true });
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", handleKeyDown);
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

  const panelContent = presence.mounted ? (
    <>
      <div className={`notifications-backdrop-shade${presence.closing ? " is-closing" : ""}`} aria-hidden="true" />
      <div
        className={`notifications-backdrop${presence.closing ? " is-closing" : ""}`}
        aria-hidden="true"
        style={cssVars({
          "--notification-bell-left": `${position.bellLeft}px`,
          "--notification-bell-top": `${position.bellTop}px`,
          "--notification-bell-right": `${position.bellRight}px`,
          "--notification-bell-bottom": `${position.bellBottom}px`
        })}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          if (open) onOpenChange(false);
        }}
      />
      <section
        ref={mergeRefs(panelRef, presence.ref)}
        className={`notifications-dropdown${presence.closing ? " is-closing" : ""}`}
        id={id}
        data-motion6-overlay="notifications"
        dir={locale === "ar" ? "rtl" : "ltr"}
        lang={locale}
        role="dialog"
        aria-modal="true"
        aria-label={t("common.notifications")}
        tabIndex={-1}
        style={cssVars({
          "--notifications-panel-left": `${position.left}px`,
          "--notifications-panel-top": `${position.top}px`,
          "--notifications-origin-x": `${position.origin}px`
        })}
        inert={presence.closing ? "" : undefined}
        aria-hidden={presence.closing || undefined}
      >
        <header className="notifications-header notification-panel-heading">
          <div className="notification-panel-title">
            <h3>{t("common.notifications")}</h3>
            {unread > 0 && (
              <span className="notification-panel-badge" aria-hidden="true">
                {unread > 99 ? `${formatNumber(99, {}, locale)}+` : count}
              </span>
            )}
          </div>
          <button
            className="notification-mark-all"
            type="button"
            aria-disabled={Boolean(busy) || !canMarkAll}
            aria-busy={busy === "all"}
            onClick={() => { if (!busy && canMarkAll) void action.perform(); }}
          >
            <CheckCheck size={15} aria-hidden="true" />
            <span>{t(marked ? "notifications.allRead" : busy === "all" ? "notifications.marking" : "common.markAllRead")}</span>
          </button>
        </header>
        <span className="visually-hidden" role="status">{action.status ? t(action.status) : ""}</span>
        {(action.error || feed.error) && (
          <div className="notification-panel-error" role="status">
            <span>{t(action.error || feed.error)}</span>
            {feed.error && (
              <button className="text-link" type="button" onClick={() => { void inbox.load("all", { force: true }); }}>
                {t("common.tryAgain")}
              </button>
            )}
          </div>
        )}
        <div className="notifications-list" aria-busy={feed.items === null && !feed.error || undefined}>
          {feed.items === null && !feed.error ? (
            <div className="notifications-loading" aria-label={t("common.loading")}>
              {Array.from({ length: 3 }, (_, index) => (
                <div className="notifications-loading-row" key={index}>
                  <SkeletonAvatar />
                  <SkeletonText lines={2} />
                </div>
              ))}
            </div>
          ) : recent?.length ? recent.map((item, index) => {
            const presentation = notificationPresentation(item.category);
            const viewable = !item.read_at || item.has_target;
            return (
              <button
                key={item.id}
                className={`notification-item notification-item--${presentation.tone} ${item.read_at ? "read" : "unread"}`}
                type="button"
                style={cssVars({ "--notification-enter-delay": `${70 + index * 35}ms` })}
                aria-disabled={Boolean(busy) || !viewable}
                aria-busy={busy === item.id}
                onClick={() => { if (!busy && viewable) void openItem(item); }}
              >
                <span className="notification-item-icon" aria-hidden="true"><Icon name={presentation.icon} size={17} /></span>
                <span className="notification-item-copy">
                  <span className="notification-item-heading">
                    <strong dir="auto">{item.title}</strong>
                    <i className="notification-status-dot" aria-hidden="true" />
                  </span>
                  {item.body && <small dir="auto">{item.body}</small>}
                  <span className="notification-item-meta">
                    <span className="notification-item-category">{t(presentation.labelKey)}</span>
                    <span className="notification-item-sep" aria-hidden="true">·</span>
                    <time dateTime={item.created_at}>{formatDateTime(item.created_at, { dateStyle: undefined, timeStyle: "short" }, locale)}</time>
                    {!item.read_at && <span className="visually-hidden">{t("notifications.unread")}</span>}
                  </span>
                </span>
              </button>
            );
          }) : !feed.error && (
            <div className="notifications-empty">
              <span className="notifications-empty-icon" aria-hidden="true"><Bell size={22} /></span>
              <p>{t("common.noNotifications")}</p>
            </div>
          )}
        </div>
        <footer className="notifications-header notification-panel-footer">
          <Link className="notification-view-all" to="/notifications" onClick={() => onOpenChange(false)}>
            <span>{t("common.viewAllNotifications")}</span>
            <ChevronRight size={16} aria-hidden="true" />
          </Link>
        </footer>
      </section>
    </>
  ) : null;

  return (
    <div className="notifications-menu-wrap" ref={wrap}>
      <button
        className="icon-btn notification-bell"
        type="button"
        ref={bell}
        onClick={() => onOpenChange(!open)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={presence.mounted ? id : undefined}
        aria-label={unread ? `${t("common.notifications")} · ${t("notifications.unreadCount", { count })}` : t("common.notifications")}
      >
        <Bell key={arrived} className={arrived ? "notification-bell-arrived" : undefined} size={20} aria-hidden="true" />
        {unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? `${formatNumber(99, {}, locale)}+` : count}</span>}
      </button>
      <span className="visually-hidden" role="status">{arrived ? t("notifications.arrived", { count: formatNumber(arrivalCount, {}, locale) }) : ""}</span>
      {typeof document !== "undefined" && panelContent ? createPortal(panelContent, document.body) : null}
    </div>
  );
}
