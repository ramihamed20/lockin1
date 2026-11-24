import "./study-assistance-admin.css";
import { CompanionImportPanel } from "./CompanionImportPanel.jsx";
import { companionImportCopy } from "../../lib/companionImport.js";
import { useEffect, useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { studyAssistanceAdminApi } from "../../api/studyAssistance.js";

const emptyIdea = () => ({ id: "", page: "", kind: "understand", teaser: "", question: "", explanation: "", followup_question: "", followup_answer: "", position: 0, is_published: false, revision: 1 });
const TEXT_FIELDS = /** @type {Array<[string, number, number]>} */ ([
  ["question", 1000, 2], ["explanation", 5000, 5], ["followup_question", 1000, 2], ["followup_answer", 3000, 4]
]);

export function StudyAssistancePanel({ sheet }) {
  const { t, locale } = useI18n();
  const [reloadVersion, setReloadVersion] = useState(0);
  const importCopy = companionImportCopy[locale] || companionImportCopy.en;
  const [edition, setEdition] = useState("university"), [view, setView] = useState("study");
  const [listingPage, setListingPage] = useState(1);
  const [data, setData] = useState(/** @type {any} */ ({
    key: "", results: [], version_id: "", available: false, page_count: null,
    published_count: 0, published_page_count: 0, draft_count: 0, total_count: 0,
    page_size: 100, has_next: false, next_position: 0
  }));
  const [draft, setDraft] = useState(emptyIdea);
  const [loading, setLoading] = useState(true), [pending, setPending] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const key = [sheet.id, edition, view].join("/");
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setMessage(""); setDraft(emptyIdea());
    studyAssistanceAdminApi.list(sheet.id, { edition, view, page: listingPage, signal: controller.signal }).then((body) => {
      if (!controller.signal.aborted) { setData({ ...body, key }); setLoading(false); }
    }, () => { if (!controller.signal.aborted) { setError(t("studyCompanion.admin.loadFailed")); setLoading(false); } });
    return () => controller.abort();
  // The request is scoped by sheet/edition/view; translation changes do not reload a draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, sheet.id, edition, view, listingPage, reloadVersion]);
  const ready = !loading && data.key === key && data.available;
  const rows = data.key === key ? data.results : [];
  const publishedCount = data.published_count ?? 0;
  const publishedPageCount = data.published_page_count ?? 0;
  const unpublishedCount = data.draft_count ?? 0;
  const totalCount = data.total_count ?? 0;
  const listPageCount = Math.max(1, Math.ceil(totalCount / (data.page_size || 100)));
  const coverageCopy = locale === "ar"
    ? `منشورة: ${publishedCount} · صفحات مرتبطة: ${publishedPageCount}${data.page_count ? " من " + data.page_count : ""} · مسودات: ${unpublishedCount}`
    : `Published: ${publishedCount} · Pages linked: ${publishedPageCount}${data.page_count ? " of " + data.page_count : ""} · Drafts: ${unpublishedCount}`;
  function change(name, value) { setDraft((current) => ({ ...current, [name]: value })); setMessage(""); }
  async function save(event) {
    event.preventDefault();
    if (pending || !ready) return;
    setPending(true); setError(""); setMessage("");
    const body = {
      source_version_id: data.version_id, edition, view,
      page: draft.page === "" ? null : Number(draft.page),
      kind: draft.kind, teaser: draft.teaser, question: draft.question,
      explanation: draft.explanation, followup_question: draft.followup_question,
      followup_answer: draft.followup_answer, position: Number(draft.position),
      is_published: draft.is_published,
      ...(draft.id ? { expected_revision: draft.revision } : {})
    };
    try {
      const saved = await studyAssistanceAdminApi.save(sheet.id, draft.id, body);
      setDraft({ ...saved, page: saved.page ?? "" });
      setMessage(t("studyCompanion.admin.saved"));
      try {
        const refreshed = await studyAssistanceAdminApi.list(sheet.id, { edition, view, page: listingPage });
        setData({ ...refreshed, key });
      } catch {
        // A failed refresh must not misreport an already committed save as a failure.
        setData((current) => ({ ...current, results: [...current.results.filter((row) => row.id !== saved.id), saved].sort((a, b) => a.position - b.position) }));
      }
    } catch (failure) { setError(failure?.message || t("studyCompanion.saveFailed")); }
    finally { setPending(false); }
  }
  return <section className="admin-assistance" aria-label={t("studyCompanion.admin.title")}>
    <header><h4>{t("studyCompanion.admin.title")}</h4><p>{t("studyCompanion.admin.description")}</p></header>
    <div className="admin-assistance-scopes">
      <label className="field"><span>{t("studyCompanion.admin.edition")}</span><select disabled={pending} value={edition} onChange={(event) => { setEdition(event.target.value); setListingPage(1); }}><option value="university">{t("studyCompanion.admin.university")}</option><option value="lockin">{t("studyCompanion.admin.lockin")}</option></select></label>
      <label className="field"><span>{t("studyCompanion.admin.view")}</span><select disabled={pending} value={view} onChange={(event) => { setView(event.target.value); setListingPage(1); }}><option value="study">{t("studyCompanion.admin.study")}</option><option value="summary">{t("studyCompanion.admin.summary")}</option></select></label>
    </div>
    {loading && <p role="status">{t("studyCompanion.loading")}</p>}
    {error && <p className="form-alert error" role="alert">{error}</p>}
    {message && <p className="form-alert success" role="status">{message}</p>}
    {!loading && data.key === key && !data.available && <p className="form-alert">{t("studyCompanion.admin.addPdf")}</p>}
    {ready && <>
      <div className="admin-assistance-coverage" role="status" aria-live="polite">
        <strong>{locale === "ar" ? "جاهزية رفيق الدراسة" : "Companion content readiness"}</strong>
        <span>{coverageCopy}</span>
        {!publishedCount && <small>{locale === "ar" ? "لن يرى الطالب محتوى خاصًا بالشيت حتى تنشر البطاقات بعد مراجعتها. ستبقى النصائح الدراسية العامة متاحة." : "Students will only see general study tips until reviewed cards are published for this sheet."}</small>}
      </div>
      <CompanionImportPanel key={key} sheet={sheet} edition={edition} view={view} onImported={() => { setListingPage(1); setReloadVersion(value => value + 1); }} />
      <div className="admin-assistance-list">{rows.length ? rows.map((row) => <button type="button" key={row.id} disabled={pending} onClick={() => { setDraft({ ...row, page: row.page ?? "" }); setError(""); setMessage(""); }} aria-pressed={draft.id === row.id}><span dir="auto">{row.question}</span><small>{row.page === null ? t("studyCompanion.admin.sheetWide") : t("studyCompanion.admin.page") + " " + row.page} · {t(row.is_published ? "studyCompanion.admin.published" : "studyCompanion.admin.draft")}</small></button>) : <p>{t("studyCompanion.admin.empty")}</p>}</div>
      <div className="admin-assistance-scopes" role="navigation" aria-label={locale === "ar" ? "صفحات قائمة البطاقات" : "Card list pages"}>
        <button type="button" className="btn btn-soft" disabled={pending || loading || listingPage <= 1} onClick={() => setListingPage((current) => Math.max(1, current - 1))}>{locale === "ar" ? "السابق" : "Previous"}</button>
        <span aria-live="polite">{locale === "ar" ? `دفعة ${listingPage} من ${listPageCount} · إجمالي ${totalCount} بطاقة` : `Batch ${listingPage} of ${listPageCount} · ${totalCount} cards total`}</span>
        <button type="button" className="btn btn-soft" disabled={pending || loading || !data.has_next} onClick={() => setListingPage((current) => current + 1)}>{locale === "ar" ? "التالي" : "Next"}</button>
      </div>
      <button type="button" className="btn btn-soft" disabled={pending} onClick={() => { setDraft({ ...emptyIdea(), position: data.next_position ?? 0 }); setError(""); setMessage(""); }}>{t("studyCompanion.admin.new")}</button>
      <form onSubmit={save} className="admin-assistance-form">
        <h5>{t(draft.id ? "studyCompanion.admin.edit" : "studyCompanion.admin.new")}</h5>
        <fieldset disabled={pending}>
          <div className="admin-assistance-scopes">
            <label className="field"><span>{t("studyCompanion.admin.page")}</span><input type="number" min="1" max={data.page_count || 10000} value={draft.page} onChange={(event) => change("page", event.target.value)} /><small>{t("studyCompanion.admin.pageHint")}</small></label>
            <label className="field"><span>{t("studyCompanion.admin.kind")}</span><select value={draft.kind} onChange={(event) => change("kind", event.target.value)}>{["understand", "memory", "organize", "fact", "simplify", "connection"].map((kind) => <option key={kind} value={kind}>{importCopy.kinds[kind]}</option>)}</select></label>
          </div>
          <label className="field"><span>{t("studyCompanion.admin.teaser")}</span><input value={draft.teaser} required maxLength={240} dir="auto" onChange={(event) => change("teaser", event.target.value)} /></label>
          {TEXT_FIELDS.map(([name, limit, lines]) => <label key={name} className="field"><span>{t("studyCompanion.admin." + name)}</span><textarea required={name === "question" || name === "explanation"} value={draft[name]} rows={lines} maxLength={limit} dir="auto" onChange={(event) => change(name, event.target.value)} /></label>)}
          <div className="admin-assistance-scopes">
            <label className="field"><span>{t("studyCompanion.admin.position")}</span><input type="number" min="0" max="1000000" value={draft.position} onChange={(event) => change("position", event.target.value)} required /></label>
            <label className="field"><span>{t("studyCompanion.admin.publication")}</span><select value={draft.is_published ? "published" : "draft"} onChange={(event) => change("is_published", event.target.value === "published")}><option value="draft">{t("studyCompanion.admin.draft")}</option><option value="published">{t("studyCompanion.admin.published")}</option></select></label>
          </div>
          <button type="submit" className="btn btn-primary" aria-busy={pending}>{t(pending ? "studyCompanion.saving" : "studyCompanion.admin.save")}</button>
        </fieldset>
      </form>
    </>}
  </section>;
}
