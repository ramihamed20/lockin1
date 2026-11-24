import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { assetPath } from "../../lib/utils.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ADMIN3_GROUPS, visibleAdmin3Sections } from "../lib/admin3Nav.js";
import { createAdmin3Translator } from "../lib/admin3I18n.js";
import { AdminCommandPalette } from "./AdminCommandPalette.jsx";
import "../styles/admin3.css";

const SIDEBAR_STORAGE_KEY = "lockin.admin3.sidebar-collapsed";

function readCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function AdminShell({
  user,
  operationsSession,
  theme = "day",
  onThemeChange,
  activeSection,
  badgeCounts = {},
  children
}) {
  const location = useLocation();
  const { locale, setLocale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const isDark = theme === "night" || theme === "dark";
  const sections = useMemo(() => visibleAdmin3Sections(operationsSession), [operationsSession]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Optional preference.
      }
      return next;
    });
  }, []);

  const toggleTheme = useCallback(() => {
    onThemeChange?.(isDark ? "day" : "night");
  }, [isDark, onThemeChange]);

  const toggleLocale = useCallback(() => {
    setLocale(locale === "ar" ? "en" : "ar");
  }, [locale, setLocale]);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function onKeyDown(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const mobilePrimary = useMemo(() => {
    const order = ["overview", "content", "questions", "finance"];
    return order
      .map((key) => sections.find((s) => s.key === key))
      .filter(Boolean)
      .slice(0, 4);
  }, [sections]);

  const operatorName = user?.fullName || user?.full_name || user?.email || "Admin";
  const initials = String(operatorName).trim().slice(0, 2).toUpperCase();

  function renderNavLinks(onItemClick = undefined) {
    return (
      <nav className="a3-sidebar-scroll" aria-label="Lock-in Admin 3.0">
        {ADMIN3_GROUPS.map((groupKey) => {
          const items = sections.filter((section) => section.groupKey === groupKey);
          if (!items.length) return null;
          return (
            <div className="a3-nav-group" key={groupKey}>
              <span className="a3-nav-group-label">{tr(groupKey)}</span>
              {items.map((section) => {
                const isActive = activeSection?.key === section.key;
                const badge = Number(badgeCounts[section.key] || 0);
                return (
                  <Link
                    key={section.key}
                    to={section.route}
                    aria-current={isActive ? "page" : undefined}
                    className={`a3-nav-link${isActive ? " is-active" : ""}`}
                    title={tr(section.labelKey)}
                    onClick={onItemClick}
                  >
                    <Icon name={section.icon} size={17} />
                    <span className="a3-nav-label">{tr(section.labelKey)}</span>
                    {badge > 0 && <span className="a3-nav-badge">{badge}</span>}
                  </Link>
                );
              })}
            </div>
          );
        })}
      </nav>
    );
  }

  return (
    <div
      className={`admin3-root${collapsed ? " is-collapsed" : ""}`}
      data-a3-theme={isDark ? "dark" : "light"}
      dir={locale === "ar" ? "rtl" : "ltr"}
    >
      {/* Desktop collapsible sidebar */}
      <aside className="a3-sidebar" aria-label={tr("brandBadge")}>
        <div className="a3-sidebar-brand">
          <Link to="/operations/admin/overview" className="a3-brand-link">
            <span className="a3-brand-mark">
              <img src={assetPath("/icons/lockin-logo-transparent.svg")} alt="Lock-in" draggable="false" />
            </span>
            <span className="a3-brand-copy">
              <strong className="notranslate">{tr("brandTitle")}</strong>
              <small>{tr("brandBadge")}</small>
            </span>
          </Link>
        </div>

        {renderNavLinks()}

        <div className="a3-sidebar-footer">
          <Link to="/" className="a3-exit-link" title={tr("backToStudentApp")}>
            <Icon name="chevron-left" size={16} />
            <span className="a3-sidebar-footer-copy">{tr("backToStudentApp")}</span>
          </Link>
        </div>
      </aside>

      {/* Main frame */}
      <div className="a3-main-frame">
        <header className="a3-topbar">
          <div className="a3-topbar-start">
            <button
              type="button"
              className="a3-icon-btn a3-mobile-menu-btn"
              aria-label={tr("openMenu")}
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Icon name="menu" size={17} />
            </button>

            <button
              type="button"
              className="a3-icon-btn a3-collapse-btn"
              aria-label={collapsed ? tr("expandSidebar") : tr("collapseSidebar")}
              aria-pressed={collapsed}
              onClick={toggleCollapsed}
            >
              <Icon name={collapsed ? "chevron-right" : "chevron-left"} size={16} />
            </button>

            <nav className="a3-breadcrumb ui-breadcrumb" aria-label="Breadcrumb">
              <Link to="/operations/admin/overview">{tr("brandBadge")}</Link>
              <Icon name="chevron-right" size={13} />
              <span aria-current="page">{activeSection ? tr(activeSection.labelKey) : tr("secOverview")}</span>
            </nav>
          </div>

          <div className="a3-topbar-end">
            <button
              type="button"
              className="a3-cmd-trigger"
              onClick={() => setPaletteOpen(true)}
              aria-label={tr("commandPaletteTrigger")}
            >
              <span className="a3-cmd-trigger-left">
                <Icon name="search" size={14} />
                <span className="a3-cmd-trigger-label">{tr("commandPaletteTrigger")}</span>
              </span>
              <span className="a3-kbd">⌘K</span>
            </button>

            <button
              type="button"
              className="a3-pill-btn"
              onClick={toggleLocale}
              aria-label={tr("switchLang")}
            >
              {locale === "ar" ? "EN" : "العربية"}
            </button>

            <button
              type="button"
              className="a3-icon-btn"
              onClick={toggleTheme}
              aria-label={tr("toggleTheme")}
              title={isDark ? tr("lightMode") : tr("darkMode")}
            >
              <Icon name={isDark ? "sun" : "moon"} size={16} />
            </button>

            <div className="a3-operator-chip" title={operatorName}>
              <span className="a3-operator-avatar" aria-hidden="true">{initials}</span>
              <span className="a3-operator-name">{operatorName}</span>
            </div>
          </div>
        </header>

        <main className="a3-workspace" id="main-content" tabIndex={-1} aria-label="Lock-in Admin 3.0 workspace">
          {children}
        </main>
      </div>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <>
          <div className="a3-drawer-backdrop" aria-hidden="true" onClick={() => setMobileOpen(false)} />
          <aside className="a3-mobile-drawer" role="dialog" aria-modal="true" aria-label={tr("brandBadge")}>
            <div className="a3-sidebar-brand">
              <Link to="/operations/admin/overview" className="a3-brand-link" onClick={() => setMobileOpen(false)}>
                <span className="a3-brand-mark">
                  <img src={assetPath("/icons/lockin-logo-transparent.svg")} alt="Lock-in" draggable="false" />
                </span>
                <span className="a3-brand-copy">
                  <strong className="notranslate">{tr("brandTitle")}</strong>
                  <small>{tr("brandBadge")}</small>
                </span>
              </Link>
              <button type="button" className="a3-icon-btn" aria-label={tr("closeMenu")} onClick={() => setMobileOpen(false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
            {renderNavLinks(() => setMobileOpen(false))}
            <div className="a3-sidebar-footer">
              <Link to="/" className="a3-exit-link" onClick={() => setMobileOpen(false)}>
                <Icon name="chevron-left" size={16} />
                <span>{tr("backToStudentApp")}</span>
              </Link>
            </div>
          </aside>
        </>
      )}

      {/* Compact mobile bottom navigation */}
      <nav className="a3-mobile-bottom-nav" aria-label="Admin mobile navigation">
        {mobilePrimary.map((section) => {
          const isActive = activeSection?.key === section.key;
          return (
            <Link
              key={section.key}
              to={section.route}
              className={`a3-mobile-bottom-item${isActive ? " is-active" : ""}`}
            >
              <Icon name={section.icon} size={18} />
              <span>{tr(`${section.labelKey}Short`)}</span>
            </Link>
          );
        })}
        <button type="button" className="a3-mobile-bottom-item" onClick={() => setMobileOpen(true)}>
          <Icon name="menu" size={18} />
          <span>{tr("more")}</span>
        </button>
      </nav>

      <AdminCommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        operationsSession={operationsSession}
        tr={tr}
        onToggleTheme={toggleTheme}
        onToggleLocale={toggleLocale}
      />
    </div>
  );
}
