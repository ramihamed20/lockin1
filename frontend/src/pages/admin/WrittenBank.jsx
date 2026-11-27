import { useState } from "react";
import { request } from "../../api/client.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import "../../components/learning/written-questions.css";

const emptyCriterion = () => ({ concept: "", points: "10", phrases: "" });
export default function WrittenBank({ subjectId, canManage, onBack }) {
  const url = "/operations/admin/written/subjects/" + subjectId;
  const bank = useAsyncData((signal) => request(url, { signal }), [subjectId]);
  const reviews = useAsyncData((signal) => request(url + "/review", { signal }), [subjectId]);
  const [prompt, setPrompt] = useState("");
  const [reference, setReference] = useState("");
  const [rubric, setRubric] = useState([emptyCriterion()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const total = rubric.reduce((sum, item) => sum + Number(item.points || 0), 0);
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
    perform(async () => {
      await request(url, { method: "POST", body: { prompt, reference_answer: reference, rubric: rubric.map((row) => ({ concept: row.concept, points: row.points, phrases: row.phrases.split("\n").map((phrase) => phrase.trim()).filter(Boolean) })) } });
      setPrompt(""); setReference(""); setRubric([emptyCriterion()]);
    });
  }
  return <section className="admin-content-section written-form">
    <button type="button" className="admin-content-crumb" onClick={onBack}>All subjects</button>
    <h2>{bank.data?.title || "Subject"} · Written questions</h2>
    <p>Publish reviewed written questions with weighted concepts totaling 10 points. Accepted phrases are matched locally; unclear answers can be reviewed by AI or staff.</p>
    {error && <p role="alert">{error}</p>}
    {canManage && <form className="written-card written-form" onSubmit={create}>
      <h3>New draft</h3>
      <label className="field"><span>Question</span><textarea required maxLength={1200} value={prompt} onChange={(event) => setPrompt(event.target.value)} /></label>
      <label className="field"><span>Reference answer</span><textarea required maxLength={2000} value={reference} onChange={(event) => setReference(event.target.value)} /></label>
      <strong>Rubric: {total.toFixed(1)} / 10</strong>
      {rubric.map((row, index) => <div className="written-card written-form" key={index}>
        <label className="field"><span>Concept {index + 1}</span><input required maxLength={180} value={row.concept} onChange={(event) => change(index, "concept", event.target.value)} /></label>
        <label className="field"><span>Points</span><input required type="number" min="0.1" max="10" step="0.1" value={row.points} onChange={(event) => change(index, "points", event.target.value)} /></label>
        <label className="field"><span>Accepted phrases (one per line, up to 6)</span><textarea required rows={3} value={row.phrases} onChange={(event) => change(index, "phrases", event.target.value)} /></label>
        {rubric.length > 1 && <button type="button" className="btn btn-soft" onClick={() => setRubric((rows) => rows.filter((_, i) => i !== index))}>Remove criterion</button>}
      </div>)}
      <button type="button" className="btn btn-soft" disabled={rubric.length >= 12} onClick={() => setRubric((rows) => [...rows, { ...emptyCriterion(), points: "1" }])}>Add criterion</button>
      <button type="submit" className="btn btn-primary" disabled={busy || Math.abs(total - 10) > 0.0001}>Save draft</button>
    </form>}
    {bank.loading ? <LoadingPanel /> : bank.error ? <ErrorPanel message={bank.error} onRetry={bank.reload} /> : (bank.data?.results || []).map((row) => <article className="written-card" key={row.id}><h3 dir="auto">{row.prompt}</h3><p>{row.is_published ? "Published" : "Draft / unpublished"}</p><details><summary>Review rubric and answer</summary><p dir="auto">{row.reference_answer}</p>{row.rubric.map((item, index) => <p key={index} dir="auto">{item.concept} · {item.points}: {item.phrases.join(" / ")}</p>)}</details>{canManage && <button type="button" className="btn btn-soft" disabled={busy} onClick={() => perform(() => request("/operations/admin/written/questions/" + row.id, { method: "PATCH", body: { is_published: !row.is_published, expected_revision: row.revision } }))}>{row.is_published ? "Unpublish" : "Publish reviewed question"}</button>}</article>)}
    <h3>Answers needing review</h3>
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
