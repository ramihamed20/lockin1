import { useState } from "react";
import { latestExplainAttempt } from "./model.js";
import { DictationControl } from "./SummaryEditor.jsx";

export default function ExplainEditor({ questions, attempts, drafts, onDraft, onSubmit, onEvaluate, aiEnabled = false, onSummary, conceptId, page, t, locale, uiState, onState }) {
  const difficulty = uiState.difficulty || "easy";
  const selected = uiState.selected || "";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiReply, setAiReply] = useState(null);
  const wanted = Array.isArray(conceptId) ? conceptId : conceptId ? [conceptId] : [];
  const filtered = questions.filter((question) => question.difficulty === difficulty
    && wanted.every((id) => (question.concept_ids || [question.concept_id]).includes(id))
    && (wanted.length || (question.page_start <= page && question.page_end >= page)));
  const question = filtered.find((item) => item.id === selected) || filtered[0];
  const draftKey = question ? `${question.id}:${question.revision}` : "";
  const reflection = uiState.reflections?.[draftKey] || {};
  const { confidence = "", errorReason = "", ownWords = "" } = reflection;
  const reflect = patch => onState({ reflections: { ...(uiState.reflections || {}), [draftKey]: { ...reflection, ...patch } } });
  const draft = draftKey ? drafts[draftKey] || "" : "";
  const earlierDrafts = question ? Object.entries(drafts).filter(([key, text]) => typeof text === "string" && text && key !== draftKey && (key === question.id || key.startsWith(`${question.id}:`))) : [];
  const history = question ? attempts.filter((attempt) => attempt.question_id === question.id) : [];
  const latest = latestExplainAttempt(history);
  const aiReview = (aiReply?.attemptId === latest?.id ? aiReply.response : null) || latest?.ai_evaluation;
  async function evaluate() {
    if (!latest?.id || latest.evaluation_status !== "self_review" || !onEvaluate) return;
    setAiBusy(true); setAiError("");
    try {
      const response = await onEvaluate(latest.id);
      setAiReply({ attemptId: latest.id, response });
    } catch (err) {
      setAiError(err?.status === 429 ? "knowledge.aiQuota" : "knowledge.aiUnavailable");
    } finally { setAiBusy(false); }
  }
  async function submit() {
    setBusy(true); setError(false);
    try { await onSubmit(question, draft, "", { confidence }); }
    catch { setError(true); }
    finally { setBusy(false); }
  }
  return <>
    <p className="knowledge-hint">{t("knowledge.explainHint")}</p>
    {wanted.length > 0 && <button type="button" onClick={() => onState({ conceptIds: [], selected: "" })}>{t("knowledge.allQuestions")}</button>}
    <label>{t("knowledge.difficulty")}<select value={difficulty} onChange={(event) => { onState({ difficulty: event.target.value, selected: "" }); }}>{["easy", "medium", "hard"].map((level) => <option key={level} value={level}>{t(`knowledge.${level}`)}</option>)}</select></label>
    {!question ? <p className="knowledge-empty">{t("knowledge.noQuestions")}</p> : <>
      <label>{t("knowledge.question")}<select value={question.id} onChange={(event) => onState({ selected: event.target.value })}>{filtered.map((item, index) => <option key={item.id} value={item.id}>{index + 1}. {item.prompt}</option>)}</select></label>
      <h3 dir="auto">{question.prompt}</h3>
      {earlierDrafts.length > 0 && <details><summary>{t("knowledge.earlierDrafts")}</summary>{earlierDrafts.map(([key, text]) => <p dir="auto" key={key}>{text}</p>)}</details>}
      <label className="knowledge-field">{t("knowledge.yourExplanation")}<textarea aria-label={t("knowledge.yourExplanation")} dir="auto" maxLength={10000} rows={8} value={draft} onChange={(event) => onDraft(draftKey, event.target.value)} /></label>
      <DictationControl t={t} locale={locale} onText={(text) => onDraft(draftKey, [draft, text].filter(Boolean).join("\n"))} />
      <label>{t("connected.confidence")}<select value={confidence} onChange={event => reflect({ confidence: event.target.value })}>{["", "low", "medium", "high"].map(value => <option key={value} value={value}>{t(`connected.confidence_${value || "skip"}`)}</option>)}</select></label>
      <button type="button" disabled={!draft.trim() || busy} onClick={() => { void submit(); }}>{t("knowledge.submitExplanation")}</button>
      {error && <p role="alert">{t("knowledge.storage_error")}</p>}
      {latest?.evaluation_status === "pending" && <p role="status">{t("knowledge.pendingEvaluation")}</p>}
      {latest?.feedback && <section className="knowledge-feedback" aria-label={t("knowledge.reference")}>
        <h3>{t("knowledge.reference")}</h3>
        {latest.question_revision !== question.revision && <p className="knowledge-warning">{t("knowledge.earlierQuestion")} <span dir="auto">{latest.feedback.prompt}</span></p>}
        <p className="knowledge-hint">{t("knowledge.selfReviewOnly")}</p>
        {aiEnabled && latest.evaluation_status === "self_review" && <>
          <section className="knowledge-ai-review" aria-label={t("knowledge.aiTitle")}>
            <h4>{t("knowledge.aiTitle")}</h4>
            <p className="knowledge-hint">{t("knowledge.aiDisclosure")}</p>
            {!aiReview && <button type="button" disabled={aiBusy} onClick={() => { void evaluate(); }}>{aiBusy ? t("knowledge.aiChecking") : t("knowledge.aiEvaluate")}</button>}
            {aiReview?.status === "processing" && <p role="status">{t("knowledge.aiChecking")}</p>}
            {aiReview?.status === "unavailable" && <p role="status">{t("knowledge.aiUnavailable")}</p>}
            {aiReview?.status === "completed" && aiReview.result && <>
              <p className="knowledge-hint">{t("knowledge.aiNotGrade")}</p>
              <p dir="auto">{aiReview.result.feedback}</p>
              {["supported", "missing", "contradicted", "uncertain"].map((group) => aiReview.result[group]?.length > 0 && <div key={group}>
                <h4>{t(`knowledge.ai_${group}`)}</h4>
                <ul>{aiReview.result[group].map((point, index) => <li dir="auto" key={index}>{point}</li>)}</ul>
              </div>)}
              {aiReview.result.suggestion && <p dir="auto">{aiReview.result.suggestion}</p>}
            </>}
            {aiError && <p role="alert">{t(aiError)}</p>}
          </section>
        </>}

        <p dir="auto">{latest.feedback.reference_answer}</p>
        <ul>{latest.feedback.essential_points.map((point, index) => <li dir="auto" key={index}>{point}</li>)}</ul>
        {latest.feedback.alternatives?.map((text, index) => <p dir="auto" key={index}>{text}</p>)}
        {latest.feedback.follow_ups?.length > 0 && <><h4>{t("knowledge.followUps")}</h4>{latest.feedback.follow_ups.map((text, index) => <p dir="auto" key={index}>{text}</p>)}</>}
        <button type="button" onClick={() => onSummary({ text: latest.feedback.essential_points.join("\n"), conceptIds: latest.feedback.concept_ids || question.concept_ids || [question.concept_id], source: latest.feedback.source || { page_start: question.page_start, page_end: question.page_end } })}>{t("knowledge.addSummary")}</button>
        <label>{t("connected.errorReason")}<select value={errorReason} onChange={event => reflect({ errorReason: event.target.value })}>{["", "forgot", "confused", "misunderstood"].map(value => <option key={value} value={value}>{t(`connected.error_${value || "skip"}`)}</option>)}</select></label>
        <label className="knowledge-field">{t("connected.ownWords")}<textarea dir="auto" rows={4} maxLength={10000} value={ownWords} onChange={event => reflect({ ownWords: event.target.value })} /></label>
        <button type="button" disabled={!ownWords.trim() || latest.question_revision !== question.revision} onClick={() => onSummary({ text: ownWords, ownWords: true, conceptIds: question.concept_ids || [question.concept_id], source: latest.feedback.source })}>{t("connected.saveOwnWords")}</button>
        <p>{t("knowledge.selfRating")}</p>
        <div className="knowledge-toolbar">{["needs_review", "partial", "understood"].map((rating) => <button type="button" key={rating} disabled={busy || latest.question_revision !== question.revision} onClick={async () => { setBusy(true); try { await onSubmit(question, latest.answer, rating, { confidence: latest.confidence || "", error_reason: errorReason }); } catch { setError(true); } finally { setBusy(false); } }}>{t(`knowledge.rating_${rating}`)}</button>)}</div>
      </section>}
    </>}
  </>;
}
