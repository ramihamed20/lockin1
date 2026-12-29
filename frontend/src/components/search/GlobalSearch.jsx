import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { discoveryApi } from "../../api/learning.js";
import { COMPACT_SHELL_QUERY, navItems } from "../../lib/constants.js";
import { getFeatureForNavigationPath, isFeatureComingSoon } from "../../lib/featureAvailability.js";
import { mergeSearchResults, normalizeSearchText, searchActions } from "../../lib/globalSearch.js";
import { Icon } from "../../lib/icons.jsx";
import { hasOperationalCapability } from "../../lib/authz.js";
import { isStudioRoute, studioSearchResults } from "../../lib/studioAreas.js";
import { useI18n } from "../I18nProvider.jsx";
import { FreeAccessUpgradeModal } from "../subscription/FreeAccessUpgradeModal.jsx";

const TYPE_PRESENTATION = {
  subject: { icon: "book-open", label: "search.typeSubject" },
  topic: { icon: "layers", label: "search.typeTopic" },
  material: { icon: "file", label: "search.typeMaterial" },
  pdf: { icon: "file", label: "search.typePdf" },
  quiz: { icon: "list-checks", label: "search.typeQuiz" },
  question: { icon: "file-question", label: "search.typeQuestions" },
  review: { icon: "target", label: "search.typeReview" },
  studio: { icon: "settings", label: "search.typeStudio" },
  "studio-subject": { icon: "book-open", label: "search.typeStudioSubject" },
  "studio-student": { icon: "user", label: "search.typeStudent" },
  action: { icon: "user", label: "search.typeAction" },
  page: { icon: "arrow-up-right", label: "search.typePage" }
};

/** Every destination the palette can jump to. Upcoming features are left out:
 * a palette should only offer places that open. */
const PAGE_DESTINATIONS = [
  ...navItems,
  { path: "/notifications", label: "Notifications", labelKey: "nav.notifications", icon: "bell" },
  { path: "/achievements", label: "Achievements", labelKey: "nav.achievements", icon: "award" },
  { path: "/profile", label: "Profile", labelKey: "common.profile", icon: "user" },
  { path: "/settings", label: "Settings", labelKey: "nav.settings", icon: "settings" }
].filter((item) => !isFeatureComingSoon(getFeatureForNavigationPath(item.path)));

function HighlightMatch({ value, query }) {
  const text = String(value || "");
  const term = String(query || "").trim();
  if (!term) return text;
  const index = normalizeSearchText(text).indexOf(normalizeSearchText(term));
  if (index < 0) return text;
  // NFKC only normalises presentation forms; it does not change the length of
  // ordinary English or Arabic titles used by this product.
  const end = index + term.length;
  return <>{text.slice(0, index)}<mark>{text.slice(index, end)}</mark>{text.slice(end)}</>;
}

function resultPresentation(type) {
  return TYPE_PRESENTATION[type] || TYPE_PRESENTATION.topic;
}

/** Reusable global-search field and type-ahead result surface. */
export function GlobalSearch({ onOpenChange, operationsSession = null }) {
  const { t, locale } = useI18n();
  const [lockedResult, setLockedResult] = useState(null);
  const navigate = useNavigate();
  const location = useLocation();
  const inputId = useId();
  const listboxId = useId();
  const desktopInputRef = useRef(null);
  const mobileTriggerRef = useRef(null);
  const restoringFocus = useRef(false);
  const dialogInputRef = useRef(null);
  const mobileInputRef = useRef(null);
  const triggerRef = useRef(null);
  const desktopPanelRef = useRef(null);
  const requestAbortRef = useRef(null);
  const resultCacheRef = useRef(new Map());
  const [isCompact, setIsCompact] = useState(() => window.matchMedia(COMPACT_SHELL_QUERY).matches);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [serverResults, setServerResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  // In the Studio, the same search also jumps to Studio areas, subjects and
  // the student directory, so Ctrl/Cmd+K works as the operator quick switcher.
  const inStudio = isStudioRoute(location.pathname) && Boolean(operationsSession);
  const [studioSubjects, setStudioSubjects] = useState([]);
  const studioSubjectsRequestedRef = useRef(false);
  const actionResults = searchActions(query, [
    {
      type: "action",
      title: t("search.action.account"),
      subtitle: t("search.action.accountSubtitle"),
      destination: "/settings?section=account",
      keywords: ["account", "profile", "security", "email", "sessions", "الحساب", "الملف الشخصي", "الأمان", "البريد", "الجلسات"]
    },
    {
      type: "action",
      title: t("search.action.changeUsername"),
      subtitle: t("search.action.accountSubtitle"),
      destination: "/settings?section=account&focus=username",
      keywords: ["username", "user name", "change username", "edit username", "handle", "اسم المستخدم", "تغيير اسم المستخدم", "تعديل اسم المستخدم"]
    },
    {
      type: "action",
      title: t("search.action.changePassword"),
      subtitle: t("search.action.accountSubtitle"),
      destination: "/settings?section=account&focus=password",
      keywords: ["password", "change password", "reset password", "كلمة المرور", "تغيير كلمة المرور", "إعادة تعيين كلمة المرور"]
    }
  ]);
  const normalizedQuery = normalizeSearchText(query);
  // The palette half: with nothing typed it suggests where to go; typing a
  // page's name (in either language) jumps straight to it.
  const pageResults = useMemo(() => {
    if (inStudio) return [];
    const pages = PAGE_DESTINATIONS
      .filter((item) => item.path !== location.pathname)
      .map((item) => ({ type: "page", title: t(item.labelKey || item.label), subtitle: "", destination: item.path, icon: item.icon, keywords: [item.label] }));
    return normalizedQuery ? searchActions(query, pages).slice(0, 4) : pages.map(({ keywords: _keywords, ...page }) => page);
  }, [inStudio, location.pathname, normalizedQuery, query, t]);
  const results = useMemo(() => {
    const studio = inStudio ? studioSearchResults(query, operationsSession, studioSubjects) : [];
    return [...studio, ...pageResults, ...mergeSearchResults(query, [...actionResults, ...serverResults])].slice(0, 16);
  }, [actionResults, inStudio, operationsSession, pageResults, query, serverResults, studioSubjects]);

  const close = useCallback(({ restoreFocus = false } = {}) => {
    requestAbortRef.current?.abort();
    setOpen(false);
    setActiveIndex(-1);
    setError("");
    setQuery("");
    if (restoreFocus) {
      restoringFocus.current = true;
      (isCompact ? mobileTriggerRef : desktopInputRef).current?.focus({ preventScroll: true });
      restoringFocus.current = false;
    }
  }, [isCompact]);

  const focusActiveInput = useCallback(() => {
    window.requestAnimationFrame(() => {
      (isCompact ? mobileInputRef.current : (dialogInputRef.current || desktopInputRef.current))?.focus({ preventScroll: true });
    });
  }, [isCompact]);

  const openSearch = useCallback(() => {
    if (!restoringFocus.current) setOpen(true);
  }, []);

  useEffect(() => {
    if (open) focusActiveInput();
  }, [open, focusActiveInput]);

  useEffect(() => onOpenChange?.(open), [onOpenChange, open]);

  useEffect(() => {
    const media = window.matchMedia(COMPACT_SHELL_QUERY);
    const update = () => setIsCompact(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    close();
    // A route change must always dismiss the panel, without returning focus to
    // an input that is now behind the new page.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- location is intentional here
  }, [location.pathname]);

  useEffect(() => () => requestAbortRef.current?.abort(), []);

  useEffect(() => {
    if (!open || !inStudio || studioSubjectsRequestedRef.current) return;
    if (!hasOperationalCapability(operationsSession, "content.view")) return;
    studioSubjectsRequestedRef.current = true;
    // Loaded on first use and kept: the subject list is small and complete.
    import("../../api/adminControl.js")
      .then(({ adminControlApi }) => adminControlApi.contentSubjects({}))
      .then((payload) => setStudioSubjects(Array.isArray(payload?.results) ? payload.results : []))
      .catch(() => { studioSubjectsRequestedRef.current = false; });
  }, [inStudio, open, operationsSession]);

  useEffect(() => {
    if (!open || !normalizedQuery) {
      setServerResults([]);
      setLoading(false);
      return undefined;
    }
    const cached = resultCacheRef.current.get(normalizedQuery);
    if (cached) {
      setServerResults(cached);
      setLoading(false);
      return undefined;
    }

    const controller = new globalThis.AbortController();
    requestAbortRef.current?.abort();
    requestAbortRef.current = controller;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(() => {
      discoveryApi.search({ query, limit: 12, signal: controller.signal })
        .then((payload) => {
          if (controller.signal.aborted) return;
          const next = Array.isArray(payload.results) ? payload.results : [];
          resultCacheRef.current.set(normalizedQuery, next);
          setServerResults(next);
        })
        .catch((requestError) => {
          if (controller.signal.aborted) return;
          setServerResults([]);
          setError(requestError?.message || t("search.loadError"));
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 90);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [normalizedQuery, open, query, t]);

  useEffect(() => {
    setActiveIndex(open && results.length ? 0 : -1);
  }, [normalizedQuery, open, results.length]);

  useEffect(() => {
    if (open && activeIndex >= 0) {
      document.getElementById(inputId + "-result-" + activeIndex)?.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, inputId, open]);

  useEffect(() => {
    if (!open || isCompact) return undefined;
    const handlePointerDown = (event) => {
      if (triggerRef.current?.contains(event.target) || desktopPanelRef.current?.contains(event.target)) return;
      close();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [close, isCompact, open]);

  useEffect(() => {
    const handleShortcut = (event) => {
      const active = document.activeElement;
      const isEditable = active instanceof HTMLElement && (active.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        openSearch();
      } else if (event.key === "/" && !isEditable) {
        event.preventDefault();
        openSearch();
      }
    };
    document.addEventListener("keydown", handleShortcut);
    return () => document.removeEventListener("keydown", handleShortcut);
  }, [openSearch]);

  function chooseResult(result) {
    if (!result) return;
    if (result.is_locked) {
      close();
      setLockedResult(result);
      return;
    }
    if (!result.destination) return;
    close();
    navigate(result.destination);
  }

  function handleDialogKey(event) {
    if (event.key === "Tab") {
      const dialog = event.currentTarget.closest('[role="dialog"]');
      if (!dialog) return;
      const field = dialog.querySelector("input");
      const dismiss = dialog.querySelector(".icon-btn");
      event.preventDefault();
      (event.target === field ? dismiss : field)?.focus();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close({ restoreFocus: true });
      return;
    }
  }

  function handleKeyDown(event) {
    if (!open) {
      if (event.key === "Enter" || event.key === "ArrowDown") openSearch();
      return;
    }
    handleDialogKey(event);
    if (event.defaultPrevented || !results.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => current < 0 ? 0 : (current + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) => current <= 0 ? results.length - 1 : current - 1);
    } else if (event.key === "Enter" && activeIndex >= 0) {
      event.preventDefault();
      chooseResult(results[activeIndex]);
    }
  }

  const fieldProps = {
    type: "search",
    value: query,
    placeholder: t("shell.searchPlaceholder"),
    "aria-label": t("common.search"),
    "aria-expanded": open,
    "aria-controls": listboxId,
    "aria-activedescendant": activeIndex >= 0 ? `${inputId}-result-${activeIndex}` : undefined,
    role: "combobox",
    autoComplete: "off",
    onChange: (event) => { openSearch(); setQuery(event.target.value.slice(0, 120)); },
    onKeyDown: handleKeyDown
  };

  const status = !normalizedQuery
    ? results.length ? <p className="global-search-group" aria-hidden="true">{t("search.jumpTo")}</p> : <p className="global-search-hint">{t("search.typeToSearch")}</p>
    : loading && !results.length
      ? <p className="global-search-hint" role="status">{t("search.searching")}</p>
      : error && !results.length
        ? <p className="global-search-hint" role="status">{error}</p>
        : !results.length
          ? <p className="global-search-hint" role="status">{t("search.noResults")}</p>
          : null;

  const resultsList = results.length ? (
    <ul id={listboxId} className="global-search-results" role="listbox" aria-label={t("search.resultsLabel")}>
      {results.map((result, index) => {
        const presentation = resultPresentation(result.type);
        const selected = index === activeIndex;
        return <li key={`${result.destination}-${result.type}`} role="presentation">
          <button
            id={`${inputId}-result-${index}`}
            className={`global-search-result ${selected ? "is-active" : ""}`}
            type="button"
            role="option"
            tabIndex={-1}
            onKeyDown={handleDialogKey}
            aria-selected={selected}
            onMouseMove={() => setActiveIndex(index)}
            onFocus={() => setActiveIndex(index)}
            onClick={() => chooseResult(result)}
          >
            <span className="global-search-result-icon"><Icon name={result.is_locked ? "lock" : (result.icon || presentation.icon)} size={18} /></span>
            <span className="global-search-result-copy" dir="auto">
              <strong>
                <HighlightMatch value={result.title} query={query} />
                {result.is_free && !result.is_locked && <span className="free-badge-pill" style={{ marginInlineStart: 8 }}>{locale === "ar" ? "مجاني" : "Free"}</span>}
              </strong>
              {result.type !== "page" && <small>{[result.subtitle, t(presentation.label)].filter(Boolean).join(" · ")}</small>}
            </span>
            {result.is_locked && <span className="locked-badge-pill" aria-hidden="true"><Icon name="lock" size={12} /></span>}
            {result.metadata?.bookmarked && <span className="global-search-bookmark" aria-label={t("search.bookmarked")}><Icon name="bookmark" size={15} /></span>}
          </button>
        </li>;
      })}
    </ul>
  ) : null;

  const desktopPanel = open && !isCompact ? (
    <>
      <div className="global-search-backdrop" aria-hidden="true" onClick={() => close()} />
      <section
        ref={desktopPanelRef}
        className="global-search-panel global-search-panel--desktop"
        role="dialog"
        aria-modal="true"
        aria-label={t("common.search")}
      >
        <div className="global-search-dialog-head">
          <label className="search-box global-search-dialog-input">
            <Icon name="search" size={18} />
            <input ref={dialogInputRef} {...fieldProps} />
          </label>
          <button className="icon-btn" type="button" onKeyDown={handleDialogKey} onClick={() => close({ restoreFocus: true })} aria-label={t("common.close")}><Icon name="x" size={18} /></button>
        </div>
        <div className="global-search-dialog-body">
          {status}
          {resultsList}
        </div>
        {results.length > 0 && <footer className="global-search-footer" aria-hidden="true">
          <span><kbd>↑</kbd><kbd>↓</kbd>{t("search.keyMove")}</span>
          <span><kbd>↵</kbd>{t("search.keyOpen")}</span>
          <span><kbd>esc</kbd>{t("search.keyClose")}</span>
        </footer>}
      </section>
    </>
  ) : null;

  const mobilePanel = open && isCompact ? (
    <div className="global-search-mobile-layer" role="dialog" aria-modal="true" aria-label={t("common.search")}>
      <div className="global-search-mobile-head">
        <label className="search-box global-search-mobile-input">
          <Icon name="search" size={18} />
          <input ref={mobileInputRef} {...fieldProps} />
        </label>
        <button className="icon-btn" type="button" onKeyDown={handleDialogKey} onClick={() => close({ restoreFocus: true })} aria-label={t("common.close")}><Icon name="x" size={19} /></button>
      </div>
      <div className="global-search-mobile-results">
        {status}
        {resultsList}
      </div>
    </div>
  ) : null;

  return <>
    <div className="global-search">
      <label className={`search-box global-search-desktop-input${open ? " is-open" : ""}`} ref={triggerRef}>
        <Icon name="search" size={18} />
        <input ref={desktopInputRef} {...fieldProps} onFocus={openSearch} onClick={openSearch} />
        <kbd className="global-search-shortcut" aria-hidden="true">/</kbd>
      </label>
      <button ref={mobileTriggerRef} className={`icon-btn topbar-search-action global-search-mobile-trigger${open ? " is-open" : ""}`} type="button" onClick={openSearch} aria-label={t("common.search")} aria-expanded={open} aria-controls={listboxId}>
        <Icon name="search" size={19} />
      </button>
    </div>
    {createPortal(<>{desktopPanel}{mobilePanel}</>, document.body)}
    <FreeAccessUpgradeModal
      open={Boolean(lockedResult)}
      onClose={() => setLockedResult(null)}
      surface="search"
      resourceId={String(lockedResult?.id || lockedResult?.destination || "")}
    />
  </>;
}
