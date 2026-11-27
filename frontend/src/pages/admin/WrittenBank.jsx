import { useState } from "react";
import WrittenImport from "./WrittenImport.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import "../../components/learning/written-questions.css";

const emptyCriterion = () => ({ concept: "", points: "10", phrases: "" });
const kinds = [["complete", "Complete / أكمل"], ["enumerate", "Enumerate / عدّد"], ["explain", "Explain or mention / علّل أو اذكر"]];
function equalRubric(count, previous = []) {
  const whole = Math.floor(100 / count);
  const extra = 100 % count;
  return Array.from({ length: count }, (_, i) => ({ ...(previous[i] || emptyCriterion()), points: ((whole + (i < extra ? 1 : 0)) / 10).toFixed(1) }));
}
export default function WrittenBank({ subjectId, canManage, onBack }) {
  const url = "/operations/admin/written/subjects/" + subjectId;
  const bank = useAsyncData((signal) => request(url, { signal }), [subjectId]);
  const reviews = useAsyncData((signal) => request(url + "/review", { signal }), [subjectId]);
  const { locale } = useI18n();
  const ar = locale.startsWith("ar");
  const label = (en, arabic) => ar ? arabic : en;
  const [kind, setKind] = useState("complete");
  const [slots, setSlots] = useState(1);
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState("");
  const [rubric, setRubric] = useState([emptyCriterion()]);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const total = rubric.reduce((sum, item) => sum + Number(item.points || 0), 0);
  function selectKind(value) { setKind(value); setSlots(1); setRubric(equalRubric(1)); }
  function selectSlots(value) { const count = Number(value); setSlots(count); setRubric((rows) => equalRubric(count, rows)); }
  function change(index, key, value) { setRubric((rows) => rows.map((row, i) => i === index ? { ...row, [key]: value } : row)); }
  async function perform(action) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); bank.reload(); reviews.reload(); }
    catch (failure) { setError(failure?.message || "Request failed"); }
    finally { setBusy(false); }
  }
  function create(event) {
    event.preventDefault();
    if (Math.abs(total - 10) > 0.0001) return;
    if (kind === "complete" && prompt.split("___").length - 1 !== slots) { setError(label("Use exactly the selected number of ___ blanks.", "استخدم عدد الفراغات المحدد بعلامة ___.")); return; }
    perform(async () => {
      await request(url, { method: "POST", body: { prompt, kind, response_slots: slots, reference_answer: reference, rubric: rubric.map((row) => ({ concept: row.concept, points: row.points, phrases: row.phrases.split("\n").map((phrase) => phrase.trim()).filter(Boolean) })) } });
      setPrompt(""); setReference(""); setRubric(equalRubric(kind === "explain" ? 1 : slots));
    });
  }
  const rows = bank.data?.results || [];
  const filtered = rows.filter(row => (!filter || row.kind === filter) && (!statusFilter || (statusFilter === "published") === row.is_published) && (!search.trim() || row.prompt.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  return <section className="admin-content-section written-form">
    <button type="button" className="admin-content-crumb" onClick={onBack}>{label("All subjects", "جميع المواد")}</button>
    <h2>{bank.data?.title || "Subject"} · {label("Written Questions", "الأسئلة الكتابية")}</h2>
    <div className="written-grid">{kinds.map(([value, title]) => <button className="written-card" type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(filter === value ? "" : value)}><strong>{title}</strong><small>{rows.filter(row => row.kind === value).length} {label("questions", "سؤال")}</small></button>)}</div>
    <p>{label("Review the rubric before publishing. All criteria total 10 marks. Clear spelling mistakes are accepted locally; uncertain concepts go to AI or staff.", "راجع معايير التصحيح قبل النشر. مجموع الأوزان 10 درجات. تُقبل الأخطاء الإملائية البسيطة، وتُراجع المعاني غير المؤكدة بواسطة AI أو الإدارة.")}</p>
    {canManage && <WrittenImport url={url} subject={bank.data?.title || "Selected subject"} onImported={bank.reload} />}
    {error && <p role="alert">{error}</p>}
    {canManage && <form className="written-card written-form" onSubmit={create}>
      <h3>{label("New draft", "سؤال جديد")}</h3>
      <label className="field"><span>{label("Question format", "نوع السؤال")}</span><select value={kind} onChange={(event) => selectKind(event.target.value)}>{kinds.map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>
      {kind !== "explain" && <label className="field"><span>{kind === "complete" ? label("Number of blanks", "عدد الفراغات") : label("Number of points", "عدد النقاط")}</span><select value={slots} onChange={(event) => selectSlots(event.target.value)}>{Array.from({ length: kind === "complete" ? 2 : 10 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label>}
      {kind === "complete" && <p>{label("Insert ___ in the question wherever the student must complete a blank.", "ضع ___ في نص السؤال مكان كل فراغ مطلوب إكماله.")}</p>}
      {kind === "enumerate" && <p>{label("One rubric criterion per point. Each student entry earns credit at most once.", "معيار لكل نقطة، ولا تُحسب خانة الطالب أكثر من مرة.")}</p>}
      <label className="field"><span>{label("Question", "السؤال")}</span><textarea required maxLength={1200} value={prompt} onChange={(event) => setPrompt(event.target.value)} /></label>
      <label className="field"><span>{label("Reference answer", "الإجابة النموذجية")}</span><textarea required maxLength={2000} value={reference} onChange={(event) => setReference(event.target.value)} /></label>
      <strong>{label("Rubric", "معايير التصحيح")}: {total.toFixed(1)} / 10</strong>
      {rubric.map((row, index) => <div className="written-card written-form" key={index}>
        <label className="field"><span>{kind === "complete" ? label("Blank", "الفراغ") : kind === "enumerate" ? label("Point", "النقطة") : label("Concept", "المفهوم")} {index + 1}</span><input required maxLength={180} value={row.concept} onChange={(event) => change(index, "concept", event.target.value)} /></label>
        <label className="field"><span>{label("Points", "الدرجات")}</span><input required type="number" min="0.1" max="10" step="0.1" value={row.points} onChange={(event) => change(index, "points", event.target.value)} /></label>
        <label className="field"><span>{label("Accepted phrases (one per line, up to 6)", "كلمات وعبارات مقبولة (حتى 6، كل عبارة في سطر)")}</span><textarea required rows={3} value={row.phrases} onChange={(event) => change(index, "phrases", event.target.value)} /></label>
        {kind === "explain" && rubric.length > 1 && <button type="button" className="btn btn-soft" onClick={() => setRubric((rows) => rows.filter((_, i) => i !== index))}>{label("Remove criterion", "حذف المعيار")}</button>}
      </div>)}
      {kind === "explain" && <button type="button" className="btn btn-soft" disabled={rubric.length >= 12} onClick={() => setRubric((rows) => equalRubric(rows.length + 1, rows))}>{label("Add criterion", "إضافة معيار")}</button>}
      <button type="button" className="btn btn-soft" onClick={() => setRubric((rows) => equalRubric(rows.length, rows))}>{label("Distribute marks equally", "توزيع الدرجات بالتساوي")}</button>
      <button type="submit" className="btn btn-primary" disabled={busy || Math.abs(total - 10) > 0.0001}>{label("Save draft", "حفظ المسودة")}</button>
    </form>}
    <h3>{label("Question bank", "بنك الأسئلة الكتابية")}</h3>
    <div className="written-grid"><label className="field"><span>{label("Search questions", "بحث في الأسئلة")}</span><input value={search} onChange={(event) => setSearch(event.target.value)} /></label><label className="field"><span>{label("Publication", "حالة النشر")}</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="">{label("All", "الكل")}</option><option value="published">{label("Published", "منشور")}</option><option value="draft">{label("Draft", "مسودة")}</option></select></label></div>
    {bank.loading ? <LoadingPanel /> : bank.error ? <ErrorPanel message={bank.error} onRetry={bank.reload} /> : filtered.map((row) => <article className="written-card" key={row.id}><h3 dir="auto">{row.prompt}</h3><p>{kinds.find(([value]) => value === row.kind)?.[1]} · {row.response_slots} · {row.is_published ? label("Published", "منشور") : label("Draft / unpublished", "مسودة / غير منشور")}</p><details><summary>{label("Review rubric and answer", "مراجعة الإجابة والمعايير")}</summary><p dir="auto">{row.reference_answer}</p>{row.rubric.map((item, index) => <p key={index} dir="auto">{item.concept} · {item.points}: {item.phrases.join(" / ")}</p>)}</details>{canManage && <button type="button" className="btn btn-soft" disabled={busy} onClick={() => perform(() => request("/operations/admin/written/questions/" + row.id, { method: "PATCH", body: { is_published: !row.is_published, expected_revision: row.revision } }))}>{row.is_published ? label("Unpublish", "إلغاء النشر") : label("Publish reviewed question", "نشر السؤال بعد المراجعة")}</button>}</article>)}
    <h3>{label("Answers needing review", "إجابات تحتاج مراجعة")}</h3>
    {reviews.loading ? <LoadingPanel /> : reviews.error ? <ErrorPanel message={reviews.error} onRetry={reviews.reload} /> : (reviews.data?.results || []).map((row) => <ReviewAnswer key={row.id} row={row} canManage={canManage} busy={busy} perform={perform} />)}
  </section>;
}
function ReviewAnswer({ row, canManage, busy, perform }) {
  const [selected, setSelected] = useState(row.criteria.flatMap((item, index) => item.verdict === "supported" ? [index] : []));
  const [reason, setReason] = useState("");
  return <form className="written-card written-form" onSubmit={(event) => { event.preventDefault(); if (canManage) perform(() => request("/operations/admin/written/attempts/" + row.id + "/grade", { method: "POST", body: { supported_indices: selected, reason } })); }}>
    <h4 dir="auto">{row.prompt}</h4><p dir="auto" className="written-response">{row.answer}</p><p dir="auto">{row.reference_answer}</p>
    {row.criteria.map((item, index) => <label className="check-row" key={index}><input type="checkbox" disabled={!canManage} checked={selected.includes(index)} onChange={(event) => setSelected((values) => event.target.checked ? [...values, index] : values.filter((value) => value !== index))} /><span dir="auto">{item.concept} ({item.points})</span></label>)}
    {canManage && <><label className="field"><span>Review reason</span><input required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></label><button type="submit" className="btn btn-primary" disabled={busy || !reason.trim()}>Finalize grade</button></>}
  </form>;
}
