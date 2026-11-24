import { useEffect, useState } from "react";
import { request } from "../../api/client.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import "./page-coverage.css";

const DIFFICULTIES = ["easy", "medium", "hard"];
const BATCH = 50;

export function PageCoveragePanel({ sheet }) {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const tr = (en, arabic) => ar ? arabic : en;
  const [edition, setEdition] = useState("university");
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ key: "", data: null, error: "" });
  const [onlyGaps, setOnlyGaps] = useState(false);
  const [batch, setBatch] = useState(1);
  const key = [sheet.id, sheet.revision, edition, reload].join("/");
  useEffect(() => {
    const controller = new AbortController();
    request(`/operations/admin/content/sheets/${encodeURIComponent(sheet.id)}/page-coverage?edition=${edition}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setState({ key, data, error: "" }); })
      .catch(error => { if (!controller.signal.aborted) setState({ key, data: null, error: error.message || "Request failed" }); });
    return () => controller.abort();
  }, [key, sheet.id, edition]);
  const data = state.key === key ? state.data : null;
  const error = state.key === key ? state.error : "";
  const gap = row => row.eligible && (
    !row.published_companion || !row.translated ||
    DIFFICULTIES.some(d => row.active_study[d] === 0)
  );
  const rows = data?.pages?.filter(row => !onlyGaps || gap(row)) || [];
  const totalBatches = Math.max(1, Math.ceil(rows.length / BATCH));
  const current = Math.min(batch, totalBatches);
  const percent = n => n == null || !data?.eligible_pages ? "—" : `${Math.round(n * 100 / data.eligible_pages)}%`;
  const labels = {
    easy: tr("Easy", "سهل"), medium: tr("Medium", "متوسط"), hard: tr("Hard", "صعب"),
    ready: tr("Ready", "جاهز"), needs_review: tr("Needs review", "يحتاج مراجعة"),
    not_configured: tr("Not configured", "غير مهيأ"),
    matched_file: tr("Source file matched", "ملف المصدر مطابق"),
    shared_university_bank: tr("Shared university bank; page mapping unknown", "بنك الجامعة مشترك؛ تطابق الصفحات غير مثبت"),
    unverified_source: tr("Source not verified", "المصدر غير موثق"),
    legacy_parts: tr("Legacy parts; no exact page mapping", "أجزاء قديمة؛ لا ربط دقيق بالصفحات"),
    missing_bank: tr("No bank", "لا يوجد بنك"),
    missing_pdf: tr("PDF unavailable", "ملف PDF غير متاح"),
    unknown_page_count: tr("Page count unavailable", "عدد الصفحات غير متاح"),
    page_count_conflict: tr("Conflicting page counts", "تعارض في عدد الصفحات"),
  };
  return <section className="admin-control-section page-coverage" dir={ar ? "rtl" : "ltr"} aria-label={tr("Content readiness", "جاهزية المحتوى")}>
    <header><h4>{tr("Content readiness by page", "جاهزية المحتوى حسب الصفحة")}</h4>
      <p>{tr("Read-only inventory; coverage is not scientific validation or a publication approval.", "جرد للقراءة فقط؛ التغطية ليست تدقيقًا علميًا أو موافقة على النشر.")}</p>
    </header>
    <div className="page-coverage-controls">
      <label>{tr("Edition", "الإصدار")} <select value={edition} onChange={event => { setEdition(event.target.value); setBatch(1); }}>
        <option value="university">{tr("University", "الجامعة")}</option>
        <option value="lockin">Lock-in</option>
      </select></label>
      <button type="button" className="btn btn-soft compact" onClick={() => setReload(n => n + 1)}>{tr("Refresh", "تحديث")}</button>
    </div>
    {error && <p role="alert" className="form-alert error">{error}</p>}
    {!data && !error && <p role="status">{tr("Loading…", "جارٍ التحميل…")}</p>}
    {data && <>
      <p>{data.published_scope ? tr("Published version", "الإصدار المنشور") : tr("Draft version; not student-visible", "نسخة مسودة؛ ليست متاحة للطالب")}</p>
      {data.different_draft && <p className="form-alert">{tr("A different draft exists. This inventory uses the published version.", "توجد مسودة مختلفة. الجرد يعرض الإصدار المنشور.")}</p>}
      {!data.available ? <p role="status">{labels[data.reason] || data.reason}</p> : <>
        {!data.exclusions_configured && <p className="form-alert">{tr("No saved exclusions; all physical pages are counted provisionally.", "لا توجد استثناءات محفوظة؛ تُحسب كل صفحات الملف مؤقتًا.")}</p>}
        {!data.exclusions_valid && <p className="form-alert error">{tr("Invalid page exclusions; coverage percentage unavailable.", "استثناءات الصفحات غير صالحة؛ لا يمكن حساب نسبة التغطية.")}</p>}
        <p>{tr("PDF pages", "صفحات الملف")}: {data.page_count} · {tr("Eligible study pages", "الصفحات الدراسية")}: {data.eligible_pages} · {tr("Excluded at start/end", "استثناء البداية والنهاية")}: {data.excluded_start_pages} / {data.excluded_end_pages}</p>
        <div className="page-coverage-cards">
          <div><small>{tr("Companion coverage", "تغطية رفيق الدراسة")}</small><strong>{percent(data.coverage.companion)}</strong><small>{data.published_companion_total} {tr("published cards", "بطاقة منشورة")} · {data.companion_drafts} {tr("drafts", "مسودة")}</small></div>
          <div><small>{tr("Translation coverage", "تغطية الترجمة")}</small><strong>{percent(data.coverage.translation)}</strong></div>
          {DIFFICULTIES.map(d => <div key={d}><small>{labels[d]} · Active Study</small><strong>{percent(data.coverage.active_study[d])}</strong><small>{labels[data.bank_status[d].status] || data.bank_status[d].status}</small><small>{labels[data.bank_status[d].page_mapping]}</small><small>{data.bank_status[d].checkpoint_total} {tr("bank", "البنك")} · {data.bank_status[d].final_total} {tr("final", "النهائي")}</small></div>)}
        </div>
        <p>{tr("Published normal/exam questions linked to sheet", "الأسئلة العادية وأسئلة الامتحانات المنشورة المرتبطة بالشيت")}: {data.published_question_total}. {tr("Recorded question page references are not verified against the exact PDF.", "أرقام صفحات الأسئلة العادية مسجلة لكنها غير موثقة ببصمة الملف.")}</p>
        <p>{tr("General companion cards (not page coverage)", "البطاقات العامة (لا تُحسب ضمن تغطية الصفحات)")}: {data.general_companion_cards} · {tr("Out-of-range published cards", "بطاقات منشورة خارج نطاق الصفحات")}: {data.out_of_range_companion_cards}</p>
        <label className="check-row"><input type="checkbox" checked={onlyGaps} onChange={event => { setOnlyGaps(event.target.checked); setBatch(1); }} />{tr("Show pages with missing counted content", "عرض الصفحات ذات المحتوى الناقص فقط")}</label>
        <p><small>{tr("— means the exact page mapping is unavailable, not zero. Translations and companion cards may be optional; page gaps are not automatic publication blockers.", "الشرطة تعني عدم توفر ربط موثق، وليس صفرًا. الترجمة والبطاقات قد تكون اختيارية؛ الفجوات ليست مانع نشر تلقائيًا.")}</small></p>
        <div className="page-coverage-scroll"><table>
          <thead><tr><th>{tr("Page", "الصفحة")}</th><th>{tr("Scope", "النطاق")}</th>{DIFFICULTIES.map(d => <th key={d}>{labels[d]}</th>)}<th>{tr("Companion", "الرفيق")}</th><th>{tr("Translation", "الترجمة")}</th><th>{tr("Normal/exam E/M/H*", "عادي/امتحان س/م/ص*")}</th></tr></thead>
          <tbody>{rows.slice((current - 1) * BATCH, current * BATCH).map(row => <tr key={row.page} className={row.eligible ? (gap(row) ? "has-gap" : "") : "is-excluded"}>
            <th scope="row">{row.page}</th><td>{row.eligible ? tr("Study", "دراسة") : tr("Excluded", "مستثناة")}</td>
            {DIFFICULTIES.map(d => <td key={d}>{row.active_study[d] ?? "—"}</td>)}
            <td>{row.published_companion}</td><td>{row.translated ? tr("Yes", "نعم") : tr("No", "لا")}</td>
            <td>{row.published_question_page_claims ? DIFFICULTIES.map(d => row.published_question_page_claims[d]).join(" / ") : "—"}</td>
          </tr>)}</tbody>
        </table></div>
        {!rows.length && <p>{tr("No matching pages.", "لا توجد صفحات مطابقة.")}</p>}
        <div className="page-coverage-controls" role="navigation" aria-label={tr("Inventory pages", "صفحات الجرد")}>
          <button type="button" className="btn btn-soft compact" disabled={current <= 1} onClick={() => setBatch(current - 1)}>{tr("Previous", "السابق")}</button>
          <span>{current} / {totalBatches} · {rows.length}</span>
          <button type="button" className="btn btn-soft compact" disabled={current >= totalBatches} onClick={() => setBatch(current + 1)}>{tr("Next", "التالي")}</button>
        </div>
      </>}
    </>}
  </section>;
}
