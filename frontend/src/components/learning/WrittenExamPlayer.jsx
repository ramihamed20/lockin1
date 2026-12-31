import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { request } from "../../api/client.js";
import { ExamAnswerFields, useWrittenLabels, writtenKinds } from "./WrittenExamFields.jsx";
import { BACK_PRIORITY, registerBackHandler } from "../../platform/mobile/backStack.js";
import { registerBeforeReloadFlush } from "../../platform/mobile/flushRegistry.js";

function storedDraft(key, fallback) {
  try { return JSON.parse(window.sessionStorage.getItem(key)) || fallback; }
  catch { return fallback; }
}

function storeDraft(key, draft) {
  try {
    if (draft) window.sessionStorage.setItem(key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(key);
    return true;
  } catch { return false; }
}

export function WrittenExamPlayer({ session, userId, onUpdate, onDiscard }) {
  const label = useWrittenLabels();
  const key = `lockin:written-exam:draft:${userId}:${session.id}`;
  const endpoint = `/written-exams/sessions/${session.id}`;
  const [draft, setDraft] = useState(() => storedDraft(key, null));
  const [server, setServer] = useState(session);
  const [error, setError] = useState("");
  const [stored, setStored] = useState(true);
  const [dialog, setDialog] = useState("");
  const dialogRef = useRef(null);
  const questionRef = useRef(null);
  const navigateRef = useRef(false);
  const [allowAi, setAllowAi] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [visited, setVisited] = useState(() => new Set([draft?.position ?? session.position]));
  const inFlight = useRef(null);
  const current = useRef(draft);
  const position = draft?.position ?? server.position;
  const responses = { ...server.responses, ...draft?.responses };
  const question = server.questions[position];
  const values = responses[position] ?? Array(question.response_slots).fill("");
  const answered = Object.values(responses).filter((row) => row.some((value) => value.trim())).length;
  const conflict = draft && draft.revision !== server.revision;
  const discarding = dialog === "discard";
  const hasNext = position + 1 < session.question_count;

  useLayoutEffect(() => {
    if (!navigateRef.current) return;
    navigateRef.current = false;
    const anchor = questionRef.current;
    anchor?.focus({ preventScroll: true });
    anchor?.scrollIntoView({ block: anchor.offsetHeight > window.innerHeight * 0.8 ? "start" : "center", inline: "nearest", behavior: "instant" });
  }, [position]);

  function edit(nextPosition, nextResponses) {
    if (nextPosition !== position) {
      navigateRef.current = true;
      setVisited((prev) => {
        if (prev.has(position) && prev.has(nextPosition)) return prev;
        const nextSet = new Set(prev);
        nextSet.add(position);
        nextSet.add(nextPosition);
        return nextSet;
      });
    }
    const next = { revision: current.current?.revision ?? server.revision, position: nextPosition,
      responses: { ...current.current?.responses, ...nextResponses } };
    current.current = next;
    setDraft(next);
    setStored(storeDraft(key, next));
    setError("");
  }

  useEffect(() => {
    if (!draft || conflict || dialog || submitting || inFlight.current) return undefined;
    const timer = setTimeout(() => {
      setSaving(true);
      const pending = request(endpoint, { method: "PATCH", body: draft, allowOfflineQueue: false });
      inFlight.current = pending;
      pending.then((fresh) => {
        setServer(fresh);
        const newer = current.current;
        const unsent = newer && newer !== draft ? { ...newer, revision: fresh.revision } : null;
        current.current = unsent;
        setDraft(unsent);
        setStored(storeDraft(key, unsent));
        setError("");
      }).catch(async (problem) => {
        setError(problem.message);
        if (problem.status === 409) {
          try {
            const fresh = await request(endpoint);
            if (fresh.status === "in_progress") setServer(fresh);
            else { storeDraft(key, null); onUpdate(fresh); }
          } catch (refreshError) { setError(refreshError.message); }
        }
      }).finally(() => { inFlight.current = null; setSaving(false); });
    }, 650);
    return () => clearTimeout(timer);
  }, [conflict, dialog, draft, endpoint, key, onUpdate, retry, submitting]);

  useEffect(() => {
    function reconnect() { setRetry((value) => value + 1); }
    window.addEventListener("online", reconnect);
    return () => window.removeEventListener("online", reconnect);
  }, []);

  useEffect(() => {
    const node = dialogRef.current;
    if (!node) return undefined;
    if (dialog && !node.open) node.showModal();
    if (!dialog && node.open) node.close();
    if (!dialog) return undefined;
    function onBackdropClick(event) {
      if (event.target === node && !submitting) setDialog("");
    }
    node.addEventListener("click", onBackdropClick);
    return () => node.removeEventListener("click", onBackdropClick);
  }, [dialog, submitting]);

  useEffect(() => {
    const unregisterBack = registerBackHandler("written-exam-exit-guard", () => {
      if (dialog && !submitting) {
        setDialog("");
        return true;
      }
      if (!submitting) {
        openDialog("submit");
        return true;
      }
      return true;
    }, BACK_PRIORITY.EXIT_GUARD);

    const unregisterFlush = registerBeforeReloadFlush("written-exam-draft", async () => {
      if (current.current) storeDraft(key, current.current);
      if (inFlight.current) await inFlight.current.catch(() => null);
    });

    return () => {
      unregisterBack();
      unregisterFlush();
    };
  }, [dialog, key, submitting]);

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const saved = inFlight.current ? await inFlight.current.catch(() => null) : null;
      const revision = saved?.revision ?? server.revision;
      const pending = current.current;
      const fresh = await request(`${endpoint}/submit`, {
        method: "POST", allowOfflineQueue: false,
        body: { revision, responses: pending?.responses ?? {}, allow_ai: allowAi },
      });
      storeDraft(key, null);
      onUpdate(fresh);
    } catch (problem) {
      setError(problem.message);
      if (problem.status === 409) {
        setDialog("");
        try {
          const fresh = await request(endpoint);
          if (fresh.status === "in_progress") setServer(fresh);
          else { storeDraft(key, null); onUpdate(fresh); }
        } catch (refreshError) { setError(refreshError.message); }
      }
    } finally { setSubmitting(false); }
  }

  async function discard() {
    setSubmitting(true);
    setError("");
    try {
      await inFlight.current?.catch(() => null);
      await onDiscard();
      storeDraft(key, null);
    } catch (problem) {
      setError(problem.message);
    } finally {
      setSubmitting(false);
    }
  }

  function openDialog(action) {
    setError("");
    setDialog(action);
  }

  function resolveConflict(keepLocal) {
    const next = keepLocal ? { ...draft, revision: server.revision } : null;
    current.current = next;
    setDraft(next);
    setStored(storeDraft(key, next));
    setError("");
  }

  return <div className="written-exam-run">
    <header className="written-exam-surface written-form written-exam-overview">
      <div className="written-exam-toolbar">
        <div className="written-exam-overview__lead">
          <strong className="assessment-header__counter"><bdi dir="ltr">{position + 1} / {session.question_count}</bdi></strong>
          <span className="written-exam-muted">{label(`${answered} of ${session.question_count} answered`, `تمت الإجابة عن ${answered} من ${session.question_count}`)}</span>
        </div>
        <div className="written-exam-overview__actions">
          <span role="status" className="written-exam-save-status" data-state={!stored ? "warn" : saving ? "saving" : draft ? "local" : "saved"}>
            {!stored ? label("Browser storage unavailable", "تخزين المتصفح غير متاح") : saving ? label("Saving…", "جارٍ الحفظ…") : draft ? label("Saved in this tab", "محفوظ في علامة التبويب") : label("Saved to your account", "محفوظ في حسابك")}
          </span>
          {onDiscard && <button type="button" className="btn btn-ghost compact written-exam-reset-btn" disabled={submitting} onClick={() => openDialog("discard")}>{label("Start over", "البدء من جديد")}</button>}
        </div>
      </div>
      <progress aria-label={label("Exam progress", "تقدم الامتحان")} max={session.question_count} value={answered} />
      <div className="written-exam-jump-row">
        <nav className="written-exam-jump" aria-label={label("Exam questions", "أسئلة الامتحان")}>{session.questions.map((_, index) => {
          const done = Boolean(responses[index]?.some((value) => value.trim()));
          const isCurrent = index === position;
          const skipped = !done && !isCurrent && (visited.has(index) || index < position);
          const statusText = done
            ? label("answered", "تمت الإجابة")
            : skipped
              ? label("skipped", "متروك")
              : label("unanswered", "بلا إجابة");
          return <button
            type="button"
            key={index}
            aria-current={isCurrent ? "step" : undefined}
            data-answered={done}
            data-skipped={skipped}
            aria-label={`${label("Question", "السؤال")} ${index + 1}, ${statusText}`}
            disabled={submitting}
            onClick={() => edit(index, {})}
          >{index + 1}</button>;
        })}</nav>
        {session.question_count > 1 && (
          <div className="written-exam-legend" aria-hidden="true">
            <span className="written-exam-legend__item is-answered">{label("Answered", "مُجاب")}</span>
            <span className="written-exam-legend__item is-skipped">{label("Skipped", "متروك")}</span>
          </div>
        )}
      </div>
    </header>
    {conflict && <div className="written-exam-surface written-form written-exam-conflict" role="alert"><p>{label("This exam changed in another tab or device. Choose which edits to keep.", "تغيّر الامتحان من علامة تبويب أو جهاز آخر. اختر التعديلات التي تريد الاحتفاظ بها.")}</p><div className="written-exam-toolbar"><button className="btn btn-soft" type="button" onClick={() => resolveConflict(false)}>{label("Use saved answers", "استخدم الإجابات المحفوظة في الحساب")}</button><button className="btn btn-primary" type="button" onClick={() => resolveConflict(true)}>{label("Keep my edits", "احتفظ بتعديلاتي")}</button></div></div>}
    {error && !dialog && <p className="question-error" role="alert">{error} {draft && !conflict && <button className="btn btn-soft compact" type="button" onClick={() => setRetry((value) => value + 1)}>{label("Try saving again", "أعد محاولة الحفظ")}</button>}</p>}
    <section className="written-exam-surface written-form written-exam-question written-question-anchor" ref={questionRef} tabIndex={-1} aria-label={label("Current question", "السؤال الحالي")}>
      <p className="written-type">{label(...writtenKinds[question.kind])} · <bdi dir="ltr">{position + 1} / {session.question_count}</bdi></p>
      <ExamAnswerFields question={question} responses={values} disabled={Boolean(conflict) || submitting} onChange={(index, value) => edit(position, { [position]: values.map((old, slot) => slot === index ? value : old) })} />
      <div className={`written-exam-navigation${hasNext ? " has-next" : " is-last"}`}>
        <button type="button" className="btn btn-soft written-exam-nav-prev" disabled={position === 0 || submitting} onClick={() => edit(position - 1, {})}>{label("Previous", "السابق")}</button>
        {hasNext && <button type="button" className="btn btn-primary written-exam-nav-next" disabled={submitting} onClick={() => edit(position + 1, {})}>{values.some((value) => value.trim()) ? label("Next", "التالي") : label("Skip", "تخطَّ")}</button>}
        <button type="button" className={`btn ${hasNext ? "btn-soft" : "btn-primary"} written-exam-nav-finish`} disabled={Boolean(conflict) || submitting} onClick={() => openDialog("submit")}>{label("Finish exam", "إنهاء الامتحان")}</button>
      </div>
    </section>
    <dialog
      ref={dialogRef}
      className="written-exam-dialog"
      aria-labelledby="written-confirm-title"
      onCancel={(event) => { event.preventDefault(); if (!submitting) setDialog(""); }}
    >
      <div className="written-form"><h2 id="written-confirm-title">{discarding ? label("Start a new attempt?", "هل تريد بدء محاولة جديدة؟") : label("Submit your exam?", "هل تريد تسليم الامتحان؟")}</h2>
        <p>{discarding ? label("Your current answers will be discarded and cannot be undone.", "سيتم مسح إجابات المحاولة الحالية ولا يمكن التراجع عن ذلك.") : <>{session.question_count - answered} {label("unanswered questions. Answers lock once submitted.", "أسئلة بلا إجابة. تُقفل الإجابات بعد التسليم.")}</>}</p>
        {!discarding && server.ai_available && <label className="written-exam-consent"><input type="checkbox" checked={allowAi} disabled={submitting} onChange={(event) => setAllowAi(event.target.checked)} /><span>{label("Allow Cloudflare Workers AI to evaluate answers that need semantic review. Keep personal information out of answers. Without consent those answers go to manual review.", "أوافق على معالجة الإجابات التي تحتاج تقييم المعنى عبر Cloudflare Workers AI. تجنّب كتابة معلومات شخصية. عند عدم الموافقة، تُحال هذه الإجابات للمراجعة اليدوية.")}</span></label>}
        {error && dialog && <p className="question-error" role="alert">{error}</p>}
        <div className="written-exam-toolbar">
          <button className="btn btn-soft" type="button" disabled={submitting} onClick={() => setDialog("")}>{label("Keep writing", "تابع الإجابة")}</button>
          {discarding ? <button className="btn btn-danger" type="button" disabled={submitting} onClick={discard}>{submitting ? label("Starting…", "جارٍ البدء…") : label("Start without saving", "البدء دون حفظ")}</button>
            : <button className="btn btn-primary" type="button" disabled={submitting} onClick={submit}>{submitting ? label("Submitting…", "جارٍ التسليم…") : label("Submit exam", "تسليم الامتحان")}</button>}
        </div>
      </div>
    </dialog>
  </div>;
}
