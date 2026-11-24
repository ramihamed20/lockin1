import { StudyAssistancePanel } from "./admin/StudyAssistancePanel.jsx";
import { PageCoveragePanel } from "./admin/PageCoveragePanel.jsx";
import { useI18n } from "../components/I18nProvider.jsx";
import { SheetTranslationEditor } from "./admin/SheetTranslationEditor.jsx";
import { bankPageNumbers } from "../lib/activeStudyPages.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { adminControlApi } from "../api/adminControl.js";
import { managementApi } from "../api/management.js";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, RadioGroup, RadioOption, Tab, TabList } from "../components/ui/index.jsx";
import { useAsyncData, useDebouncedValue } from "../hooks/useAsyncData.js";
import { hasOperationalCapability } from "../lib/authz.js";
import { buildActiveStudyJsonPrompt } from "../lib/activeStudyPrompt.js";
import { copyTextToClipboard } from "../lib/clipboard.js";
import { Icon } from "../lib/icons.jsx";
import { formatDateTime, formatNumber } from "../lib/i18n.js";
import { readinessSummary, sheetReadiness } from "../lib/sheetReadiness.js";
import { AllQuestionsPanel } from "./admin/AllQuestionsPanel.jsx";
import { ExclusionField } from "./admin/ExclusionField.jsx";
import { PracticeSetEditor, PracticeSetList } from "./admin/PracticePanel.jsx";
import "./admin-active-study.css";

const EDITIONS = [
  ["university", "University Sheet"],
  ["lockin", "Lockin Sheet"]
];

const CONTENT_AREAS = [
  ["sheets", "Sheets", "content.view", "file"],
  ["questions", "Questions", "assessments.view", "file-question"],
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

function humanize(value) {
  return String(value || "Not available").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function bytes(value) {
  const size = Number(value);
  if (!Number.isFinite(size)) return "—";
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function AdminNotice({ error = null, message = "" }) {
  if (!error && !message) return null;
  const importErrors = Array.isArray(error?.payload?.errors) ? error.payload.errors : [];
  // useAsyncData reports load failures as strings; request handlers pass the
  // error object. Both must show their text, never an empty red box.
  const text = typeof error === "string" ? error : error?.message || (error ? "Something went wrong. Try again." : message);
  return <div className={`form-alert ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>
    {text}
    {importErrors.slice(0, 8).map((item, index) => <small key={`${item.index}-${item.field}-${index}`}>Question {Number(item.index) + 1 || "batch"} · {item.field}: {item.message}</small>)}
  </div>;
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
  const visible = CONTENT_AREAS.filter(([, , capability]) => hasOperationalCapability(operationsSession, capability));
  const [area, setArea] = useState(initialArea);
  const active = visible.some(([key]) => key === area) ? area : visible[0]?.[0];
  useEffect(() => { setArea(initialArea); }, [initialArea]);
  return <section className="admin-content-shell">
    <header className="admin-content-header">
      {/* The Studio top bar already names this area and owns the page h1. */}
      <TabList label="Content management areas" variant="tint" value={active} onChange={setArea}>{visible.map(([key, label, , icon]) => <Tab key={key} value={key}><Icon name={icon} size={17} />{label}</Tab>)}</TabList>
    </header>
    {active === "sheets" && <SheetsArea canManage={hasOperationalCapability(operationsSession, "content.manage")} canManageQuestions={hasOperationalCapability(operationsSession, "assessments.manage")} />}
    {active === "questions" && <QuestionsArea canManage={hasOperationalCapability(operationsSession, "assessments.manage")} />}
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
  const [status, setStatus] = useState(""); const [query, setQuery] = useState(""); const [createOpen, setCreateOpen] = useState(false); const [message, setMessage] = useState(""); const [attentionOnly, setAttentionOnly] = useState(false);
  const searchQuery = useDebouncedValue(query.trim());
  const catalog = useAsyncData(() => adminControlApi.contentSubjects({}), []);
  const data = useAsyncData(() => adminControlApi.subjectSheets(subject.id, { status, query: searchQuery }), [subject.id, status, searchQuery], { keepPreviousData: true });
  const subjectInfo = (catalog.data?.results || []).find((item) => item.id === subject.id) || { ...subject, title: data.data?.subject?.title || subject.title };
  return <section className="admin-content-section">
    <HierarchyBreadcrumb subject={subjectInfo} onBack={onBack} />
    <div className="admin-content-toolbar"><div><h2>{data.data?.subject?.title || subject.title || "Subject"}</h2><p>{selectMode ? "Choose a sheet to manage its questions." : "Published order is shared with the student Materials view."}</p></div>{canManage && !selectMode && <button className="btn btn-primary" type="button" onClick={() => setCreateOpen((value) => !value)}><Icon name="plus" size={17} />{createOpen ? "Close" : "Add sheet"}</button>}</div>
    {message && <AdminNotice message={message} />}
    {createOpen && <AddSheetForm subject={{ ...subject, title: data.data?.subject?.title || subject.title || "this subject" }} onCreated={() => { setCreateOpen(false); setMessage("Sheet saved successfully."); data.reload(); }} />}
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
  const [title, setTitle] = useState("");
  const [position, setPosition] = useState(0);
  const [status, setStatus] = useState("published");
  const [notify, setNotify] = useState(true);
  const [allowDownload, setAllowDownload] = useState(false);
  const [blockFileExport, setBlockFileExport] = useState(false);
  const [file, setFile] = useState(null);
  const [summaryFile, setSummaryFile] = useState(null);
  const [pending, setPending] = useState(false);
  const [phase, setPhase] = useState("");
  const [error, setError] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (!file || pending) return;
    setPending(true);
    setError(null);
    try {
      setPhase("Uploading and validating PDF…");
      const [managed, summaryManaged] = await Promise.all([
        managementApi.uploadFile({ kind: "pdf", file }),
        summaryFile ? managementApi.uploadFile({ kind: "pdf", file: summaryFile }) : Promise.resolve(null)
      ]);
      setPhase("Saving sheet…");
      await adminControlApi.createSheet(subject.id, {
        title,
        primary_file_id: managed.id,
        summary_file_id: summaryManaged?.id || null,
        position: Number(position),
        publish: status === "published",
        notify_students: status === "published" && notify,
        allow_download: allowDownload,
        block_file_export: blockFileExport
      });
      onCreated();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
      setPhase("");
    }
  }

  function choose(event) {
    const next = event.target.files?.[0] || null;
    if (next && (next.type !== "application/pdf" || !next.name.toLowerCase().endsWith(".pdf"))) {
      setError(new Error("Choose a valid PDF file."));
      setFile(null);
      return;
    }
    if (next && next.size > 50 * 1024 * 1024) {
      setError(new Error("The PDF exceeds the 50 MB upload limit."));
      setFile(null);
      return;
    }
    setFile(next);
    setError(null);
  }

  function chooseSummary(event) {
    const next = event.target.files?.[0] || null;
    if (next && (next.type !== "application/pdf" || !next.name.toLowerCase().endsWith(".pdf"))) {
      setError(new Error("Choose a valid summary PDF file."));
      setSummaryFile(null);
      return;
    }
    if (next && next.size > 50 * 1024 * 1024) {
      setError(new Error("The summary PDF exceeds the 50 MB upload limit."));
      setSummaryFile(null);
      return;
    }
    setSummaryFile(next);
    setError(null);
  }

  return (
    <form className="admin-sheet-form" onSubmit={submit}>
      <div className="admin-form-heading"><div><h3>Add sheet to {subject.title}</h3><p>The subject is fixed by this page and is never read from the file name. A draft is visible here and to no student.</p></div><span className="pill">Students see published sheets only</span></div>
      <div className="admin-form-grid"><label className="field"><span>Sheet name</span><input value={title} maxLength={220} required onChange={(event) => setTitle(event.target.value)} placeholder="Cell" /></label><label className="field"><span>Order / position</span><input type="number" min="0" max="1000000" value={position} onChange={(event) => setPosition(Number(event.target.value))} /></label><label className="field"><span>Status</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option value="draft">Draft</option><option value="published">Published</option></select></label></div>
      <label className="admin-file-drop"><span className="stat-icon"><Icon name="file" /></span><span><strong>{file ? file.name : "Choose PDF"}</strong><small>{file ? `${bytes(file.size)} · application/pdf` : "PDF only · maximum 50 MB · server signature validation"}</small></span><input type="file" accept="application/pdf,.pdf" required onChange={choose} /></label>
      <label className="admin-file-drop admin-summary-file-drop"><span className="stat-icon"><Icon name="book-open" /></span><span><strong>{summaryFile ? summaryFile.name : "Choose Sheet Summary PDF"}</strong><small>{summaryFile ? `${bytes(summaryFile.size)} · application/pdf` : "Optional · Normal Mode only · no Active Study"}</small></span><input type="file" accept="application/pdf,.pdf" onChange={chooseSummary} /></label>
      <div className="admin-form-checks"><label className="check-row"><input type="checkbox" checked={allowDownload} disabled={blockFileExport} onChange={(event) => setAllowDownload(event.target.checked)} /> Allow student download</label><label className="check-row"><input type="checkbox" checked={blockFileExport} onChange={(event) => setBlockFileExport(event.target.checked)} /> Block PDF downloads &amp; exports for this sheet and its future editions</label><label className="check-row"><input type="checkbox" checked={notify} disabled={status !== "published"} onChange={(event) => setNotify(event.target.checked)} /> Notify students after publishing</label></div>
      {pending && <div className="admin-upload-status" role="status"><progress />{phase}</div>}
      <AdminNotice error={error} />
      <button className="btn btn-primary" type="submit" disabled={!file || pending}>{pending ? "Working…" : status === "published" ? "Upload & publish" : "Save as draft"}</button>
    </form>
  );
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
  async function run(action, target = null, placement = null) { if (pending) return; setPending(action); setError(null); try { if (action === "replace") { const managed = await managementApi.uploadFile({ kind: "pdf", file: replacement }); if (edition === "lockin") await adminControlApi.replaceSheetLockinPdf(sheet.id, { expected_revision: sheet.revision, lockin_file_id: managed.id }); else await adminControlApi.replaceSheetPdf(sheet.id, { expected_revision: sheet.revision, primary_file_id: managed.id, notify_students: false }); setReplacement(null); } else if (action === "replace-summary") { const managed = await managementApi.uploadFile({ kind: "pdf", file: summaryReplacement }); await adminControlApi.replaceSheetSummaryPdf(sheet.id, { expected_revision: sheet.revision, summary_file_id: managed.id }, edition); setSummaryReplacement(null); } else if (action === "remove-summary") await adminControlApi.removeSheetSummaryPdf(sheet.id, sheet.revision, edition); else if (action === "remove-lockin") await adminControlApi.removeSheetLockinPdf(sheet.id, sheet.revision); else if (action === "reorder") await adminControlApi.reorderSheet(sheet.id, { expected_revision: sheet.revision, target_sheet_id: target.id, placement }); else if (action === "remove-pdf") await adminControlApi.removeSheetPdf(sheet.id, sheet.revision); else if (action === "delete") await adminControlApi.deleteSheet(sheet.id); else if (action === "details") await adminControlApi.updateSheet(sheet.id, { expected_revision: sheet.revision, title: title.trim(), position: Number(position) }); else if (action === "block-export" || action === "unblock-export") await adminControlApi.updateSheet(sheet.id, { expected_revision: sheet.revision, block_file_export: action === "block-export" }); else await adminControlApi.sheetAction(sheet.id, { expected_revision: sheet.revision, action, notify_students: false }); setConfirm(null); onChanged(); } catch (requestError) { setError(requestError); } finally { setPending(""); } }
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
              {edition === "lockin" && !editionRow.available ? <p className="form-alert">Add the Lock-in Edition PDF in Files before configuring Active Study for it.</p> : <ActiveStudySettings key={edition} sheet={sheet} edition={edition} onSaved={onChanged} />}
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

/** Reads the API envelope's field map so each input can show its own error. */
function fieldErrorMap(error) {
  const fields = error && typeof error === "object" && error.fields && typeof error.fields === "object" ? error.fields : null;
  if (!fields) return {};
  return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, Array.isArray(value) ? String(value[0]) : String(value)]));
}

function FieldError({ errors, field }) {
  if (!errors[field]) return null;
  return <small className="form-alert error" role="alert">{errors[field]}</small>;
}

/** Sends a page-boundary field only when it holds a real value, so a blank or half-loaded form never clears a saved setting. */
function activeStudyBoundaryBody(form) {
  const body = {};
  for (const key of ["total_pdf_pages", "excluded_start_pages", "excluded_end_pages"]) {
    const raw = String(form[key] ?? "").trim();
    if (raw !== "" && Number.isFinite(Number(raw))) body[key] = Number(raw);
  }
  return body;
}

function activeStudySettingsBody(form, edition) {
  const body = activeStudyBoundaryBody(form);
  if (edition === "university") {
    for (const key of ["questions_per_checkpoint", "final_exam_questions"]) {
      const raw = String(form[key] ?? "").trim();
      if (raw !== "" && Number.isInteger(Number(raw))) body[key] = Number(raw);
    }
  }
  return body;
}

function ActiveStudySettings({ sheet, edition = "university", onSaved }) {
  const data = useAsyncData(() => adminControlApi.activeStudySettings(sheet.id, edition), [sheet.id, edition]);
  const [form, setForm] = useState(null); const [pending, setPending] = useState(false); const [error, setError] = useState(null); const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState({ plan: null, error: null, loading: false });
  useEffect(() => { if (data.data) setForm({ enabled: Boolean(data.data.enabled), total_pdf_pages: data.data.total_pdf_pages ?? "", excluded_start_pages: data.data.excluded_start_pages ?? 0, excluded_end_pages: data.data.excluded_end_pages ?? 0, questions_per_checkpoint: data.data.questions_per_checkpoint ?? 15, final_exam_questions: data.data.final_exam_questions ?? 50 }); }, [data.data]);
  const previewKey = form ? JSON.stringify(activeStudySettingsBody(form, edition)) : "";
  useEffect(() => {
    if (!previewKey) return undefined;
    let cancelled = false; setPreview((current) => ({ ...current, loading: true }));
    const timer = setTimeout(async () => {
      try { const plan = await adminControlApi.previewActiveStudyPlan(sheet.id, JSON.parse(previewKey), edition); if (!cancelled) setPreview({ plan, error: null, loading: false }); }
      catch (requestError) { if (!cancelled) setPreview({ plan: null, error: requestError, loading: false }); }
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [sheet.id, edition, previewKey]);
  if (data.loading || !form) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const plan = data.data;
  // Preview is the backend's own planner, so these parts and page ranges are exactly what Save stores.
  const planned = preview.plan;
  const difficulties = planned ? plan.difficulties.map((row) => ({ ...row, ...(planned.difficulties.find((item) => item.difficulty === row.difficulty) || {}) })) : plan.difficulties;
  const totalPages = planned ? planned.total_pdf_pages : plan.total_pdf_pages;
  const excludedTotal = planned ? planned.excluded_start_pages + planned.excluded_end_pages : (plan.excluded_start_pages || 0) + (plan.excluded_end_pages || 0);
  const eligiblePages = planned ? planned.eligible_study_pages : plan.eligible_study_pages;
  // Editions are compared by study pages after exclusions, never by raw PDF page counts.
  const universityStudyPages = plan.parts_follow_university ? (planned?.university_eligible_study_pages ?? plan.university_eligible_study_pages ?? null) : null;
  const studyPagesMatch = planned ? planned.study_pages_match_university : plan.study_pages_match_university;
  const boundariesChanged = Number(form.total_pdf_pages || 0) !== Number(plan.total_pdf_pages || 0) || Number(form.excluded_start_pages || 0) !== Number(plan.excluded_start_pages || 0) || Number(form.excluded_end_pages || 0) !== Number(plan.excluded_end_pages || 0);
  // A sheet nobody has configured yet opens clean; a plan that cannot be built
  // is only reported once the admin enables it or edits a boundary, and it only
  // blocks the save that would enable it.
  const planBlocking = Boolean(preview.error) && (form.enabled || boundariesChanged);
  const errors = { ...(planBlocking ? fieldErrorMap(preview.error) : {}), ...fieldErrorMap(error) };
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function save(confirmed = false) {
    if (planBlocking && form.enabled) { setError(preview.error); return; }
    if (planned?.boundary_change_requires_confirmation && !confirmed) { setConfirm(true); return; }
    setPending(true); setError(null);
    try {
      await adminControlApi.updateActiveStudySettings(sheet.id, { expected_revision: plan.revision, enabled: form.enabled, ...activeStudySettingsBody(form, edition), confirm_boundary_change: confirmed }, edition);
      setConfirm(false); await data.reload(); onSaved();
    } catch (requestError) { setError(requestError); } finally { setPending(false); }
  }
  return <section className="admin-active-study" aria-label={`Active Study settings for ${sheet.title}`}><div className="admin-form-heading"><div><h3>Active Study settings — {plan.edition_label || "University Sheet"}</h3><p>Saved page boundaries and question content are validated by the backend.{plan.parts_follow_university ? " This edition keeps the University Sheet's part count and uses the sheet's one question bank." : ""}</p></div><span className={`pill ${form.enabled ? "status-published" : "status-draft"}`}>{form.enabled ? "Enabled" : "Disabled"}</span></div><label className="check-row"><input type="checkbox" checked={form.enabled} onChange={(event) => change("enabled", event.target.checked)} /> Enable Active Study for this sheet</label><div className="admin-form-grid"><label className="field"><span>Total PDF pages</span><input type="number" inputMode="numeric" min="1" max="10000" step="1" required={form.enabled} aria-invalid={Boolean(errors.total_pdf_pages)} value={form.total_pdf_pages} onChange={(event) => change("total_pdf_pages", event.target.value)} placeholder="22" />{Boolean(plan.pdf_total_pdf_pages) && <small>Prefilled from the uploaded {plan.edition_label || "University Sheet"} PDF ({plan.pdf_total_pdf_pages} pages).</small>}{plan.total_pdf_pages_source === "pdf" && <small>Calculated from the uploaded PDF ({plan.total_pdf_pages} pages) until you set one.</small>}<FieldError errors={errors} field="total_pdf_pages" /></label><ExclusionField label="Exclude from beginning" value={form.excluded_start_pages} onChange={(value) => change("excluded_start_pages", value)} error={errors.excluded_start_pages} /><ExclusionField label="Exclude from end" value={form.excluded_end_pages} onChange={(value) => change("excluded_end_pages", value)} error={errors.excluded_end_pages} /></div>{edition === "university" && <div className="admin-form-grid"><label className="field"><span>{difficulties[0]?.question_format === "pages" ? "Questions per test (standard style)" : "Questions per Part"}</span><input type="number" min="1" max={difficulties[0]?.question_format === "pages" ? "15" : "200"} step="1" value={form.questions_per_checkpoint} onChange={(event) => change("questions_per_checkpoint", event.target.value)} /><FieldError errors={errors} field="questions_per_checkpoint" /></label><label className="field"><span>Final Exam questions</span><input type="number" min="1" max="200" step="1" value={form.final_exam_questions} onChange={(event) => change("final_exam_questions", event.target.value)} /><FieldError errors={errors} field="final_exam_questions" /></label></div>}{totalPages != null && !preview.error && <div className="admin-active-study-summary"><strong>Total pages: {totalPages}</strong><span>Excluded: {excludedTotal}</span><span>Study pages: {eligiblePages}</span>{universityStudyPages != null && <span>University study pages: {universityStudyPages}</span>}<span>{boundariesChanged ? "Previewing unsaved boundaries" : "Saved boundaries"}</span></div>}{plan.parts_follow_university && studyPagesMatch === false && <p className="form-alert">This edition has a different number of study pages than the University Sheet. It keeps the same questions and part count, split evenly across its own study pages; exclude pages here if its study range should match.</p>}{plan.settings_inherited && <p className="form-alert">Following the University Sheet: Active Study is on and every page of this PDF is studied. Save to set this edition&apos;s own excluded pages.</p>}{planBlocking && !Object.keys(fieldErrorMap(preview.error)).length && <AdminNotice error={preview.error} />}<div className="admin-active-study-plans">{difficulties.map((difficulty) => <ActiveStudyDifficultyContent key={difficulty.difficulty} sheet={sheet} edition={edition} settingsRevision={plan.revision} difficulty={difficulty} activeStudyEnabled={plan.enabled} sharedBank={Boolean(plan.parts_follow_university)} onContentChanged={data.reload} />)}</div>{planned?.boundary_change_requires_confirmation && <p className="form-alert">Changing excluded pages changes Active Study part boundaries. Existing question configuration may no longer match this sheet.</p>}{!Object.keys(fieldErrorMap(error)).length && <AdminNotice error={error} />}<button className="btn btn-primary compact" type="button" disabled={pending || preview.loading || (planBlocking && form.enabled)} onClick={() => save()}>{pending ? "Saving…" : "Save Active Study settings"}</button><ConfirmDialog busy={Boolean(pending)} open={confirm} title="Update Active Study boundaries?" message="Changing these boundaries may make existing question configuration incompatible. Existing JSON is retained and will be marked Needs Review when its structure no longer matches." confirmLabel={pending ? "Saving…" : "Save changes"} onCancel={() => setConfirm(false)} onConfirm={() => save(true)} /></section>;
}

function ActiveStudyDifficultyContent({ sheet, edition = "university", settingsRevision = 0, difficulty, activeStudyEnabled, sharedBank = false, onContentChanged }) {
  const data = useAsyncData(() => adminControlApi.activeStudyQuestions(sheet.id, difficulty.difficulty, edition), [sheet.id, difficulty.difficulty, edition, settingsRevision]);
  const [editor, setEditor] = useState(false); const [preview, setPreview] = useState(false); const [confirmDelete, setConfirmDelete] = useState(false); const [pending, setPending] = useState(false); const [error, setError] = useState(null);
  const fallback = difficulty.content || { status: "not_configured", checkpoint_question_count: 0, checkpoint_question_target: difficulty.number_of_parts * difficulty.questions_per_checkpoint, final_exam_question_count: 0, final_exam_question_target: difficulty.final_exam_questions, revision: 0 };
  const content = data.data?.content || fallback;
  const readinessReason = content.readiness?.reason || difficulty.readiness?.reason || "Questions have not been configured.";
  const pageBank = difficulty.question_format === "pages";
  const targetQuestions = pageBank ? 15 : difficulty.questions_per_checkpoint;
  const displayRanges = pageBank ? bankPageNumbers(difficulty.page_ranges).map((page) => ({ part: page, start_page: page, end_page: page })) : difficulty.page_ranges;
  const payloadParts = pageBank ? (data.data?.content?.payload?.pages || []).map((page) => ({ part: page.page, questions: page.questions })) : (data.data?.content?.payload?.parts || []);
  const completeAggregate = Number(content.checkpoint_question_count) >= Number(content.checkpoint_question_target);
  const partCount = (part) => payloadParts.length ? payloadParts.find((item) => Number(item.part) === Number(part))?.questions?.length || 0 : completeAggregate ? targetQuestions : 0;
  const finalCount = data.data?.content?.payload?.final_exam?.questions?.length ?? content.final_exam_question_count ?? 0;
  async function remove() { setPending(true); setError(null); try { await adminControlApi.deleteActiveStudyQuestions(sheet.id, difficulty.difficulty, content.revision, edition); setConfirmDelete(false); setPreview(false); await data.reload(); await onContentChanged(); } catch (requestError) { setError(requestError); } finally { setPending(false); } }
  return <article className="admin-active-study-difficulty"><header><div><h4>{humanize(difficulty.difficulty)}</h4><p>{pageBank ? `${displayRanges.length} pages · 15 questions per page · customization available` : `${difficulty.number_of_parts} parts · ${difficulty.target_pages_per_part} target pages per part`}</p></div><span className={`creator-badge active-study-status-${content.status}`}>{humanize(content.status)}</span></header>{content.status !== "ready" && <p className="form-alert">Active Study is not ready: {readinessReason}</p>}<div className="admin-active-study-readiness-list">{displayRanges.map((range) => { const count = partCount(range.part); const missing = Math.max(0, targetQuestions - count); return <div key={range.part}><span><strong>{pageBank ? "Page" : "Part"} {range.part}</strong><small>Pages {range.start_page}–{range.end_page}</small></span><b>{count} / {targetQuestions} questions</b><em className={missing ? "is-missing" : "is-ready"}>{missing ? `Needs ${missing} question${missing === 1 ? "" : "s"}` : "Ready"}</em></div>; })}<div><span><strong>Final Exam</strong><small>All eligible pages</small></span><b>{finalCount} / {difficulty.final_exam_questions} questions</b><em className={finalCount < difficulty.final_exam_questions ? "is-missing" : "is-ready"}>{finalCount < difficulty.final_exam_questions ? `Needs ${difficulty.final_exam_questions - finalCount} question${difficulty.final_exam_questions - finalCount === 1 ? "" : "s"}` : "Ready"}</em></div></div>{data.loading && <small>Loading question content…</small>}{data.error && <AdminNotice error={data.error} />}{error && <AdminNotice error={error} />}{content.status === "needs_review" && <p className="form-alert">Page boundaries changed after this import. Review and replace this JSON before using it.</p>}{sharedBank && <p className="admin-active-study-rules">Questions are shared with the University Sheet. Import or replace them on the University Sheet tab.</p>}{difficulty.plan_available === false && <p className="form-alert error">Active Study parts cannot be calculated yet — {difficulty.plan_error || "check the page settings above."}</p>}{difficulty.plan_available !== false && !difficulty.prompt_template_supported && <p className="form-alert error">This sheet produces {difficulty.number_of_parts} Active Study parts. A matching prompt template is not configured yet.</p>}<div className="admin-active-study-content-actions"><ActiveStudyCopyPromptButton difficulty={difficulty} enabled={activeStudyEnabled} />{!sharedBank && <button className="btn btn-primary compact" type="button" disabled={data.loading} onClick={() => { setEditor(true); setPreview(false); }}>{content.revision ? "Edit / Replace JSON" : "Import JSON"}</button>}{content.revision > 0 && <><button className="btn btn-soft compact" type="button" onClick={() => { setPreview((value) => !value); setEditor(false); }}>{preview ? "Close preview" : "Preview"}</button>{!sharedBank && <button className="btn btn-danger compact" type="button" disabled={pending} onClick={() => setConfirmDelete(true)}>Delete content</button>}</>}</div>{editor && <ActiveStudyJsonEditor sheet={sheet} edition={edition} difficulty={difficulty} existingPayload={data.data?.content?.payload || null} expectedRevision={content.revision} onCancel={() => setEditor(false)} onSaved={async () => { setEditor(false); await data.reload(); await onContentChanged(); }} />}{preview && data.data?.content?.payload && <ActiveStudyQuestionPreview payload={data.data.content.payload} pageRanges={difficulty.page_ranges} />}<ConfirmDialog busy={Boolean(pending)} open={confirmDelete} title={`Delete ${humanize(difficulty.difficulty)} Active Study questions?`} message="Only this difficulty's JSON questions will be deleted. Active Study settings, other difficulties, the sheet, and its PDF remain unchanged." confirmLabel={pending ? "Deleting…" : "Delete content"} onCancel={() => setConfirmDelete(false)} onConfirm={remove} /></article>;
}

/**
 * Copies the difficulty's prompt, built from the plan currently on screen.
 *
 * The prompt is always produced here rather than fetched, so an administrator
 * can still read and copy it by hand when the browser refuses clipboard
 * access -- which it does routinely, for reasons that are nothing to do with
 * this page. The fallback is therefore shown, focused and selected rather than
 * left to be noticed.
 */
function ActiveStudyCopyPromptButton({ difficulty, enabled }) {
  const [status, setStatus] = useState(""); const [showPrompt, setShowPrompt] = useState(false);
  const promptRef = useRef(null);
  const plan = { questionFormat: difficulty.question_format, difficulty: difficulty.difficulty, numberOfParts: difficulty.number_of_parts, pageRanges: difficulty.page_ranges, questionsPerPart: difficulty.questions_per_checkpoint, finalExamQuestions: difficulty.final_exam_questions };
  let prompt = ""; let planError = null;
  if (difficulty.plan_available === false) planError = difficulty.plan_error || "Active Study parts cannot be calculated yet.";
  else try { prompt = buildActiveStudyJsonPrompt(plan); } catch (error) { planError = error instanceof Error ? error.message : "Active Study plan is invalid."; }
  useEffect(() => { if (showPrompt && promptRef.current) { promptRef.current.focus(); promptRef.current.select(); } }, [showPrompt]);
  async function copy() {
    if (!prompt) return;
    const copied = await copyTextToClipboard(prompt);
    setStatus(copied ? "Prompt copied" : "Your browser blocked the clipboard. The prompt is selected below — press Ctrl+C.");
    setShowPrompt(!copied);
  }
  return <><button className="btn btn-soft compact" type="button" disabled={!enabled || Boolean(planError)} onClick={copy}>Copy JSON Prompt</button>{Boolean(prompt) && <button className="btn btn-soft compact" type="button" onClick={() => setShowPrompt((value) => !value)}>{showPrompt ? "Hide prompt" : "Show prompt"}</button>}{!enabled && <small className="admin-active-study-copy-status">Enable Active Study to copy its prompt.</small>}{planError && <small className="form-alert error">{planError}</small>}{status && <small className="admin-active-study-copy-status" role="status">{status}</small>}{showPrompt && prompt && <label className="field admin-active-study-copy-fallback"><span>{difficulty.question_format === "pages" ? `${bankPageNumbers(difficulty.page_ranges).length} pages` : `${difficulty.number_of_parts} parts`} · Copy this prompt</span><textarea ref={promptRef} readOnly value={prompt} onFocus={(event) => event.target.select()} /></label>}</>;
}

function ActiveStudyValidationErrors({ error }) {
  const errors = Array.isArray(error?.payload?.errors) ? error.payload.errors : [];
  if (!errors.length) return <AdminNotice error={error} />;
  return <div className="form-alert error" role="alert"><strong>JSON needs correction.</strong><ul>{errors.slice(0, 12).map((item, index) => <li key={`${item.path}-${index}`}><b>{item.path || "JSON"}</b>: {item.message}</li>)}</ul></div>;
}

function ActiveStudyJsonEditor({ sheet, edition = "university", difficulty, existingPayload, expectedRevision, onCancel, onSaved }) {
  const [text, setText] = useState(() => JSON.stringify(existingPayload || { [difficulty.question_format === "pages" ? "pages" : "parts"]: [], final_exam: { questions: [] } }, null, 2)); const [validation, setValidation] = useState(null); const [validatedText, setValidatedText] = useState(""); const [pending, setPending] = useState(""); const [error, setError] = useState(null);
  async function validate() { setPending("validate"); setError(null); setValidation(null); try { const payload = JSON.parse(text); const result = await adminControlApi.validateActiveStudyQuestions(sheet.id, difficulty.difficulty, payload, edition); setValidation(result); setValidatedText(text); } catch (requestError) { setValidatedText(""); setError(requestError instanceof SyntaxError ? new Error(`Invalid JSON syntax: ${requestError.message}`) : requestError); } finally { setPending(""); } }
  async function save() { if (!validation || text !== validatedText) { setError(new Error("Validate the current JSON before saving.")); return; } setPending("save"); setError(null); try { await adminControlApi.saveActiveStudyQuestions(sheet.id, difficulty.difficulty, { expected_revision: expectedRevision, payload: JSON.parse(text) }, edition); await onSaved(); } catch (requestError) { setError(requestError); } finally { setPending(""); } }
  return <section className="admin-active-study-editor"><div><h5>{expectedRevision ? `Replace ${humanize(difficulty.difficulty)} JSON` : `Import ${humanize(difficulty.difficulty)} JSON`}</h5><p>{difficulty.question_format === "pages" ? `Paste every eligible PDF page with 15 questions each, plus ${difficulty.final_exam_questions} final-exam questions.` : `Paste exactly ${difficulty.number_of_parts} parts with ${difficulty.questions_per_checkpoint} questions each, plus ${difficulty.final_exam_questions} final-exam questions.`} MCQ and True/False can be mixed in any ratio.</p></div><label className="field admin-json-field"><span>Paste JSON</span><textarea spellCheck="false" value={text} onChange={(event) => { setText(event.target.value); setValidation(null); setValidatedText(""); }} /></label><div className="admin-active-study-content-actions"><button className="btn btn-soft compact" type="button" onClick={onCancel} disabled={Boolean(pending)}>Cancel</button><button className="btn btn-primary compact" type="button" disabled={!text.trim() || Boolean(pending)} onClick={validate}>{pending === "validate" ? "Validating…" : "Validate"}</button><button className="btn btn-primary compact" type="button" disabled={!validation || text !== validatedText || Boolean(pending)} onClick={save}>{pending === "save" ? "Saving…" : "Save"}</button></div>{validation && <><div className="admin-validation"><strong>Valid JSON</strong><span>{difficulty.question_format === "pages" ? `${bankPageNumbers(difficulty.page_ranges).length} Pages` : `${difficulty.number_of_parts} Parts`} · {validation.checkpoint_question_count} Checkpoint Questions · {validation.final_exam_question_count} Final Exam Questions</span></div><ActiveStudyQuestionPreview payload={validation.payload} pageRanges={difficulty.page_ranges} /></>}<ActiveStudyValidationErrors error={error} /></section>;
}

function ActiveStudyQuestionPreview({ payload, pageRanges }) {
  const pageBank = Array.isArray(payload?.pages);
  const [section, setSection] = useState(() => `part-${pageBank ? payload.pages[0]?.page : 1}`); const parts = pageBank ? payload.pages.map((page) => ({ part: page.page, questions: page.questions })) : Array.isArray(payload?.parts) ? payload.parts : []; const finalQuestions = Array.isArray(payload?.final_exam?.questions) ? payload.final_exam.questions : []; const currentPart = parts.find((part) => `part-${part.part}` === section); const questions = currentPart ? currentPart.questions : finalQuestions; const range = currentPart ? pageRanges.find((item) => item.part === currentPart.part) : null;
  return <section className="admin-active-study-preview"><div className="admin-active-study-content-actions">{parts.map((part) => <button key={part.part} className={`btn btn-soft compact ${section === `part-${part.part}` ? "is-active" : ""}`} type="button" onClick={() => setSection(`part-${part.part}`)}>{pageBank ? "Page" : "Part"} {part.part}</button>)}<button className={`btn btn-soft compact ${section === "final" ? "is-active" : ""}`} type="button" onClick={() => setSection("final")}>Final exam</button></div><p>{currentPart ? (pageBank ? `Page ${currentPart.part} · ${questions.length} questions` : `Part ${currentPart.part} · Pages ${range?.start_page}–${range?.end_page} · ${questions.length} questions`) : `Final exam · ${questions.length} questions`}</p><div className="admin-active-study-preview-list">{questions.map((question, index) => <details key={index}><summary>Q{index + 1}. {question.question}</summary><div>{question.type === "true_false" ? <p>True / False</p> : <ol type="A">{["A", "B", "C", "D"].map((key) => <li key={key} className={question.correct_answer === key ? "is-correct" : ""}>{question.options?.[key]}</li>)}</ol>}<p><strong>Correct answer:</strong> {question.type === "true_false" ? String(question.correct_answer) : question.correct_answer}</p><p><strong>Explanation:</strong> {question.explanation}</p></div></details>)}</div></section>;
}

function QuestionsArea({ canManage }) {
  const { params, open, back } = useContentLocation();
  const subjectId = params.get("subject"); const sheetId = params.get("sheet");
  if (!subjectId) return <SubjectBrowser onSelect={(subject) => open("subject", subject.id)} purpose="question sheets" />;
  if (!sheetId) return <SheetList subject={{ id: subjectId }} canManage={false} selectMode onSelectSheet={(sheet) => open("sheet", sheet.id)} onBack={() => back("subject", "sheet")} />;
  return <QuestionList key={sheetId} subject={{ id: subjectId }} sheet={{ id: sheetId }} canManage={canManage} onBack={() => back("sheet")} />;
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
  return <section className="admin-content-section"><BreadcrumbButton onClick={onBack}>{subjectTitle}</BreadcrumbButton><div className="admin-content-toolbar"><div><h2>{sheetDetail.title || "Sheet"}</h2><p>{data.data ? `${data.data.count} questions · ${Object.entries(data.data.type_counts).map(([key, value]) => `${value} ${humanize(key)}`).join(" · ") || "No types"}` : "Loading question summary…"}</p></div>{canManage && <button className="btn btn-primary" type="button" onClick={() => { setManualOpen(false); setImportOpen((value) => value === "ai-sheet" ? "" : "ai-sheet"); }}><Icon name="plus" size={17} />{importOpen === "ai-sheet" ? "Close importer" : "Import questions"}</button>}{canManage && <button className="btn btn-primary" type="button" onClick={() => { setManualOpen(false); setImportOpen((value) => value === "exam" ? "" : "exam"); }}><Icon name="plus" size={17} />{importOpen === "exam" ? "Close years importer" : "Add years questions"}</button>}{canManage && <button className="btn btn-soft" type="button" onClick={() => { setImportOpen(""); setManualOpen((value) => !value); }}><Icon name="plus" size={17} />{manualOpen ? "Close editor" : "Add custom exam question"}</button>}</div>{manualOpen && <ExamQuestionCreator sheet={sheetDetail} onSaved={() => { setManualOpen(false); change("source", "exam"); data.reload(); }} />}{importOpen && <QuestionImporter key={importOpen} source={importOpen} sheet={sheetDetail} onImported={() => { const imported = importOpen; setImportOpen(""); if (imported === "exam") change("source", "exam"); data.reload(); }} />}<div className="admin-question-filters"><label className="field"><span>Source</span><select value={filters.source} onChange={(event) => change("source", event.target.value)}><option value="">All</option><option value="ai-sheet">AI Sheet</option><option value="exam">Exam questions</option></select></label><label className="field"><span>Search</span><input type="search" value={filters.query} onChange={(event) => change("query", event.target.value)} /></label><label className="field"><span>Topic</span><input value={filters.topic} onChange={(event) => change("topic", event.target.value)} /></label><label className="field"><span>Type</span><select value={filters.type} onChange={(event) => change("type", event.target.value)}><option value="">All</option>{["single_choice", "true_false", "multiple_select"].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label><label className="field"><span>Status</span><select value={filters.status} onChange={(event) => change("status", event.target.value)}><option value="">All</option>{["draft", "in_review", "published", "rejected", "retired"].map((value) => <option key={value} value={value}>{humanize(value)}</option>)}</select></label><label className="field"><span>Difficulty</span><select value={filters.difficulty} onChange={(event) => change("difficulty", event.target.value)}><option value="">All</option>{["easy", "medium", "hard"].map((value) => <option key={value}>{humanize(value)}</option>)}</select></label></div>{error && <AdminNotice error={error} />}{canManage && results.length > 0 && <div className="admin-bulk-bar"><label className="check-row"><input type="checkbox" checked={allSelected} onChange={() => setSelected(allSelected ? selected.filter((id) => !results.some((item) => item.id === id)) : [...new Set([...selected, ...results.map((item) => item.id)])])} /> Select all</label><span>{selected.length} selected</span><button className="btn btn-soft compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => bulk("publish")}>Publish</button><button className="btn btn-soft compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => bulk("unpublish")}>Unpublish</button><label className="field compact-field"><span>Move to</span><select value={targetSheetId} onChange={(event) => setTargetSheetId(event.target.value)}><option value="">Choose sheet</option>{(sheetOptions.data?.results || []).filter((item) => item.id !== sheet.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><button className="btn btn-soft compact" disabled={!selected.length || !targetSheetId || Boolean(pending)} type="button" onClick={() => bulk("move")}>Move</button><button className="btn btn-danger compact" disabled={!selected.length || Boolean(pending)} type="button" onClick={() => setConfirm("delete")}>Archive selected</button></div>}{data.loading ? <LoadingPanel variant="admin-list" /> : data.error ? <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /> : <div className={`admin-question-list${data.refreshing ? " is-refreshing" : ""}`}>{results.length ? results.map((question, index) => <article key={question.id}><label className="admin-question-select"><input type="checkbox" checked={selected.includes(question.id)} onChange={() => setSelected((current) => current.includes(question.id) ? current.filter((id) => id !== question.id) : [...current, question.id])} /><span>Q{index + 1}</span></label><div className="admin-question-copy"><h3>{question.question}</h3><p>{question.source === "exam" ? "Exam" : "AI Sheet"} · {humanize(question.question_type)} · {humanize(question.difficulty)}{question.topic ? ` · ${question.topic}` : ""}</p><small>{question.explanation || "No explanation"}</small></div><div className="admin-question-meta"><span className={`pill status-${question.workflow_status}`}>{humanize(question.workflow_status)}</span>{canManage && <button className="btn btn-soft compact" type="button" onClick={() => setEditing(editing === question.id ? null : question.id)}><Icon name="pencil" size={15} />Edit</button>}{canManage && <button className="btn btn-danger compact" type="button" onClick={() => { setSelected([question.id]); setConfirm("delete"); }}><Icon name="trash" size={15} />Archive</button>}</div>{editing === question.id && <QuestionEditor question={question} sheet={data.data.sheet} onSaved={() => { setEditing(null); data.reload(); }} />}</article>) : <EmptyState title="No questions found" text="Add a custom exam question, import a batch, or change the filters." />}</div>}<ConfirmDialog busy={Boolean(pending)} open={confirm === "delete"} title={`Archive ${selected.length} questions?`} message="The questions will be retired from future quizzes. Student attempts, Review Bank entries, analytics, and immutable question versions remain intact." confirmLabel={pending ? "Working…" : "Archive questions"} onCancel={() => setConfirm(null)} onConfirm={() => bulk("delete")} /></section>;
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
  const [preset, setPreset] = useState("standard"); const [counts, setCounts] = useState(QUESTION_PRESETS.standard); const [mixSpecified, setMixSpecified] = useState(false); const [text, setText] = useState(() => JSON.stringify(templatePayload(QUESTION_PRESETS.standard), null, 2)); const [payload, setPayload] = useState(null); const [validation, setValidation] = useState(null); const [validatedToken, setValidatedToken] = useState(""); const [pending, setPending] = useState(""); const [error, setError] = useState(null); const [message, setMessage] = useState(""); const [promptText, setPromptText] = useState("");
  const total = Number(counts.mcq) + Number(counts.true_false) + Number(counts.multiple_select);
  function selectPreset(value) { const next = QUESTION_PRESETS[value]; setPreset(value); setCounts({ ...next }); setMixSpecified(true); setValidation(null); }
  function generate() { const next = templatePayload(counts); setPayload(next); setText(JSON.stringify(next, null, 2)); setValidation(null); setValidatedToken(""); setMessage(`Generated a ${total}-question JSON template.`); }
  function setDraft(next) { setPayload(next); setText(JSON.stringify(next, null, 2)); setValidation((current) => current ? { ...current, valid: false, dirty: true } : current); setValidatedToken(""); }
  // Same clipboard reality as the Active Study prompt: try the API, fall back
  // to a selection copy, and only then ask the administrator to copy by hand.
  async function copyPrompt() { const text = aiPrompt(counts, mixSpecified, source); const copied = await copyTextToClipboard(text); if (copied) { setError(null); setMessage("AI prompt copied. Paste it into ChatGPT with the lecture."); return; } setPromptText(text); setMessage(""); setError(new Error("Your browser blocked the clipboard. The prompt is shown below — select it and press Ctrl+C.")); }
  async function validate() { setPending("validate"); setError(null); try { const parsed = JSON.parse(text); const result = await adminControlApi.validateQuestionImport(sheet.id, parsed); setPayload(parsed); setValidation(result); setValidatedToken(JSON.stringify(parsed)); setMessage("Validation passed. Review every question before importing."); } catch (requestError) { setValidation(null); setValidatedToken(""); setError(requestError instanceof SyntaxError ? new Error(`Invalid JSON syntax: ${requestError.message}`) : requestError); } finally { setPending(""); } }
  async function commit(publish) { if (!payload || JSON.stringify(payload) !== validatedToken) { setError(new Error("Validate the latest edited JSON before importing.")); return; } setPending(publish ? "publish" : "draft"); setError(null); try { await adminControlApi.importQuestions(sheet.id, payload, publish, source); onImported(); } catch (requestError) { setError(requestError); } finally { setPending(""); } }
  async function upload(event) { const file = event.target.files?.[0]; if (!file) return; if (!file.name.toLowerCase().endsWith(".json") || file.size > 2 * 1024 * 1024) { setError(new Error("Choose a JSON file smaller than 2 MB.")); return; } const content = await file.text(); setText(content); setPayload(null); setValidation(null); setValidatedToken(""); setMessage(`${file.name} loaded. Validate it before import.`); }
  return <section className="admin-importer"><div className="admin-importer-heading"><div><h3>{source === "exam" ? "Years questions import" : "Question import"}</h3><p>{source === "exam" ? "These questions are filed under Exam Questions (previous years) for this sheet. " : ""}The template is generated on this device. The whole batch is validated and committed together.</p></div><span className="pill">lockin_questions_v1</span></div><RadioGroup className="admin-preset-list" label="Question mix preset" value={preset} onChange={selectPreset}>{Object.entries(QUESTION_PRESETS).map(([key, value]) => <RadioOption className={preset === key ? "active" : ""} key={key} value={key}><strong>{value.label}</strong><small>{value.mcq} MCQ · {value.true_false} T/F · {value.multiple_select} Multi</small></RadioOption>)}</RadioGroup><div className="admin-count-grid">{[["mcq", "MCQ"], ["true_false", "True / False"], ["multiple_select", "Multiple Select"]].map(([key, label]) => <label className="field" key={key}><span>{label}</span><input type="number" min="0" max="200" value={counts[key]} onChange={(event) => { setPreset("custom"); setMixSpecified(true); setCounts((current) => ({ ...current, [key]: Number(event.target.value) })); }} /></label>)}</div><div className="admin-template-actions"><button className="btn btn-soft" type="button" disabled={total < 1 || total > 200} onClick={generate}>Generate template</button><button className="btn btn-outline" type="button" disabled={total < 1 || total > 200} onClick={copyPrompt}><Icon name="sparkles" size={17} />Copy AI prompt</button><label className="btn btn-soft admin-file-button">Upload JSON<input type="file" accept="application/json,.json" onChange={(event) => void upload(event)} /></label></div>{message && <AdminNotice message={message} />}<label className="field admin-json-field"><span>Paste JSON</span><textarea spellCheck="false" value={text} onChange={(event) => { setText(event.target.value); setPayload(null); setValidation(null); setValidatedToken(""); }} /></label><button className="btn btn-primary" type="button" disabled={!text.trim() || Boolean(pending)} onClick={validate}>{pending === "validate" ? "Validating…" : "Validate JSON"}</button><AdminNotice error={error} />{promptText && <label className="field admin-active-study-copy-fallback"><span>Copy this AI prompt</span><textarea readOnly value={promptText} onFocus={(event) => event.target.select()} /></label>}{validation && payload && <section className="admin-validation"><div className="admin-validation-summary"><div><Icon name={validation.valid ? "check" : "activity"} /><span><strong>{validation.valid ? `${validation.question_count} questions detected` : "Preview changed — validate again"}</strong><small>{Object.entries(validation.type_counts).map(([key, value]) => `${value} ${humanize(key)}`).join(" · ")}</small></span></div><span>{validation.warnings.length} warnings</span></div>{validation.warnings.length > 0 && <ul>{validation.warnings.map((warning, index) => <li key={index}>Question {warning.index + 1}: {warning.message}</li>)}</ul>}<div className="admin-import-preview">{payload.questions.map((question, index) => <ImportQuestionEditor key={index} question={question} index={index} onChange={(updated) => setDraft({ ...payload, questions: payload.questions.map((item, itemIndex) => itemIndex === index ? updated : item) })} onRemove={() => setDraft({ ...payload, questions: payload.questions.filter((_, itemIndex) => itemIndex !== index) })} />)}</div><div className="admin-import-actions"><button className="btn btn-soft" type="button" disabled={Boolean(pending) || !validation.valid} onClick={() => commit(false)}>{pending === "draft" ? "Importing…" : "Save as draft"}</button><button className="btn btn-primary" type="button" disabled={Boolean(pending) || !validation.valid} onClick={() => commit(true)}>{pending === "publish" ? "Publishing…" : "Import & publish"}</button></div></section>}</section>;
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
