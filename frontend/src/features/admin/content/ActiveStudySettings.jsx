import { bankPageNumbers } from "../../../lib/activeStudyPages.js";
import { useEffect, useRef, useState } from "react";
import { adminControlApi } from "../../../api/adminControl.js";
import { ConfirmDialog } from "../../../components/shared/ConfirmDialog.jsx";
import { ErrorPanel, LoadingPanel } from "../../../components/ui/index.jsx";
import { useAsyncData } from "../../../hooks/useAsyncData.js";
import { buildActiveStudyJsonPrompt } from "../../../lib/activeStudyPrompt.js";
import { copyTextToClipboard } from "../../../lib/clipboard.js";
import { ExclusionField } from "../../../pages/admin/ExclusionField.jsx";
import { AdminNotice, humanize } from "./shared.jsx";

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

export default function ActiveStudySettings({ sheet, edition = "university", onSaved }) {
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

