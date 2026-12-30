import { WrittenExamSettings, WrittenExamStudio, WrittenExamSubjects } from "./admin/WrittenExamStudio.jsx";
import WrittenBank from "./admin/WrittenBank.jsx";
import QuestionChecks from "../features/admin/content/QuestionChecks.jsx";
import { StudyAssistancePanel } from "./admin/StudyAssistancePanel.jsx";
import { PageCoveragePanel } from "./admin/PageCoveragePanel.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { SheetTranslationEditor } from "./admin/SheetTranslationEditor.jsx";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { adminControlApi } from "../api/adminControl.js";
import { managementApi } from "../api/management.js";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, RadioGroup, RadioOption, Tab, TabList } from "../components/ui/index.jsx";
import { useAsyncData, useDebouncedValue } from "../hooks/useAsyncData.js";
import { hasOperationalCapability } from "../lib/authz.js";
import { copyTextToClipboard } from "../lib/clipboard.js";
import { Icon } from "../lib/icons.jsx";
import { formatDateTime, formatNumber } from "../lib/i18n.js";
import { readinessSummary, sheetReadiness } from "../lib/sheetReadiness.js";
import { AllQuestionsPanel } from "./admin/AllQuestionsPanel.jsx";
import { PracticeSetEditor, PracticeSetList } from "./admin/PracticePanel.jsx";
import { AdminNotice, humanize } from "../features/admin/content/shared.jsx";
import "./admin-active-study.css";

const ActiveStudySettings = lazy(() => import("../features/admin/content/ActiveStudySettings.jsx"));

const EDITIONS = [
  ["university", "University Sheet"],
  ["lockin", "Lockin Sheet"]
];

const CONTENT_AREAS = [
  ["sheets", "Sheets", "content.view", "file"],
  ["questions", "Questions", "assessments.view", "file-question"],
  ["written", "Written Questions", "assessments.view", "file-question"],
  ["practice", "Practice", "content.view", "brain"],
  ["imports", "Import history", "assessments.view", "activity"]
];

const QUESTION_PRESETS = {
  quick: { label: "Quick Quiz", mcq: 10, true_false: 0, multiple_select: 0 },
  standard: { label: "Standard Sheet", mcq: 20, true_false: 10, multiple_select: 0 },
  exam: { label: "Exam Style", mcq: 30, true_false: 0, multiple_select: 0 },
  mixed: { label: "Mixed", mcq: 15, true_false: 10, multiple_select: 5 },
  custom: { label: "Custom", mcq: 10, true_false: 0, multiple_select: 0 }
};

/**
 * The study-path filters read the server's stable key, not its display name.
 * A label is presentation: two colleges legitimately both have a "Year 2", and
 * an unnamed branch used to be filtered as the literal string "Unassigned",
 * which silently grouped unrelated branches together.
 */
function studyKey(subject, field) {
  return String(subject[`${field}_key`] || "") || "unassigned";
}

/** Distinct {key, title} choices for one study-path level, in list order. */
function studyOptions(subjects, field) {
  const options = new Map();
  for (const subject of subjects) {
    const key = studyKey(subject, field);
    if (!options.has(key)) options.set(key, { key, title: subject[`${field}_title`] || "Unassigned" });
  }
  return [...options.values()];
}

function bytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size)) return "—";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Where the administrator is in Subject -> Sheet lives in the URL, not in
 * component state. Going back (the button, the browser, or an iPad swipe)
 * then returns to the list with its filters intact instead of leaving the
 * Studio, and a sheet can be linked to directly.
 */
function useContentLocation() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const open = useCallback((key, value) => {
    const next = new URLSearchParams(params);
    next.set(key, value);
    navigate({ pathname: location.pathname, search: next.toString() }, { state: { contentStep: true } });
  }, [location.pathname, navigate, params]);
  const back = useCallback((...keys) => {
    // Pop the entry this screen pushed; a deep link has none, so replace it.
    if (location.state?.contentStep) { navigate(-1); return; }
    const next = new URLSearchParams(params);
    keys.forEach((key) => next.delete(key));
    setParams(next, { replace: true });
  }, [location.state, navigate, params, setParams]);
  // Filters replace the current entry (typing must not stack history) and keep
  // its state, so Back still knows this screen was reached from a list.
  const historyStateRef = useRef(location.state);
  historyStateRef.current = location.state;
  const setFilter = useCallback((key, value) => {
    if ((params.get(key) || "") === (value || "")) return;
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true, state: historyStateRef.current });
  }, [params, setParams]);
  return { params, open, back, setFilter };
}

const READINESS_ICON = { ready: "check", attention: "alert-triangle", blocked: "alert-triangle", draft: "pencil" };

/** One line naming the sheet state, then what to do about each open issue. */
function SheetReadiness({ readiness }) {
  return <div className={`admin-readiness is-${readiness.state}`}>
    <span className="admin-readiness-state"><Icon name={READINESS_ICON[readiness.state]} size={14} />{readiness.label}</span>
    {readiness.issues.length > 0 && <ul>{readiness.issues.map((issue) => <li key={issue.code} className={`is-${issue.tone}`}><strong>{issue.label}</strong> — {issue.detail}</li>)}</ul>}
  </div>;
}

function BreadcrumbButton({ onClick, children }) {
  return <button className="admin-content-crumb" type="button" onClick={onClick}><Icon name="chevron-left" size={16} />{children}</button>;
}

function HierarchyBreadcrumb({ subject, onBack = null, sheetTitle = "" }) {
  const context = [subject.college_title, subject.specialty_title, subject.academic_year_title].filter(Boolean);
  return <nav className="admin-hierarchy-breadcrumb" aria-label="Content hierarchy">
    {onBack ? <button type="button" onClick={onBack}>All subjects</button> : <span>Content</span>}
    {context.map((label) => <span className="is-context" key={label}><Icon name="chevron-right" size={13} /><b>{label}</b></span>)}
    <span><Icon name="chevron-right" size={13} /><b>{subject.title || "Subject"}</b></span>
    {sheetTitle && <span aria-current="page"><Icon name="chevron-right" size={13} /><strong>{sheetTitle}</strong></span>}
  </nav>;
}

export default function AdminContentManagement({ operationsSession, initialArea = "sheets" }) {
  const ar = useI18n().locale === "ar";
  const labels = { sheets: "الشيتات", questions: "الأسئلة", written: "الأسئلة الكتابية", practice: "التدريب", imports: "سجل الاستيراد" };
  const visible = CONTENT_AREAS.filter(([, , capability]) => hasOperationalCapability(operationsSession, capability));
  const [area, setArea] = useState(initialArea);
  const active = visible.some(([key]) => key === area) ? area : visible[0]?.[0];
  useEffect(() => { setArea(initialArea); }, [initialArea]);
  return <section className="admin-content-shell">
    <header className="admin-content-header">
      {/* The Studio top bar already names this area and owns the page h1. */}
      <TabList label={ar ? "أدوات المحتوى" : "Content management areas"} variant="tint" value={active} onChange={setArea}>{visible.map(([key, label, , icon]) => <Tab key={key} value={key}><Icon name={icon} size={17} />{ar ? labels[key] ?? label : label}</Tab>)}</TabList>
    </header>
    {active === "sheets" && <SheetsArea canManage={hasOperationalCapability(operationsSession, "content.manage")} canManageQuestions={hasOperationalCapability(operationsSession, "assessments.manage")} />}
    {active === "questions" && <QuestionsArea canManage={hasOperationalCapability(operationsSession, "assessments.manage")} />}
    {active === "written" && <WrittenArea canManage={hasOperationalCapability(operationsSession, "assessments.manage")} canViewSettings={hasOperationalCapability(operationsSession, "configuration.view")} canManageSettings={hasOperationalCapability(operationsSession, "configuration.manage")} />}
    {active === "practice" && <PracticeArea canManage={hasOperationalCapability(operationsSession, "content.manage")} />}
    {active === "imports" && <ImportHistory canManage={hasOperationalCapability(operationsSession, "assessments.manage")} />}
  </section>;
}

function SubjectBrowser({ onSelect, purpose = "sheets" }) {
  const { params, setFilter } = useContentLocation();
  const [query, setQueryState] = useState(() => params.get("find") || "");
  const college = params.get("college") || ""; const specialty = params.get("specialty") || ""; const year = params.get("year") || "";
  const settledQuery = useDebouncedValue(query.trim(), 250);
  useEffect(() => { setFilter("find", settledQuery); }, [setFilter, settledQuery]);
  // setFilter is a no-op when the URL already holds the value, so this settles.
  const setQuery = setQueryState;
  const setCollege = (value) => setFilter("college", value); const setSpecialty = (value) => setFilter("specialty", value); const setYear = (value) => setFilter("year", value);
  // The server returns every subject in one response, so search filters the
  // loaded list instead of refetching (and unmounting this field) per keystroke.
  const data = useAsyncData(() => adminControlApi.contentSubjects({}), []);
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const needle = query.trim().toLocaleLowerCase();
  const subjects = (data.data?.results || []).filter((item) => !needle || String(item.title || "").toLocaleLowerCase().includes(needle));
  const inCollege = (item) => !college || studyKey(item, "college") === college;
  const inSpecialty = (item) => inCollege(item) && (!specialty || studyKey(item, "specialty") === specialty);
  const colleges = studyOptions(subjects, "college");
  const specialties = studyOptions(subjects.filter(inCollege), "specialty");
  const years = studyOptions(subjects.filter(inSpecialty), "academic_year");
  const visibleSubjects = subjects.filter((item) => inSpecialty(item) && (!year || studyKey(item, "academic_year") === year));
  return <section className="admin-content-section">
    <div className="admin-content-toolbar"><div><h2>Sheets by study path</h2><p>Choose the existing specialty, year or batch, then subject to manage its {purpose}.</p></div><label className="field admin-content-search"><span>Search subjects</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Histology 1" /></label></div>
    {data.loading ? <LoadingPanel variant="admin-list" /> : <>
    <div className="admin-content-filters"><label className="field"><span>College</span><select value={college} onChange={(event) => { setCollege(event.target.value); setSpecialty(""); setYear(""); }}><option value="">All colleges</option>{colleges.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}</select></label><label className="field"><span>Specialty</span><select value={specialty} onChange={(event) => { setSpecialty(event.target.value); setYear(""); }}><option value="">All specialties</option>{specialties.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}</select></label><label className="field"><span>Year / batch</span><select value={year} onChange={(event) => setYear(event.target.value)}><option value="">All years / batches</option>{years.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}</select></label></div>
    <div className="admin-subject-list">{visibleSubjects.length ? visibleSubjects.map((subject) => <button type="button" key={subject.id} onClick={() => onSelect(subject)}><span className="stat-icon"><Icon name="book-open" /></span><span><strong>{subject.title}</strong><small>{subject.college_title || "Unassigned"} · {subject.specialty_title || "Unassigned"} · {subject.academic_year_title || "Unassigned"} · {subject.sheet_count} sheets · {subject.published_count} published</small></span><Icon name="chevron-right" size={18} /></button>) : <EmptyState title={needle ? "No subject matches this search" : "No Catalog subjects found"} text={needle ? "Try a shorter name, or clear the College, Specialty and Year filters." : "The selected Catalog study path has no configured subjects."} />}</div>
    </>}
  </section>;
}

function WrittenArea({ canManage, canViewSettings, canManageSettings }) {
  const { locale } = useI18n();
  const { params, open, back } = useContentLocation();
  const subjectId = params.get("subject");
  if (canViewSettings && params.get("written-settings")) return <WrittenExamSettings canManage={canManageSettings} onBack={() => back("written-settings")} />;
  if (subjectId && params.get("legacy")) return <WrittenBank key={subjectId} subjectId={subjectId} canManage={canManage} onBack={() => back("legacy")} />;
  return <>
    {canViewSettings && <button className="btn btn-soft" type="button" onClick={() => open("written-settings", "1")}>{locale.startsWith("ar") ? "إعدادات التصحيح واستهلاك AI" : "Grading settings and AI usage"}</button>}
    {subjectId ? <WrittenExamStudio key={subjectId} subjectId={subjectId} canManage={canManage} onBack={() => back("subject")} onLegacy={() => open("legacy", "1")} /> : <WrittenExamSubjects onSelect={(id) => open("subject", id)} />}
  </>;
}

function PracticeArea({ canManage }) {
  const { params, open, back } = useContentLocation();
  const subjectId = params.get("subject"); const setId = params.get("set");
  if (!subjectId) return <SubjectBrowser onSelect={(subject) => open("subject", subject.id)} purpose="practice sets" />;
  if (!setId) return <PracticeSetList subjectId={subjectId} canManage={canManage} onBack={() => back("subject")} onOpen={(set) => open("set", set.id)} />;
  return <PracticeSetEditor key={setId} setId={setId} canManage={canManage} onBack={() => back("set")} onOpenSet={(set) => open("set", set.id)} />;
}

function SheetsArea({ canManage, canManageQuestions = false }) {
  const { params, open, back } = useContentLocation();
  const subjectId = params.get("subject");
  if (!subjectId) return <SubjectBrowser onSelect={(subject) => open("subject", subject.id)} />;
  return <SheetList subject={{ id: subjectId }} canManage={canManage} canManageQuestions={canManageQuestions} onBack={() => back("subject")} />;
}

function SheetList({ subject, canManage, canManageQuestions = false, onBack, selectMode = false, onSelectSheet = null }) {
  const ar = useI18n().locale === "ar";
  const [status, setStatus] = useState(""); const [query, setQuery] = useState(""); const [createOpen, setCreateOpen] = useState(false); const [message, setMessage] = useState(""); const [attentionOnly, setAttentionOnly] = useState(false);
  const searchQuery = useDebouncedValue(query.trim());
  const catalog = useAsyncData(() => adminControlApi.contentSubjects({}), []);
  const data = useAsyncData(() => adminControlApi.subjectSheets(subject.id, { status, query: searchQuery }), [subject.id, status, searchQuery], { keepPreviousData: true });
  const subjectInfo = (catalog.data?.results || []).find((item) => item.id === subject.id) || { ...subject, title: data.data?.subject?.title || subject.title };
  return <section className="admin-content-section">
    <HierarchyBreadcrumb subject={subjectInfo} onBack={onBack} />
    <div className="admin-content-toolbar"><div><h2>{data.data?.subject?.title || subject.title || "Subject"}</h2><p>{selectMode ? "Choose a sheet to manage its questions." : "Published order is shared with the student Materials view."}</p></div>{canManage && !selectMode && <button className="btn btn-primary" type="button" onClick={() => setCreateOpen((value) => !value)}><Icon name="plus" size={17} />{createOpen ? (ar ? "إغلاق" : "Close") : (ar ? "إضافة شيت" : "Add sheet")}</button>}</div>
    {message && <AdminNotice message={message} />}
    {createOpen && <AddSheetForm subject={{ ...subject, title: data.data?.subject?.title || subject.title || "this subject" }} onCreated={() => { setCreateOpen(false); setMessage(ar ? "تم حفظ الشيت." : "Sheet saved successfully."); data.reload(); }} />}
    <div className="admin-content-filters"><label className="field"><span>Search sheets</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-busy={data.refreshing || undefined} /></label><label className="field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All</option>{["draft", "in_review", "published", "rejected", "archived"].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label></div>
    {data.data && !selectMode && <ReadinessBar sheets={data.data.results} attentionOnly={attentionOnly} onToggle={() => setAttentionOnly((value) => !value)} />}
    {data.loading ? <LoadingPanel variant="admin-list" /> : data.error ? <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /> : <div className={`admin-sheet-list${data.refreshing ? " is-refreshing" : ""}`}>{visibleSheets(data.data.results, attentionOnly && !selectMode).length ? visibleSheets(data.data.results, attentionOnly && !selectMode).map((sheet) => selectMode ? <button className="admin-sheet-select" type="button" key={sheet.id} onClick={() => onSelectSheet?.(sheet)}><span><strong>{sheet.title}</strong><small>{sheet.question_count} questions · {sheet.published_question_count ?? 0} live to students · {humanize(sheet.workflow_status)}</small></span><Icon name="chevron-right" size={18} /></button> : <SheetRow key={sheet.id} sheet={sheet} sheets={data.data.results} index={data.data.results.indexOf(sheet)} subject={subjectInfo} canManage={canManage} canManageQuestions={canManageQuestions} onChanged={data.reload} />) : attentionOnly ? <EmptyState title="Nothing needs attention" text="Every sheet in this view is ready or a draft by choice." /> : <EmptyState title="No sheets in this view" text="Change the filters or add the first PDF sheet." />}</div>}
  </section>;
}

function visibleSheets(sheets, attentionOnly) {
  return attentionOnly ? sheets.filter((sheet) => ["blocked", "attention"].includes(sheetReadiness(sheet).state)) : sheets;
}

function ReadinessBar({ sheets, attentionOnly, onToggle }) {
  const summary = readinessSummary(sheets);
  const needsWork = summary.blocked + summary.attention;
  if (!sheets.length) return null;
  return <div className="admin-readiness-bar" role="status">
    <span><b>{summary.ready}</b> ready</span>
    <span className={needsWork ? "is-attention" : ""}><b>{needsWork}</b> need attention</span>
    <span><b>{summary.draft}</b> drafts</span>
    {(needsWork > 0 || attentionOnly) && <button className="btn btn-soft compact" type="button" aria-pressed={attentionOnly} onClick={onToggle}>{attentionOnly ? "Show all sheets" : "Show only what needs attention"}</button>}
  </div>;
}

function AddSheetForm({ subject, onCreated }) {
  const ar = useI18n().locale === "ar";
  const t = (en, arabic) => ar ? arabic : en;
  const [review, setReview] = useState(false);
  const [title, setTitle] = useState("");
  const [position, setPosition] = useState("0");
  const [publish, setPublish] = useState(false);
  const [notify, setNotify] = useState(false);
  const [allowDownload, setAllowDownload] = useState(false);
  const [blockFileExport, setBlockFileExport] = useState(false);
  const [file, setFile] = useState(null);
  const [summaryFile, setSummaryFile] = useState(null);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState(null);
  const requestRunning = useRef(false);
  const uploaded = useRef(new WeakMap());

  function choose(event, setFileValue) {
    const next = event.target.files?.[0] || null;
    if (next && (!/\.pdf$/i.test(next.name) || (next.type && next.type !== "application/pdf") || next.size > 50 * 1024 * 1024)) {
      event.target.value = "";
      setFileValue(null);
      setError(new Error(t("Choose a PDF up to 50 MB.", "اختر ملف PDF بحجم لا يتجاوز 50 ميغابايت.")));
      return;
    }
    setFileValue(next);
    setError(null);
  }

  async function upload(pdf) {
    if (!pdf) return null;
    if (uploaded.current.has(pdf)) return uploaded.current.get(pdf);
    const result = await managementApi.uploadFile({ kind: "pdf", file: pdf });
    uploaded.current.set(pdf, result.id);
    return result.id;
  }

  async function submit(event) {
    event.preventDefault();
    if (requestRunning.current || !file || !title.trim()) return;
    if (!review) { setReview(true); setError(null); return; }
    requestRunning.current = true;
    setError(null);
    try {
      setPhase(t("Uploading PDF files…", "جارٍ رفع ملفات PDF…"));
      const primaryId = await upload(file);
      const summaryId = await upload(summaryFile);
      setPhase(t("Saving sheet…", "جارٍ حفظ الشيت…"));
      await adminControlApi.createSheet(subject.id, {
        title: title.trim(),
        primary_file_id: primaryId,
        summary_file_id: summaryId,
        position: Number(position),
        publish,
        notify_students: publish && notify,
        allow_download: allowDownload && !blockFileExport,
        block_file_export: blockFileExport
      });
      onCreated();
    } catch (requestError) {
      setError(requestError);
    } finally {
      requestRunning.current = false;
      setPhase("");
    }
  }

  return <form className="admin-sheet-form a3-authoring" onSubmit={submit}>
    <div className="a3-authoring-heading"><h3>{t("Add sheet", "إضافة شيت")}</h3><span>{subject.title}</span></div>
    <ol className="a3-authoring-steps" aria-label={t("Sheet steps", "خطوات إضافة الشيت")}>
      <li aria-current={!review ? "step" : undefined}>{t("Files and title", "الملفات واسم الشيت")}</li>
      <li aria-current={review ? "step" : undefined}>{t("Review and visibility", "المراجعة والظهور للطلبة")}</li>
    </ol>
    <fieldset disabled={Boolean(phase)} className={review ? "a3-authoring-fields is-hidden" : "a3-authoring-fields"}>
      <label className="field"><span>{t("Sheet title", "اسم الشيت")}</span>
        <input value={title} maxLength={220} required onChange={event => setTitle(event.target.value)} />
      </label>
      <div className="a3-pdf-pair">
        {[[file, setFile, t("Main PDF", "ملف الشيت")], [summaryFile, setSummaryFile, t("Summary PDF (optional)", "ملف الملخص (اختياري)")]].map(([pdf, setter, label], index) =>
          <label className="a3-upload-field" key={label}>
            <Icon name={index === 0 ? "file" : "book-open"} size={22} aria-hidden="true" />
            <strong>{label}</strong>
            {pdf && <small dir="auto">{pdf.name} · {bytes(pdf.size)}</small>}
            <input type="file" aria-label={label} accept="application/pdf,.pdf" onChange={event => choose(event, setter)} />
          </label>)}
      </div>
    </fieldset>
    {review && <fieldset className="a3-authoring-fields" disabled={Boolean(phase)}>
      <div className="a3-review-context"><strong dir="auto">{title.trim()}</strong><span dir="auto">{file?.name}</span>{summaryFile && <small dir="auto">{summaryFile.name}</small>}</div>
      <label className="field"><span>{t("Student visibility", "الظهور للطلبة")}</span>
        <select value={publish ? "published" : "draft"} onChange={event => setPublish(event.target.value === "published")}>
          <option value="draft">{t("Draft — admin only", "مسودة للإدارة")}</option>
          <option value="published">{t("Publish to eligible students", "نشر للطلبة المستحقين")}</option>
        </select>
      </label>
      {publish && <label className="check-row"><input type="checkbox" checked={notify} onChange={event => setNotify(event.target.checked)} />{t("Notify students", "إشعار الطلبة")}</label>}
      <details className="a3-authoring-options"><summary>{t("Order and file permissions", "الترتيب وصلاحيات الملف")}</summary>
        <label className="field"><span>{t("Position", "ترتيب الشيت")}</span><input type="number" min="0" max="1000000" required value={position} onChange={event => setPosition(event.target.value)} /></label>
        <label className="check-row"><input type="checkbox" checked={allowDownload && !blockFileExport} disabled={blockFileExport} onChange={event => setAllowDownload(event.target.checked)} />{t("Allow student downloads", "السماح للطلبة بالتحميل")}</label>
        <label className="check-row"><input type="checkbox" checked={blockFileExport} onChange={event => setBlockFileExport(event.target.checked)} />{t("Block downloads and exports for all editions", "منع التحميل والتصدير لكل النسخ")}</label>
      </details>
    </fieldset>}
    {phase && <div className="admin-upload-status" role="status"><progress />{phase}</div>}
    <AdminNotice error={error} />
    <div className="a3-authoring-actions">
      {review && <button className="btn btn-soft" type="button" disabled={Boolean(phase)} onClick={() => setReview(false)}>{t("Back to files", "رجوع للملفات")}</button>}
      <button className="btn btn-primary" type="submit" disabled={!file || !title.trim() || Boolean(phase)}>
        {review ? publish ? t("Upload and publish", "رفع ونشر الشيت") : t("Save as draft", "حفظ مسودة") : t("Review sheet", "مراجعة الشيت")}
      </button>
    </div>
  </form>;
}

/** Picks which edition the sheet controls below it act on. */
function EditionTabs({ sheet, edition, onChange }) {
  const rows = Array.isArray(sheet.editions) ? sheet.editions : [];
  return <div className="admin-edition-tabs" role="tablist" aria-label="Sheet edition">{EDITIONS.map(([key, label]) => {
    const row = rows.find((item) => item.edition === key) || {};
    return <button key={key} role="tab" type="button" aria-selected={edition === key} className={`admin-edition-tab${edition === key ? " is-active" : ""}`} onClick={() => onChange(key)}>
      <strong>{label}</strong>
      <small>{row.available ? `${row.page_count ? `${row.page_count} pages` : "PDF added"}${row.active_study_enabled ? " · Active Study on" : ""}` : "Not added yet"}</small>
    </button>;
  })}</div>;
}

function SheetRow({ sheet, sheets, index, subject, canManage, canManageQuestions = false, onChanged }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [pending, setPending] = useState(""); const [error, setError] = useState(null); const [confirm, setConfirm] = useState(null); const [replacement, setReplacement] = useState(null); const [summaryReplacement, setSummaryReplacement] = useState(null); const [position, setPosition] = useState(sheet.position); const [title, setTitle] = useState(sheet.title); const [manageTab, setManageTab] = useState("overview"); const [edition, setEdition] = useState("university");
  // Rows stay mounted while the list refreshes, so the editable copy follows the
  // server whenever the sheet itself changes (a reorder renumbers positions);
  // otherwise Save details could send a stale position and undo the move.
  useEffect(() => { setTitle(sheet.title); setPosition(sheet.position); }, [sheet.revision, sheet.title, sheet.position]);
  async function run(action, target = null, placement = null) { if (pending) return; setPending(action); setError(null); try { if (action === "replace") { const managed = await managementApi.uploadFile({ kind: "pdf", file: replacement }); if (edition === "lockin") await adminControlApi.replaceSheetLockinPdf(sheet.id, { expected_revision: sheet.revision, lockin_file_id: managed.id }); else await adminControlApi.replaceSheetPdf(sheet.id, { expected_revision: sheet.revision, primary_file_id: managed.id, notify_students: false }); setReplacement(null); } else if (action === "replace-summary") { const managed = await managementApi.uploadFile({ kind: "pdf", file: summaryReplacement }); await adminControlApi.replaceSheetSummaryPdf(sheet.id, { expected_revision: sheet.revision, summary_file_id: managed.id }, edition); setSummaryReplacement(null); } else if (action === "remove-summary") await adminControlApi.removeSheetSummaryPdf(sheet.id, sheet.revision, edition); else if (action === "remove-lockin") await adminControlApi.removeSheetLockinPdf(sheet.id, sheet.revision); else if (action === "reorder") await adminControlApi.reorderSheet(sheet.id, { expected_revision: sheet.revision, target_sheet_id: target.id, placement }); else if (action === "remove-pdf") await adminControlApi.removeSheetPdf(sheet.id, sheet.revision); else if (action === "delete") await adminControlApi.deleteSheet(sheet.id); else if (action === "details") await adminControlApi.updateSheet(sheet.id, { expected_revision: sheet.revision, title: title.trim(), position: Number(position) }); else if (action === "exam-classification") await adminControlApi.updateSheet(sheet.id, { expected_revision: sheet.revision, exam_classification: target }); else if (action === "block-export" || action === "unblock-export") await adminControlApi.updateSheet(sheet.id, { expected_revision: sheet.revision, block_file_export: action === "block-export" }); else await adminControlApi.sheetAction(sheet.id, { expected_revision: sheet.revision, action, notify_students: false }); setConfirm(null); onChanged(); } catch (requestError) { setError(requestError); } finally { setPending(""); } }
  const editionRow = (Array.isArray(sheet.editions) ? sheet.editions : []).find((item) => item.edition === edition) || {};
  const readiness = sheetReadiness(sheet);
  const editionLabel = EDITIONS.find(([key]) => key === edition)?.[1] || "Sheet";
  const totalQuestions = Number(sheet.question_count) || 0;
  const publishedQuestions = Number(sheet.published_question_count) || 0;
  const draftQuestions = Math.max(0, totalQuestions - publishedQuestions);
  const studentVisibility = sheet.workflow_status === "published" && sheet.pdf ? "Visible to eligible students" : sheet.workflow_status === "published" ? "Published, but blocked because the PDF is unavailable" : `Not visible — ${humanize(sheet.workflow_status)}`;
  return (
    <article className="admin-sheet-row">
      <div className="admin-sheet-primary">
        <span className="admin-order">{sheet.position}</span>
        <div><h3>{sheet.title}</h3><p>{sheet.pdf ? `${sheet.pdf.original_name} · ${bytes(sheet.pdf.size_bytes)}${sheet.pdf.page_count ? ` · ${sheet.pdf.page_count} pages` : ""}` : "No PDF attached"}</p><small>{sheet.question_count} questions · Summary {sheet.summary_pdf ? "added" : "not added"} · Active Study {sheet.active_study_enabled ? "on" : "off"} · <strong>{sheet.block_file_export ? "Downloads & exports blocked" : "Normal export policy"}</strong> · Updated {formatDateTime(sheet.updated_at)}</small><SheetReadiness readiness={readiness} /></div>
        <span className={`pill status-${sheet.workflow_status}`}>{humanize(sheet.workflow_status)}</span>
      </div>
      {error && <AdminNotice error={error} />}
      {canManage && (
        <details>
          <summary>Open control center <Icon name="chevron-right" size={17} /></summary>
          <HierarchyBreadcrumb subject={subject} sheetTitle={sheet.title} />
          <TabList className="admin-sheet-control-tabs" label="Sheet control center" variant="tint" value={manageTab} onChange={setManageTab}>
            {[['overview', 'Overview'], ['page-coverage', 'Content Readiness'], ['files', 'Files'], ['translation', 'Arabic translation'], ['questions', 'Questions'], ['active-study', 'Active Study'], ['all-questions', 'All Questions'], ['study-assistance', t('studyCompanion.admin.title')], ['publication', 'Publication'], ['danger', 'Danger Zone']].map(([key, label]) => <Tab key={key} value={key}>{label}</Tab>)}
          </TabList>
          <div className="admin-sheet-control">
            {manageTab === "overview" && <section className="admin-control-section" aria-labelledby={`sheet-overview-${sheet.id}`}>
              <div className="admin-control-heading"><div><h4 id={`sheet-overview-${sheet.id}`}>{sheet.title}</h4><p>{subject.title || "Subject"} · {subject.college_title || "College not labelled"} · {subject.specialty_title || "Specialty not labelled"} · {subject.academic_year_title || "Year not labelled"}</p></div><span className={`pill status-${sheet.workflow_status}`}>{humanize(sheet.workflow_status)}</span></div>
              <SheetReadiness readiness={readiness} />
              <label>Exam classification / تصنيف الامتحان <select value={sheet.exam_classification || "unclassified"} disabled={Boolean(pending)} onChange={(event) => void run("exam-classification", event.target.value)}><option value="unclassified">غير محدد</option><option value="midterm">نصفي</option><option value="final">نهائي</option><option value="both">نصفي ونهائي</option></select></label>
              <dl className="admin-control-summary">
                <div><dt>University Sheet</dt><dd>{sheet.pdf ? `${sheet.pdf.page_count || "—"} pages` : "Missing PDF"}</dd></div>
                <div><dt>Lock-in Edition</dt><dd>{(sheet.editions || []).find((item) => item.edition === "lockin")?.available ? "Available" : "Not added"}</dd></div>
                <div><dt>Questions visible</dt><dd>{publishedQuestions} / {totalQuestions}</dd></div>
                <div><dt>Active Study</dt><dd>{sheet.active_study_enabled ? "Enabled" : "Not enabled"}</dd></div>
                <div><dt>Student visibility</dt><dd>{studentVisibility}</dd></div>
                <div><dt>Sheet downloads & exports</dt><dd>{sheet.block_file_export ? "Blocked for students" : "Default permissions"}</dd></div>
              </dl>
              <div className="admin-control-section">
                <strong>PDF download / export policy</strong>
                <p>Applies to this sheet, both editions and their summaries, even if an edition PDF has not been uploaded yet. Reading and saving annotations remain available.</p>
                <button className={sheet.block_file_export ? "btn btn-soft compact" : "btn btn-outline compact"} type="button" disabled={Boolean(pending)} onClick={() => setConfirm(sheet.block_file_export ? "unblock-export" : "block-export")}>{sheet.block_file_export ? "Remove export block" : "Block PDF download & export"}</button>
              </div>
              <div className="admin-manage-row">
                <label className="field"><span>Sheet name</span><input value={title} maxLength={220} required onChange={(event) => setTitle(event.target.value)} /></label>
                <label className="field compact-field"><span>Position</span><input type="number" min="0" value={position} onChange={(event) => setPosition(event.target.value)} /></label>
                <button className="btn btn-primary compact" type="button" disabled={Boolean(pending) || !title.trim()} onClick={() => run("details")}>Save details</button>
              </div>
              <div className="admin-manage-row">
                <button className="btn btn-soft compact" type="button" disabled={Boolean(pending) || index === 0} onClick={() => run("reorder", sheets[index - 1], "before")}><Icon name="chevron-up" size={15} />Move up</button>
                <button className="btn btn-soft compact" type="button" disabled={Boolean(pending) || index === sheets.length - 1} onClick={() => run("reorder", sheets[index + 1], "after")}><Icon name="chevron-down" size={15} />Move down</button>
              </div>
            </section>}

            {manageTab === "page-coverage" && <PageCoveragePanel sheet={sheet} />}

            {manageTab === "files" && <section className="admin-control-section" aria-label="Sheet files">
              <EditionTabs sheet={sheet} edition={edition} onChange={(next) => { setEdition(next); setReplacement(null); setSummaryReplacement(null); setError(null); }} />
              {edition === "lockin" && !editionRow.available && <p className="form-alert">Upload a Lockin Sheet PDF to give this sheet a second edition. It shares the sheet's question bank and part count; only its pages differ.</p>}
              <div className="admin-file-control-list">
                <section><div><strong>{editionLabel} PDF</strong><small>{editionRow.available ? `${editionRow.page_count || "Unknown"} pages · available` : "No PDF uploaded"}</small></div><div className="admin-manage-row"><label className="btn btn-soft compact admin-file-button">{replacement ? replacement.name : editionRow.available ? `Replace ${editionLabel} PDF` : `Upload ${editionLabel} PDF`}<input type="file" accept="application/pdf,.pdf" onChange={(event) => setReplacement(event.target.files?.[0] || null)} /></label>{replacement && <button className="btn btn-primary compact" type="button" disabled={Boolean(pending)} onClick={() => run("replace")}>{pending === "replace" ? "Uploading…" : "Confirm replacement"}</button>}{editionRow.view_url && <a className="btn btn-soft compact" href={editionRow.view_url} target="_blank" rel="noreferrer">Preview PDF</a>}</div></section>
                <section><div><strong>Sheet Summary</strong><small>{editionRow.summary_file_id ? "PDF added" : "Not added · optional"}</small></div><div className="admin-manage-row"><label className="btn btn-soft compact admin-file-button">{summaryReplacement ? summaryReplacement.name : editionRow.summary_file_id ? "Replace Summary PDF" : "Add Summary PDF"}<input type="file" accept="application/pdf,.pdf" onChange={(event) => setSummaryReplacement(event.target.files?.[0] || null)} /></label>{summaryReplacement && <button className="btn btn-primary compact" type="button" disabled={Boolean(pending)} onClick={() => run("replace-summary")}>{pending === "replace-summary" ? "Uploading…" : "Confirm summary PDF"}</button>}{editionRow.summary_view_url && <a className="btn btn-soft compact" href={editionRow.summary_view_url} target="_blank" rel="noreferrer">Preview Summary</a>}</div></section>
              </div>
              {sheet.summary_pdf && sheet.summary_pdf.student_visible === false && <p className="form-alert">The Summary PDF is attached to the draft version. Publish the sheet before students can open it.</p>}
              {sheet.summary_pdf && sheet.summary_pdf.deliverable === false && <p className="form-alert error">The Summary PDF is still being validated or scanned, so students cannot open it yet.</p>}
            </section>}

            {manageTab === "translation" && <section className="admin-control-section">
              <EditionTabs sheet={sheet} edition={edition} onChange={setEdition} />
              <SheetTranslationEditor key={`${sheet.id}/${edition}/${editionRow.file_id || "none"}`} sheetId={sheet.id} edition={edition} />
            </section>}

            {manageTab === "questions" && <section className="admin-control-section" aria-label="Question readiness">
              <div className="admin-question-readiness"><div><span>Draft</span><strong>{draftQuestions}</strong></div><div><span>Published</span><strong>{publishedQuestions}</strong></div><div><span>Total</span><strong>{totalQuestions}</strong></div></div>
              {totalQuestions > 0 && publishedQuestions === 0 && <p className="form-alert error"><strong>Students currently see no questions.</strong><small>{totalQuestions} question{totalQuestions === 1 ? " is" : "s are"} still in draft or review.</small></p>}
              {totalQuestions === 0 && <p className="form-alert">No questions have been added to this sheet yet.</p>}
              <button className="btn btn-primary" type="button" onClick={() => navigate(`/operations/admin/questions?subject=${encodeURIComponent(subject.id)}&sheet=${encodeURIComponent(sheet.id)}`)}>Manage questions</button>
            </section>}

            {manageTab === "active-study" && <section className="admin-control-section" aria-label="Active Study administration">
              <EditionTabs sheet={sheet} edition={edition} onChange={(next) => { setEdition(next); setError(null); }} />
              {edition === "lockin" && !editionRow.available ? <p className="form-alert">Add the Lock-in Edition PDF in Files before configuring Active Study for it.</p> : <Suspense fallback={<LoadingPanel />}><ActiveStudySettings key={edition} sheet={sheet} edition={edition} onSaved={onChanged} /></Suspense>}
            </section>}

            {manageTab === "all-questions" && <section className="admin-control-section" aria-label="All Questions">
              <AllQuestionsPanel sheet={sheet} canManageQuestions={canManageQuestions} onSaved={onChanged} />
            </section>}

            {manageTab === "study-assistance" && <StudyAssistancePanel sheet={sheet} />}
            {manageTab === "publication" && <section className="admin-control-section" aria-label="Publication status">
              <div className="admin-visibility-state"><span className={`stat-icon ${sheet.workflow_status === "published" ? "is-ready" : ""}`}><Icon name={sheet.workflow_status === "published" ? "eye" : "eye-off"} /></span><div><strong>{studentVisibility}</strong><small>{readiness.issues.length ? `${readiness.issues.length} issue${readiness.issues.length === 1 ? "" : "s"} to resolve` : "No known publication blockers"}</small></div></div>
              {readiness.issues.length > 0 && <ul className="admin-blocking-list">{readiness.issues.map((issue) => <li key={issue.code}><strong>{issue.label}</strong><span>{issue.detail}</span></li>)}</ul>}
              <div className="admin-manage-row">{sheet.workflow_status === "published" ? <button className="btn btn-outline" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("unpublish")}>Unpublish from students</button> : sheet.pdf && sheet.workflow_status !== "archived" ? <button className="btn btn-primary" type="button" disabled={Boolean(pending) || readiness.state === "blocked"} onClick={() => run("publish")}>Publish to students</button> : <p className="form-alert">Upload the University Sheet PDF before publishing.</p>}</div>
            </section>}

            {manageTab === "danger" && <section className="admin-control-section admin-danger-zone" aria-label="Danger Zone">
              <div><h4>Danger Zone</h4><p>These actions remove student access or permanently remove an unused draft. Each action asks for confirmation.</p></div>
              <div className="admin-danger-actions">
                {sheet.workflow_status !== "archived" && <button className="btn btn-outline" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("archive")}>Archive sheet</button>}
                {editionRow.summary_file_id && <button className="btn btn-outline" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("remove-summary")}>Remove Summary PDF</button>}
                {edition === "university" && sheet.pdf && <button className="btn btn-outline" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("remove-pdf")}>Remove University PDF</button>}
                {edition === "lockin" && editionRow.available && <button className="btn btn-outline" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("remove-lockin")}>Remove Lockin Sheet</button>}
                {sheet.can_permanently_delete && <button className="btn btn-danger" type="button" disabled={Boolean(pending)} onClick={() => setConfirm("delete")}>Delete permanently</button>}
              </div>
            </section>}
          </div>
        </details>
      )}
      <ConfirmDialog busy={Boolean(pending)} open={Boolean(confirm)} title={confirm === "block-export" ? `Block PDF downloads and exports for “${sheet.title}”?` : confirm === "unblock-export" ? `Remove export block from “${sheet.title}”?` : confirm === "delete" ? `Delete “${sheet.title}”?` : confirm === "remove-pdf" ? `Remove the PDF from “${sheet.title}”?` : confirm === "remove-lockin" ? `Remove the Lockin Sheet from “${sheet.title}”?` : confirm === "remove-summary" ? `Remove the Summary PDF from “${sheet.title}”?` : `${humanize(confirm)} “${sheet.title}”?`} message={confirm === "block-export" ? "Students will keep reading and annotating the sheet, but direct PDF downloads and in-app PDF/PNG exports will be blocked. This applies to both editions and summaries, including files uploaded later. Existing copies and screenshots cannot be revoked." : confirm === "unblock-export" ? "Restore normal export controls for both editions and summaries. Direct downloads still require the original content permission." : confirm === "delete" ? "The server verified that this unpublished sheet has no progress, bookmarks, questions, imports, or publication history. This removes its remaining file." : confirm === "remove-pdf" ? "Students will immediately lose access to the published PDF. Historical file data is retained safely, and the sheet becomes a draft." : confirm === "remove-summary" ? "Sheet Summary will become unavailable immediately. The main sheet PDF and Active Study settings are unchanged." : confirm === "archive" ? "The sheet disappears from student discovery while historical progress remains intact." : "The sheet remains stored and can be published again later."} confirmLabel={pending ? "Working…" : humanize(confirm)} onCancel={() => setConfirm(null)} onConfirm={() => run(confirm)} />
    </article>
  );
}

function QuestionsArea({ canManage }) {
  const { params, open, back } = useContentLocation();
  const subjectId = params.get("subject"); const sheetId = params.get("sheet");
  if (!subjectId) return <SubjectBrowser onSelect={(subject) => open("subject", subject.id)} purpose="question sheets" />;
  if (!sheetId) return <SheetList subject={{ id: subjectId }} canManage={false} selectMode onSelectSheet={(sheet) => open("sheet", sheet.id)} onBack={() => back("subject", "sheet")} />;
  return <QuestionList key={sheetId} subject={{ id: subjectId }} sheet={{ id: sheetId }} canManage={canManage} onBack={() => back("sheet")} />;
}

function QuestionAddMenu({ value, onChange }) {
  const ar = useI18n().locale === "ar";
  const t = (en, arabic) => ar ? arabic : en;
  return <div className="a3-add-menu" role="group" aria-label={t("Add questions", "إضافة أسئلة")}>
    {[
      ["ai-sheet", "file-question", "Import sheet questions", "استيراد أسئلة الشيت", "JSON · Normal Questions"],
      ["exam", "layers", "Import past-year questions", "استيراد أسئلة السنوات", "JSON · Exam Questions"],
      ["manual", "pencil", "Write one exam question", "كتابة سؤال امتحان", t("Save a single draft", "حفظ سؤال واحد كمسودة")]
    ].map(([key, icon, en, arabic, hint]) => <button
      key={key}
      type="button"
      aria-pressed={value === key}
      onClick={() => onChange(value === key ? "" : key)}
    ><Icon name={icon} size={20} aria-hidden="true" /><strong>{t(en, arabic)}</strong><small>{hint}</small></button>)}
  </div>;
}

function QuestionList({ subject, sheet, canManage, onBack }) {
  const [filters, setFilters] = useState({ query: "", status: "", type: "", difficulty: "", topic: "", source: "" }); const [selected, setSelected] = useState([]); const [importOpen, setImportOpen] = useState(""); const [manualOpen, setManualOpen] = useState(false); const [editing, setEditing] = useState(null); const [error, setError] = useState(null); const [pending, setPending] = useState(""); const [confirm, setConfirm] = useState(null); const [targetSheetId, setTargetSheetId] = useState("");
  const query = useDebouncedValue(filters.query.trim()); const topic = useDebouncedValue(filters.topic.trim());
  const data = useAsyncData(() => adminControlApi.sheetQuestions(sheet.id, { ...filters, query, topic }), [sheet.id, query, filters.status, filters.type, filters.difficulty, filters.source, topic], { keepPreviousData: true });
  const sheetOptions = useAsyncData(() => adminControlApi.subjectSheets(subject.id), [subject.id]);
  const sheetDetail = { ...sheet, ...(data.data?.sheet || {}) };
  const subjectTitle = sheetOptions.data?.subject?.title || subject.title || "Sheets";
  function change(key, value) { setFilters((current) => ({ ...current, [key]: value })); setSelected([]); }
  async function bulk(action) { if (!selected.length || (action === "move" && !targetSheetId)) return; setPending(action); setError(null); try { await adminControlApi.bulkQuestions(selected, action, action === "move" ? targetSheetId : null); setSelected([]); setConfirm(null); data.reload(); } catch (requestError) { setError(requestError); } finally { setPending(""); } }
  const results = data.data?.results || []; const allSelected = results.length > 0 && results.every((item) => selected.includes(item.id));
  return <section className="admin-content-section"><BreadcrumbButton onClick={onBack}>{subjectTitle}</BreadcrumbButton>{data.data && <QuestionChecks rows={results} />}<div className="admin-content-toolbar"><div><h2>{sheetDetail.title || "Sheet"}</h2><p>{data.data ? `${data.data.count} questions · ${Object.entries(data.data.type_counts).map(([key, value]) => `${value} ${humanize(key)}`).join(" · ") || "No types"}` : "Loading question summary…"}</p></div></div>{canManage && <QuestionAddMenu value={manualOpen ? "manual" : importOpen} onChange={mode => {
    setManualOpen(mode === "manual");
    setImportOpen(mode === "manual" ? "" : mode);
  }} />}{manualOpen && <ExamQuestionCreator sheet={sheetDetail} onSaved={() => { setManualOpen(false); change("source", "exam"); data.reload(); }} />}{importOpen && <QuestionImporter key={importOpen} source={importOpen} sheet={sheetDetail} onImported={() => { const imported = importOpen; setImportOpen(current => current === imported ? "" : current); if (imported === "exam") change("source", "exam"); data.reload(); }} />}<div className="admin-question-filters"><label className="field"><span>Source</span><select value={filters.source} onChange={(event) => change("source", event.target.value)}><option value="">All</option><option value="ai-sheet">Normal Questions</option><option value="exam">Exam questions</option></select></label><label className="field"><span>Search</span><input type="search" value={filters.query} onChange={(event) => change("query", event.target.value)} /></label><label className="field"><span>Topic</span><input value={filters.topic} onChange={(event) => change("topic", event.target.value)} /></label><label className="field"><span>Type</span><select value={filters.type} onChange={(event) => change("type", event.target.value)}><option value="">All</option>{["single_choice", "true_false", "multiple_select"].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label><label className="field"><span>Status</span><select value={filters.status} onChange={(event) => change("status", event.target.value)}><option value="">All</option>{["draft", "in_review", "published", "rejected", "retired"].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label><label className="field"><span>Difficulty</span><select value={filters.difficulty} onChange={(event) => change("difficulty", event.target.value)}><option value="">All</option>{["easy", "medium", "hard"].map((value) => <option key={value}>{humanize(value)}</option>)}</select></label></div>{error && <AdminNotice error={error} />}{canManage && results.length > 0 && <div className="admin-bulk-bar"><label className="check-row"><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? selected.filter((id) => !results.some((item) => item.id === id)) : [...new Set([...selected, ...results.map((item) => item.id)])])} /> Select all</label><span>{selected.length} selected</span><button className="btn btn-soft compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => bulk("publish")}>Publish</button><button className="btn btn-soft compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => bulk("unpublish")}>Unpublish</button><label className="field compact-field"><span>Move to</span><select value={targetSheetId} onChange={(event) => setTargetSheetId(event.target.value)}><option value="">Choose sheet</option>{(sheetOptions.data?.results || []).filter((item) => item.id !== sheet.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><button className="btn btn-soft compact" disabled={!selected.length || !targetSheetId || Boolean(pending)} type="button" onClick={() => bulk("move")}>Move</button><button className="btn btn-danger compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => setConfirm("delete")}>Archive selected</button></div>}{data.loading ? <LoadingPanel variant="admin-list" /> : data.error ? <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /> : <div className={`admin-question-list${data.refreshing ? " is-refreshing" : ""}`}>{results.length ? results.map((question, index) => <article key={question.id}><label className="admin-question-select"><input type="checkbox" checked={selected.includes(question.id)} onChange={() => setSelected((current) => current.includes(question.id) ? current.filter((id) => id !== question.id) : [...current, question.id])} /><span>Q{index + 1}</span></label><div className="admin-question-copy"><h3>{question.question}</h3><p>{question.source === "exam" ? "Exam" : "Normal Questions"} · {humanize(question.question_type)} · {humanize(question.difficulty)}{question.topic ? ` · ${question.topic}` : ""}</p><small>{question.explanation || "No explanation"}</small></div><div className="admin-question-meta"><span className={`pill status-${question.workflow_status}`}>{humanize(question.workflow_status)}</span>{canManage && <button className="btn btn-soft compact" type="button" onClick={() => setEditing(editing === question.id ? null : question.id)}><Icon name="pencil" size={15} />Edit</button>}{canManage && <button className="btn btn-danger compact" type="button" onClick={() => { setSelected([question.id]); setConfirm("delete"); }}><Icon name="trash" size={15} />Archive</button>}</div>{editing === question.id && <QuestionEditor question={question} sheet={data.data.sheet} onSaved={() => { setEditing(null); data.reload(); }} />}</article>) : <EmptyState title="No questions found" text="Add a custom exam question, import a batch, or change the filters." />}</div>}<ConfirmDialog busy={Boolean(pending)} open={confirm === "delete"} title={`Archive ${selected.length} questions?`} message="The questions will be retired from future quizzes. Student attempts, Review Bank entries, analytics, and immutable question versions remain intact." confirmLabel={pending ? "Working…" : "Archive questions"} onCancel={() => setConfirm(null)} onConfirm={() => bulk("delete")} /></section>;
}

function ExamQuestionCreator({ sheet, onSaved }) {
  const [form, setForm] = useState({ questionType: "single_choice", prompt: "", explanation: "", difficulty: "medium", topic: "", sourcePage: "", options: ["", "", "", ""], correct: [0] });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  function changeType(questionType) {
    setForm((current) => ({ ...current, questionType, options: questionType === "true_false" ? ["True", "False"] : ["", "", "", ""], correct: questionType === "multiple_select" ? [0, 1] : [0] }));
  }
  function removeOption(index) {
    setForm((current) => {
      const correct = current.correct.filter((item) => item !== index).map((item) => item > index ? item - 1 : item);
      return { ...current, options: current.options.filter((_, item) => item !== index), correct: correct.length ? correct : [0] };
    });
  }
  async function save(event) {
    event.preventDefault();
    if (pending) return;
    if (form.questionType === "multiple_select" && form.correct.length < 2) { setError(new Error("Select at least two correct answers.")); return; }
    setPending(true);
    setError(null);
    try {
      await managementApi.createQuestion({
        academicNodeId: sheet.subject_id,
        sourceLearningObjectId: sheet.id,
        questionType: form.questionType,
        prompt: form.prompt,
        explanation: form.explanation,
        difficulty: form.difficulty,
        language: "en",
        topic: form.topic,
        sourcePage: form.sourcePage,
        metadata: { source: "exam" },
        options: form.options.map((text, index) => ({ text, isCorrect: form.correct.includes(index) }))
      });
      onSaved();
    } catch (requestError) { setError(requestError); }
    finally { setPending(false); }
  }
  return <form className="admin-question-editor" onSubmit={save} aria-label="Add custom exam question">
    <h3>Custom exam question</h3>
    <p>Create one question as a draft, then publish it from the question list when ready. It will appear under Exam Questions for this sheet.</p>
    <label className="field"><span>Question type</span><select value={form.questionType} onChange={(event) => changeType(event.target.value)}><option value="single_choice">Single choice</option><option value="true_false">True / False</option><option value="multiple_select">Multiple select</option></select></label>
    <label className="field"><span>Question</span><textarea required value={form.prompt} onChange={(event) => change("prompt", event.target.value)} /></label>
    <div className="admin-form-grid"><label className="field"><span>Difficulty</span><select value={form.difficulty} onChange={(event) => change("difficulty", event.target.value)}>{["easy", "medium", "hard"].map((value) => <option key={value}>{humanize(value)}</option>)}</select></label><label className="field"><span>Topic</span><input maxLength={220} value={form.topic} onChange={(event) => change("topic", event.target.value)} /></label><label className="field"><span>Source PDF page (optional)</span><input type="number" min="1" value={form.sourcePage} onChange={(event) => change("sourcePage", event.target.value)} /></label></div>
    <div className="admin-option-editor" role="group" aria-label="Answer choices">{form.options.map((option, index) => <div className="admin-custom-exam-option" key={index}><label><span className="visually-hidden">Option {index + 1}; select if correct</span><input type={form.questionType === "multiple_select" ? "checkbox" : "radio"} name="exam-correct-answer" checked={form.correct.includes(index)} onChange={() => change("correct", form.questionType === "multiple_select" ? form.correct.includes(index) ? form.correct.filter((item) => item !== index) : [...form.correct, index] : [index])} /><input required value={option} readOnly={form.questionType === "true_false"} onChange={(event) => change("options", form.options.map((item, itemIndex) => itemIndex === index ? event.target.value : item))} placeholder={`Option ${index + 1}`} /></label>{form.questionType !== "true_false" && form.options.length > 2 && <button className="btn btn-soft compact" type="button" aria-label={`Remove option ${index + 1}`} onClick={() => removeOption(index)}><Icon name="trash" size={15} /></button>}</div>)}{form.questionType !== "true_false" && form.options.length < 12 && <button className="btn btn-soft compact" type="button" onClick={() => change("options", [...form.options, ""])}><Icon name="plus" size={15} />Add option</button>}</div>
    <label className="field"><span>Explanation</span><textarea value={form.explanation} onChange={(event) => change("explanation", event.target.value)} /></label>
    <AdminNotice error={error} />
    <button className="btn btn-primary compact" type="submit" disabled={pending || !sheet.subject_id}>{pending ? "Saving…" : "Save exam question as draft"}</button>
  </form>;
}

function QuestionEditor({ question, sheet, onSaved }) {
  const [form, setForm] = useState(() => ({ prompt: question.question, explanation: question.explanation, difficulty: question.difficulty, topic: question.topic, sourcePage: question.source_page || "", options: question.choices.map((choice) => ({ text: choice.text, isCorrect: choice.is_correct })) })); const [pending, setPending] = useState(false); const [error, setError] = useState(null);
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function save(event) { event.preventDefault(); setPending(true); setError(null); try { await managementApi.updateQuestion(question.id, { academicNodeId: sheet.subject_id, sourceLearningObjectId: sheet.id, questionType: question.question_type, prompt: form.prompt, explanation: form.explanation, difficulty: form.difficulty, language: "en", topic: form.topic, sourcePage: form.sourcePage, options: form.options, metadata: question.source === "exam" ? { ...(question.metadata || {}), source: "exam" } : (question.metadata || {}), expectedRevision: question.revision }); onSaved(); } catch (requestError) { setError(requestError); } finally { setPending(false); } }
  return <form className="admin-question-editor" onSubmit={save}><label className="field"><span>Question</span><textarea value={form.prompt} required onChange={(event) => change("prompt", event.target.value)} /></label><div className="admin-form-grid"><label className="field"><span>Difficulty</span><select value={form.difficulty} onChange={(event) => change("difficulty", event.target.value)}>{["easy", "medium", "hard"].map((value) => <option key={value}>{value}</option>)}</select></label><label className="field"><span>Topic</span><input value={form.topic} maxLength={220} onChange={(event) => change("topic", event.target.value)} /></label><label className="field"><span>Source page (stored only)</span><input type="number" min="1" value={form.sourcePage} onChange={(event) => change("sourcePage", event.target.value)} /></label></div><div className="admin-option-editor">{form.options.map((option, index) => <label key={index}><span className="visually-hidden">Option {index + 1}; mark it correct, then edit its text</span><input type={question.question_type === "multiple_select" ? "checkbox" : "radio"} name={`correct-${question.id}`} checked={option.isCorrect} onChange={() => change("options", form.options.map((item, itemIndex) => ({ ...item, isCorrect: question.question_type === "multiple_select" ? itemIndex === index ? !item.isCorrect : item.isCorrect : itemIndex === index })))} /><input value={option.text} required onChange={(event) => change("options", form.options.map((item, itemIndex) => itemIndex === index ? { ...item, text: event.target.value } : item))} /></label>)}</div><label className="field"><span>Explanation</span><textarea value={form.explanation} onChange={(event) => change("explanation", event.target.value)} /></label><AdminNotice error={error} /><button className="btn btn-primary compact" type="submit" disabled={pending}>{pending ? "Saving…" : "Save new revision"}</button></form>;
}

function blankQuestion(type, index) {
  const common = { type, question: `Question ${index + 1}`, explanation: "", difficulty: "medium", topic: "", source_page: null };
  if (type === "true_false") return { ...common, correct_answer: true };
  const choices = ["Option A", "Option B", "Option C", "Option D"];
  if (type === "multiple_select") return { ...common, choices, correct_answers: [choices[0], choices[1]] };
  return { ...common, choices, correct_answer: choices[0] };
}

function templatePayload(counts) {
  const questions = []; let index = 0;
  for (const type of ["mcq", "true_false", "multiple_select"]) for (let amount = 0; amount < Number(counts[type] || 0); amount += 1) questions.push(blankQuestion(type, index++));
  return { version: "lockin_questions_v1", questions };
}

function aiPrompt(counts, enforceMix = false, source = "ai-sheet") {
  const total = Number(counts.mcq) + Number(counts.true_false) + Number(counts.multiple_select);
  if (source === "exam") {
    const examSample = { version: "lockin_questions_v1", questions: [blankQuestion("mcq", 0), blankQuestion("true_false", 1), ...(counts.multiple_select > 0 ? [blankQuestion("multiple_select", 2)] : [])] };
    return `Convert the previous-years exam questions I provide into exactly ${total} questions.\nKeep each original question and its answer choices as written; do not invent new questions. Mark the correct answer from the provided answer key and add a short explanation for every correct answer. Return ONLY valid JSON with version and questions. Every question must use the fields for its own type. Use source_page only when the page is clearly known; otherwise use null. The objects below illustrate the allowed shapes; expand questions to the required total:\n\n${JSON.stringify(examSample, null, 2)}`;
  }
  const breakdown = [[counts.mcq, "MCQ"], [counts.true_false, "True / False"], [counts.multiple_select, "Multiple Select"]].filter(([count]) => Number(count) > 0).map(([count, label]) => `- ${count} ${label}`).join("\n");
  const sample = { version: "lockin_questions_v1", questions: [blankQuestion("mcq", 0), blankQuestion("true_false", 1), ...(counts.multiple_select > 0 ? [blankQuestion("multiple_select", 2)] : [])] };
  return `Create exactly ${total} questions from the lecture I provide.\n${enforceMix ? `Use this requested type mix:\n${breakdown}` : "Choose any sensible mixture of MCQ and True/False; no type ratio is required."}\nUse only information from the lecture. Do not invent information outside the source. Include a short explanation for every correct answer. Return ONLY valid JSON with version and questions. Every question must use the fields for its own type. Use source_page only when the page is clearly known; otherwise use null. The objects below illustrate the allowed shapes; expand questions to the required total:\n\n${JSON.stringify(sample, null, 2)}`;
}

function QuestionImporter({ sheet, onImported, source = "ai-sheet" }) {
  const ar = useI18n().locale === "ar";
  const t = (en, arabic) => ar ? arabic : en;
  const [preset, setPreset] = useState("standard");
  const [counts, setCounts] = useState(QUESTION_PRESETS.standard);
  const [mixSpecified, setMixSpecified] = useState(false);
  const [text, setText] = useState("");
  const [payload, setPayload] = useState(null);
  const [validation, setValidation] = useState(null);
  const [pending, setPending] = useState("");
  const [error, setError] = useState(null);
  const [message, setMessage] = useState("");
  const [promptText, setPromptText] = useState("");
  const requestRunning = useRef(false);
  const total = Number(counts.mcq) + Number(counts.true_false) + Number(counts.multiple_select);
  const validMix = total >= 1 && total <= 200 && [counts.mcq, counts.true_false, counts.multiple_select].every(value => Number.isInteger(value) && value >= 0);

  function changeText(next) {
    setText(next);
    setPayload(null);
    setValidation(null);
    setError(null);
    setMessage("");
  }

  function editPreview(next) {
    changeText(JSON.stringify(next, null, 2));
    setPayload(next);
    setMessage(t("Changes saved in the editor. Validate again.", "تعدّل محتوى الدفعة. أعد التحقق قبل الحفظ."));
  }

  async function copyPrompt() {
    const prompt = aiPrompt(counts, mixSpecified, source);
    if (await copyTextToClipboard(prompt)) {
      setPromptText("");
      setMessage(t("Prompt copied.", "تم نسخ البرومبت."));
    } else {
      setPromptText(prompt);
    }
  }

  async function loadFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || requestRunning.current) return;
    if (!/\.json$/i.test(file.name) || file.size > 2 * 1024 * 1024) {
      setError(new Error(t("Choose a JSON file up to 2 MB.", "اختر ملف JSON بحجم لا يتجاوز 2 ميغابايت.")));
      return;
    }
    requestRunning.current = true;
    setPending("file");
    try {
      changeText(await file.text());
      setMessage(file.name);
    } catch (requestError) {
      setError(requestError);
    } finally {
      requestRunning.current = false;
      setPending("");
    }
  }

  async function validate() {
    if (requestRunning.current) return;
    requestRunning.current = true;
    setPending("validate");
    setError(null);
    setValidation(null);
    setMessage("");
    try {
      const parsed = JSON.parse(text);
      if (!Array.isArray(parsed?.questions)) throw new Error(t("The JSON must contain a questions array.", "ملف JSON لازم يحتوي على قائمة questions."));
      const result = await adminControlApi.validateQuestionImport(sheet.id, parsed);
      setPayload(parsed);
      setValidation(result);
    } catch (requestError) {
      setError(requestError);
    } finally {
      requestRunning.current = false;
      setPending("");
    }
  }

  async function commit(publish) {
    if (!validation?.valid || !payload || requestRunning.current) return;
    requestRunning.current = true;
    setPending(publish ? "publish" : "draft");
    setError(null);
    try {
      await adminControlApi.importQuestions(sheet.id, payload, publish, source);
      onImported();
    } catch (requestError) {
      setError(requestError);
    } finally {
      requestRunning.current = false;
      setPending("");
    }
  }

  const batchTitle = source === "exam" ? t("Past-year questions", "أسئلة السنوات") : t("Sheet questions", "أسئلة الشيت");
  return <section className="admin-importer a3-authoring">
    <div className="a3-authoring-heading"><h3>{batchTitle}</h3><span>{sheet.title}</span></div>
    <ol className="a3-authoring-steps" aria-label={t("Import steps", "خطوات الاستيراد")}>
      <li aria-current={!validation?.valid ? "step" : undefined}>{t("Load and validate JSON", "تحميل JSON والتحقق")}</li>
      <li aria-current={validation?.valid ? "step" : undefined}>{t("Review and save", "المراجعة والحفظ")}</li>
    </ol>
    <fieldset className="a3-authoring-fields" disabled={Boolean(pending)}>
      <details className="a3-authoring-options">
        <summary>{t("Generate a template or AI prompt", "توليد قالب أو برومبت")}</summary>
        <RadioGroup className="admin-preset-list" label={t("Question mix preset", "توزيع أنواع الأسئلة")} value={preset} onChange={value => {
          setPreset(value); setCounts({ ...QUESTION_PRESETS[value] }); setMixSpecified(true);
        }}>
          {Object.entries(QUESTION_PRESETS).map(([key, value]) => <RadioOption key={key} value={key}><strong>{value.label}</strong><small>{value.mcq} MCQ · {value.true_false} T/F · {value.multiple_select} Multi</small></RadioOption>)}
        </RadioGroup>
        <div className="admin-count-grid">{[["mcq", "MCQ"], ["true_false", "T/F"], ["multiple_select", "Multiple select"]].map(([key, label]) =>
          <label className="field" key={key}><span>{label}</span><input type="number" min="0" max="200" value={counts[key]} onChange={event => {
            setPreset("custom"); setMixSpecified(true); setCounts(current => ({ ...current, [key]: Number(event.target.value) }));
          }} /></label>)}</div>
        <div className="a3-authoring-actions">
          <button className="btn btn-soft" type="button" disabled={!validMix} onClick={() => changeText(JSON.stringify(templatePayload(counts), null, 2))}>{t("Generate template", "توليد قالب")}</button>
          <button className="btn btn-soft" type="button" disabled={!validMix} onClick={copyPrompt}>{t("Copy AI prompt", "نسخ البرومبت")}</button>
        </div>
        {promptText && <label className="field"><span>{t("Select and copy the prompt", "حدّد البرومبت وانسخه")}</span><textarea dir="auto" readOnly value={promptText} onFocus={event => event.target.select()} /></label>}
      </details>
      <label className="a3-upload-field"><Icon name="file" size={20} aria-hidden="true" /><strong>{t("Load a JSON file", "تحميل ملف JSON")}</strong>
        <input type="file" accept="application/json,.json" onChange={loadFile} />
      </label>
      <label className="field admin-json-field"><span>{t("Or paste JSON", "أو الصق JSON")}</span><textarea dir="ltr" spellCheck="false" value={text} onChange={event => changeText(event.target.value)} /></label>
      <button className="btn btn-primary" type="button" disabled={!text.trim()} onClick={validate}>
        {pending === "validate" ? t("Validating…", "جارٍ التحقق…") : t("Validate JSON", "تحقق من JSON")}
      </button>
    </fieldset>
    {message && <AdminNotice message={message} />}
    <AdminNotice error={error} />
    {payload && <fieldset className="a3-authoring-fields admin-validation" disabled={Boolean(pending)}>
      <div className="a3-review-context"><strong role="status">
        {validation?.valid ? `${validation.question_count} ${t("validated questions", "سؤال تم التحقق منه")}` : t("Validation required before saving", "الحفظ يتطلب تحققًا ناجحًا")}
      </strong>{validation?.warnings?.length > 0 && <ul>{validation.warnings.map((warning, index) => <li key={index}>{warning.index + 1} · {warning.message}</li>)}</ul>}</div>
      {(!validation || validation.valid) && <div className="admin-import-preview">{payload.questions.map((question, index) => <ImportQuestionEditor key={index} index={index} question={question}
        onChange={updated => editPreview({ ...payload, questions: payload.questions.map((item, itemIndex) => itemIndex === index ? updated : item) })}
        onRemove={() => editPreview({ ...payload, questions: payload.questions.filter((_, itemIndex) => itemIndex !== index) })} />)}</div>}
      <div className="a3-authoring-actions">
        <button className="btn btn-primary" type="button" disabled={!validation?.valid} onClick={() => commit(false)}>{t("Save as draft", "حفظ مسودة")}</button>
        <button className="btn btn-outline" type="button" disabled={!validation?.valid} onClick={() => commit(true)}>{t("Import and publish", "استيراد ونشر")}</button>
      </div>
    </fieldset>}
  </section>;
}

function ImportQuestionEditor({ question, index, onChange, onRemove }) {
  function change(key, value) { onChange({ ...question, [key]: value }); }
  const choices = Array.isArray(question.choices) ? question.choices : [];
  return <details className="admin-preview-question" open={index < 2}><summary><span>Q{index + 1}</span><strong>{question.question || "Untitled question"}</strong><small>{humanize(question.type)}</small></summary><div><label className="field"><span>Question</span><textarea value={question.question || ""} onChange={(event) => change("question", event.target.value)} /></label><div className="admin-form-grid"><label className="field"><span>Difficulty</span><select value={question.difficulty || "medium"} onChange={(event) => change("difficulty", event.target.value)}>{["easy", "medium", "hard"].map((value) => <option key={value}>{value}</option>)}</select></label><label className="field"><span>Topic</span><input value={question.topic || ""} onChange={(event) => change("topic", event.target.value)} /></label><label className="field"><span>Source page</span><input type="number" min="1" value={question.source_page ?? ""} onChange={(event) => change("source_page", event.target.value ? Number(event.target.value) : null)} /></label></div>{question.type !== "true_false" && <div className="admin-option-editor">{choices.map((choice, choiceIndex) => <label key={choiceIndex}><span className="visually-hidden">Option {choiceIndex + 1}; mark it correct, then edit its text</span><input type={question.type === "multiple_select" ? "checkbox" : "radio"} name={`preview-correct-${index}`} checked={question.type === "multiple_select" ? (question.correct_answers || []).includes(choice) : question.correct_answer === choice} onChange={() => question.type === "multiple_select" ? change("correct_answers", (question.correct_answers || []).includes(choice) ? question.correct_answers.filter((value) => value !== choice) : [...(question.correct_answers || []), choice]) : change("correct_answer", choice)} /><input value={choice} onChange={(event) => change("choices", choices.map((item, itemIndex) => itemIndex === choiceIndex ? event.target.value : item))} /></label>)}</div>}{question.type === "true_false" && <label className="field"><span>Correct answer</span><select value={String(question.correct_answer)} onChange={(event) => change("correct_answer", event.target.value === "true")}><option value="true">True</option><option value="false">False</option></select></label>}<label className="field"><span>Explanation</span><textarea value={question.explanation || ""} onChange={(event) => change("explanation", event.target.value)} /></label><button className="btn btn-danger compact" type="button" onClick={onRemove}><Icon name="trash" size={15} />Remove from batch</button></div></details>;
}

function ImportHistory({ canManage }) {
  const [status, setStatus] = useState(""); const [confirm, setConfirm] = useState(null); const [pending, setPending] = useState(false); const [error, setError] = useState(null); const data = useAsyncData(() => adminControlApi.importHistory(status), [status]);
  async function undo(batch) { setPending(true); setError(null); try { await adminControlApi.undoImport(batch.id); setConfirm(null); data.reload(); } catch (requestError) { setError(requestError); } finally { setPending(false); } }
  return <section className="admin-content-section"><div className="admin-content-toolbar"><div><h2>Import history</h2><p>Every atomic JSON import has a stable batch ID and safe undo path.</p></div><label className="field compact-field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All</option>{["draft", "published", "undone"].map((value) => <option key={value}>{value}</option>)}</select></label></div>{error && <AdminNotice error={error} />}{data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /> : <div className="admin-import-history">{data.data.results.length ? data.data.results.map((batch) => <article key={batch.id}><div><strong>{batch.sheet.title}</strong><span>{batch.subject.title} · {batch.admin.name || batch.admin.email}</span><small>{formatDateTime(batch.created_at)} · {batch.batch_id}</small></div><div><b>{formatNumber(batch.question_count)}</b><span>{Object.entries(batch.type_counts).map(([key, value]) => `${value} ${humanize(key)}`).join(" · ")}</span></div><span className={`pill status-${batch.status}`}>{humanize(batch.status)}</span>{canManage && batch.status !== "undone" && <button className="btn btn-danger compact" type="button" onClick={() => setConfirm(batch)}>Undo import</button>}</article>) : <EmptyState title="No imports yet" text="Validated JSON batches will appear here." />}</div>}<ConfirmDialog busy={Boolean(pending)} open={Boolean(confirm)} title={`Undo ${confirm?.batch_id || "import"}?`} message="All questions in this batch will be retired. Attempts, results, analytics, Review Bank, hidden bank, and quiz snapshots remain untouched." confirmLabel={pending ? "Working…" : "Undo safely"} onCancel={() => setConfirm(null)} onConfirm={() => undo(confirm)} /></section>;
}
