import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search, PanelLeft, Moon, Sun, LogOut, ArrowUpRight, X } from "lucide-react";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData, useDebouncedValue } from "../../hooks/useAsyncData.js";
import { Page } from "../../components/ui/index.jsx";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { departments, titles } from "./navigation.js";
import "./admin.css";

const path = key => "/operations/admin/" + key;

export default function AdminLayout({ active, allowed, theme, onThemeChange, onLogout, children }) {
  const { locale, setLocale } = useI18n();
  const lang = Number(locale === "ar");
  const tr = (en, ar) => lang ? ar : en;
  const dialog = useRef(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [compact, setCompact] = useState(false);
  const navigate = useNavigate();
  const iconFor = new Map(allowed.map(([key, , , icon]) => [key, icon]));
  function open() {
    setQuery("");
    setSearchOpen(true);
    if (!dialog.current.open) dialog.current.showModal();
  }
  useEffect(() => {
    function shortcut(event) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (dialog.current.open) dialog.current.close(); else open();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const needle = query.trim().toLocaleLowerCase();
  const subjectTerm = useDebouncedValue(needle, 250);
  const searchSubjects = searchOpen && iconFor.has("content") && subjectTerm.length >= 2;
  const subjects = useAsyncData(async signal => ({
    term: subjectTerm,
    rows: searchSubjects ? (await adminControlApi.contentSubjects({ query: subjectTerm, signal })).results : []
  }), [searchSubjects, subjectTerm]);
  const titleFor = (key, fallback = key) => titles[key]?.[lang] ?? fallback;
  const matches = allowed.filter(([key, label]) => [key, ...(titles[key] ?? [label])].join(" ").toLocaleLowerCase().includes(needle))
    .map(([key, label]) => ({ title: titleFor(key, label), to: path(key), icon: iconFor.get(key) }));
  if (needle.length >= 2 && iconFor.has("users")) matches.push({
    title: tr("Find student", "ابحث عن طالب") + " · " + query.trim(),
    to: path("users") + "?q=" + encodeURIComponent(query.trim()), icon: "user"
  });
  if (searchSubjects && subjects.data?.term === needle) {
    for (const subject of subjects.data.rows.slice(0, 8)) matches.push({
      title: [subject.title, subject.college_title, subject.academic_year_title].filter(Boolean).join(" · "),
      to: path("content") + "?subject=" + encodeURIComponent(subject.id), icon: "file"
    });
  }
  function moveFocus(event) {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const buttons = Array.from(dialog.current.querySelectorAll(".a3-results button"));
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? buttons.length - 1 : index - 1;
    buttons[(next + buttons.length) % buttons.length].focus();
  }
  function go(to) { dialog.current.close(); navigate(to); }
  return <div className={'admin3' + (compact ? ' compact-nav' : '')}>
    <aside className="a3-side"><div className="a3-brand"><b>Li</b><strong>Lock-in <small>Admin 3.0</small></strong></div>
      <nav aria-label={tr("Administration", "الإدارة")}>{departments.map(([en, ar, keys]) => {
        const visible = keys.filter(key => iconFor.has(key));
        return visible.length > 0 && <section key={en}><h2>{tr(en, ar)}</h2>{visible.map(key =>
          <Link key={key} to={path(key)} title={titleFor(key)} aria-label={titleFor(key)} aria-current={key === active ? "page" : undefined}>
            <Icon name={iconFor.get(key)} size={17}/><span>{titleFor(key)}</span>
          </Link>)}</section>;
      })}</nav>
      <Link className="a3-exit" to="/dashboard"><ArrowUpRight size={18}/><span>{tr("Student platform", "واجهة الطالب")}</span></Link>
    </aside>
    <div className="a3-work"><header className="a3-top">
      <button className="a3-toggle" aria-label={tr("Toggle sidebar", "طي القائمة")} aria-expanded={!compact} onClick={() => setCompact(!compact)}><PanelLeft size={18}/></button>
      <button className="a3-search" onClick={open}><Search size={16}/><span>{tr("Search administration", "بحث في الإدارة")}</span><kbd>⌘ K</kbd></button>
      <button onClick={() => setLocale(lang ? "en" : "ar")}>{tr("العربية", "EN")}</button>
      <button aria-label={tr("Change theme", "تغيير المظهر")} onClick={() => onThemeChange(theme === "night" ? "day" : "night")}>{theme === "night" ? <Sun size={17}/> : <Moon size={17}/>}</button>
      <button aria-label={tr("Sign out", "تسجيل الخروج")} onClick={onLogout}><LogOut size={17}/></button>
    </header>
    <main className="a3-body creator-studio-frame"><h1>{titles[active][lang]}</h1><Page title={titles[active][lang]} headingHandled><div className="creator-studio">{children}</div></Page></main></div>
    <nav className="a3-mobile-links" aria-label={tr("Quick access", "وصول سريع")}>
      {["overview", "content", "purchases", "users"].filter(k => iconFor.has(k)).map(k =>
        <Link key={k} to={path(k)} aria-current={active === k ? "page" : undefined}><Icon name={iconFor.get(k)} size={17}/><span>{titles[k][lang]}</span></Link>)}
      <button onClick={open}><Search size={17}/>{tr("All sections", "كل الأقسام")}</button>
    </nav>
    <dialog ref={dialog} onKeyDown={moveFocus} onClose={() => setSearchOpen(false)} className="a3-dialog" aria-label={tr("Quick navigation", "التنقل السريع")}><div className="a3-input"><Search size={18}/>
      <input aria-label={tr("Search commands", "ابحث عن وظيفة")} placeholder={tr("Find a workspace or student…", "ابحث عن قسم أو طالب…")} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && matches.length) go(matches[0].to); }}/>
      <button aria-label={tr("Close", "إغلاق")} onClick={() => dialog.current.close()}><X size={18}/></button></div>
      <div className="a3-results">{matches.map(item => <button key={item.to} onClick={() => go(item.to)}><Icon name={item.icon} size={17}/>{item.title}</button>)}
      {!matches.length && <p>{tr("No matching destinations", "لا توجد نتائج")}</p>}
      <button onClick={() => go("/dashboard")}><ArrowUpRight size={17}/>{tr("Student platform", "واجهة الطالب")}</button></div>
    </dialog>
  </div>;
}
