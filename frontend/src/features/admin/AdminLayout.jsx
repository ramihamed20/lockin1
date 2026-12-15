import "../../styles/route-admin.css";
import { useContentReveal } from "../../hooks/useContentReveal.js";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData, useDebouncedValue } from "../../hooks/useAsyncData.js";
import { Page } from "../../components/ui/index.jsx";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { departments, titles } from "./navigation.js";
import "./admin-workspace.css";
import "./admin-shell.css";

const adminPath = key => `/operations/admin/${key}`;

function Navigation({ groups, active, label, onNavigate = undefined }) {
  return <nav className="studio-navigation" aria-label={label}>
    {groups.map(({ label: name, items }) => <section key={name}>
      <h2>{name}</h2>
      {items.map(item => <Link key={item.key} to={adminPath(item.key)} onClick={onNavigate}
        aria-current={active === item.key ? "page" : undefined} title={item.label} aria-label={item.label}>
        <Icon name={item.icon} size={18} aria-hidden="true" /><span>{item.label}</span>
      </Link>)}
    </section>)}
  </nav>;
}

export default function AdminLayout({ active, allowed, theme, onThemeChange, onLogout, children }) {
  const { locale, setLocale } = useI18n();
  const contentRef = useContentReveal(active, true);
  const ar = locale === "ar";
  const t = (en, arabic) => ar ? arabic : en;
  const dialog = useRef(null);
  const mobile = useRef(null);
  const searchField = useRef(null);
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const entries = allowed.map(([key, label, , icon]) => ({ key, label: titles[key]?.[Number(ar)] ?? label, icon }));
  const entriesByKey = new Map(entries.map(item => [item.key, item]));
  const groups = departments.map(([en, arabic, keys]) => ({ label: t(en, arabic), items: keys.map(key => entriesByKey.get(key)).filter(Boolean) })).filter(group => group.items.length);
  const groupKeys = new Set(groups.flatMap(group => group.items.map(item => item.key)));
  const others = entries.filter(item => !groupKeys.has(item.key));
  if (others.length) groups.push({ label: t("More", "المزيد"), items: others });
  const current = entriesByKey.get(active);
  const group = groups.find(item => item.items.includes(current));
  const title = current?.label ?? t("Administration", "الإدارة");
  const navigationLabel = t("Administration sections", "أقسام الإدارة");

  function openSearch() {
    setQuery("");
    setSearchOpen(true);
    if (!dialog.current.open) dialog.current.showModal();
    searchField.current?.focus();
  }

  useEffect(() => {
    function shortcut(event) {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k" || document.getElementById("root")?.inert) return;
      event.preventDefault();
      if (dialog.current?.open) dialog.current.close();
      else openSearch();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  const search = query.trim().toLocaleLowerCase();
  const term = useDebouncedValue(search, 250);
  const canSearchSubjects = searchOpen && entriesByKey.has("content") && term.length >= 2;
  const subjects = useAsyncData(async signal => ({
    term,
    results: canSearchSubjects ? (await adminControlApi.contentSubjects({ query: term, signal })).results : []
  }), [canSearchSubjects, term]);
  const results = entries.filter(item => [item.key, item.label, ...(titles[item.key] ?? [])].join(" ").toLocaleLowerCase().includes(search))
    .map(item => ({ title: item.label, icon: item.icon, to: adminPath(item.key) }));
  if (search.length >= 2 && entriesByKey.has("users")) results.push({
    title: t("Find student", "ابحث عن طالب") + " · " + query.trim(),
    to: adminPath("users") + "?q=" + encodeURIComponent(query.trim()), icon: "user"
  });
  if (canSearchSubjects && subjects.data?.term === search) {
    for (const subject of (subjects.data.results ?? []).slice(0, 8)) results.push({
      title: [subject.title, subject.college_title, subject.academic_year_title].filter(Boolean).join(" · "),
      to: adminPath("content") + "?subject=" + encodeURIComponent(subject.id), icon: "file"
    });
  }

  function openResult(to) {
    dialog.current.close();
    navigate(to);
  }

  function moveFocus(event) {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const buttons = [...dialog.current.querySelectorAll(".studio-search-results button")];
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? index + 1 : index <= 0 ? buttons.length - 1 : index - 1;
    buttons[next % buttons.length].focus();
  }

  const platform = t("Student platform", "واجهة الطالب");
  const brand = <span className="studio-brand"><img src="/icons/lockin-logo-transparent.svg" alt="" /><span><strong translate="no">Lock-in</strong><small>{t("Admin workspace", "مساحة الإدارة")}</small></span></span>;
  return <div className={`admin3 studio-shell${compact ? " studio-compact" : ""}`}>
    <a className="studio-skip" href="#studio-content" onClick={event => {
      event.preventDefault();
      document.getElementById("studio-content")?.focus();
    }}>{t("Skip to content", "انتقل إلى المحتوى")}</a>
    <aside className="studio-rail" id="studio-desktop-nav">
      {brand}
      <Navigation groups={groups} active={active} label={navigationLabel} />
      <Link className="studio-platform" to="/dashboard" title={platform}><Icon name="home" size={19} aria-hidden="true" /><span>{platform}</span></Link>
    </aside>

    <div className="studio-frame">
      <header className="studio-topbar">
        <button className="studio-icon studio-desktop-toggle" type="button" aria-label={t("Toggle sidebar", "طيّ القائمة")} aria-controls="studio-desktop-nav" aria-pressed={compact} onClick={() => setCompact(value => !value)}><Icon name="menu" size={20} aria-hidden="true" /></button>
        <button className="studio-icon studio-mobile-toggle" type="button" aria-label={t("Open navigation", "فتح القائمة")} aria-haspopup="dialog" onClick={() => mobile.current?.showModal()}><Icon name="menu" size={20} aria-hidden="true" /></button>
        <button className="studio-search-button" type="button" aria-label={t("Search administration", "بحث في الإدارة")} aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" onClick={openSearch}>
          <Icon name="search" size={18} aria-hidden="true" /><span>{t("Search administration", "بحث في الإدارة")}</span><kbd>Ctrl K</kbd>
        </button>
        <div className="studio-tools">
          <button className="studio-icon" type="button" aria-label={ar ? "English" : "العربية"} onClick={() => setLocale(ar ? "en" : "ar")}>{ar ? "EN" : "ع"}</button>
          <button className="studio-icon" type="button" aria-label={t("Change theme", "تغيير المظهر")} onClick={() => onThemeChange(theme === "night" ? "day" : "night")}><Icon name={theme === "night" ? "sun" : "moon"} size={18} aria-hidden="true" /></button>
          <button className="studio-icon" type="button" aria-label={t("Sign out", "تسجيل الخروج")} onClick={onLogout}><Icon name="logout" size={18} aria-hidden="true" /></button>
        </div>
      </header>
      <main id="studio-content" className="a3-body creator-studio-frame" data-motion6-route data-admin-area={active} tabIndex={-1}>
        <header className="studio-page-head">
          <div>
            <p>{group?.label ?? t("Administration", "الإدارة")}</p>
            <h1>{title}</h1>
          </div>
          {current && <span className="studio-page-icon"><Icon name={current.icon} size={27} aria-hidden="true" /></span>}
        </header>
        {group?.items.length > 1 && <nav className="studio-section-nav" aria-label={t("Workspace sections", "أقسام مساحة العمل")}>
          {group.items.map(item => <Link key={item.key} to={adminPath(item.key)} aria-current={item.key === active ? "page" : undefined}><Icon name={item.icon} size={16} aria-hidden="true" />{item.label}</Link>)}
        </nav>}
        <Page title={title} headingHandled><div className="creator-studio studio-workspace" ref={contentRef}>{children}</div></Page>
      </main>
    </div>

    <dialog ref={mobile} className="studio-drawer" aria-label={navigationLabel}>
      <div className="studio-dialog-heading">{brand}<button className="studio-icon" type="button" aria-label={t("Close navigation", "إغلاق القائمة")} onClick={() => mobile.current.close()}><Icon name="x" size={20} aria-hidden="true" /></button></div>
      <Navigation groups={groups} active={active} label={navigationLabel} onNavigate={() => mobile.current.close()} />
      <Link className="studio-platform" to="/dashboard" onClick={() => mobile.current.close()}><Icon name="home" size={19} aria-hidden="true" /><span>{platform}</span></Link>
    </dialog>

    <dialog ref={dialog} className="studio-search-dialog" aria-label={t("Quick navigation", "التنقل السريع")} onKeyDown={moveFocus} onClose={() => setSearchOpen(false)}>
      <div className="studio-dialog-heading">
        <Icon name="search" size={20} aria-hidden="true" />
        <input ref={searchField} value={query} onChange={event => setQuery(event.target.value)}
          aria-label={t("Search commands", "البحث في الأقسام")} placeholder={t("Section, subject or student", "قسم أو مادة أو طالب")}
          onKeyDown={event => { if (event.key === "Enter" && results.length) openResult(results[0].to); }} />
        <button className="studio-icon" type="button" aria-label={t("Close search", "إغلاق البحث")} onClick={() => dialog.current.close()}><Icon name="x" size={20} aria-hidden="true" /></button>
      </div>
      <div className="studio-search-results">
        {results.map(result => <button type="button" key={result.to} onClick={() => openResult(result.to)}><Icon name={result.icon} size={18} aria-hidden="true" />{result.title}</button>)}
        {!results.length && <p role="status">{canSearchSubjects && subjects.loading ? t("Searching subjects…", "جارٍ البحث عن المواد…") : t("No matching destinations", "لا توجد نتائج مطابقة")}</p>}
        <button type="button" onClick={() => openResult("/dashboard")}><Icon name="home" size={18} aria-hidden="true" />{platform}</button>
      </div>
    </dialog>
  </div>;
}
