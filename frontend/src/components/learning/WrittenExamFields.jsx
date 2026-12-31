import { Fragment } from "react";
import { useI18n } from "../I18nProvider.jsx";

export function useWrittenLabels() {
  const { locale } = useI18n();
  return (english, arabic) => locale.startsWith("ar") ? arabic : english;
}

export const writtenKinds = {
  mention: ["Mention", "اذكر"], discuss: ["Discuss", "اشرح"], complete: ["Complete", "أكمل"],
};

export const stages = {
  discarded: ["Discarded", "تم تجاهل المحاولة"],
  in_progress: ["In progress", "قيد الحل"], submitted: ["Submitted", "تم تسليم الامتحان"],
  queued: ["Queued", "في طابور التصحيح"], analyzing: ["Analyzing", "تحليل الإجابات"],
  grading: ["Grading", "تصحيح الإجابات"], completed: ["Completed", "اكتمل التصحيح"],
  pending_review: ["Pending review", "بانتظار المراجعة"], failed: ["Retry available", "إعادة التصحيح متاحة"],
};

export function WrittenBlankFields({ question, responses, onChange, maxLength, disabled = false, readOnly = false }) {
  const label = useWrittenLabels();
  const parts = question.prompt.split("___");
  const slotCount = Math.max(1, Number(question.response_slots) || Math.max(0, parts.length - 1));
  return (
    <div className="written-complete">
      <h2 className="written-complete__prompt" dir="auto">
        {parts.map((part, index) => (
          <Fragment key={index}>
            {part}
            {index < slotCount && (
              <span className="written-blank-marker" aria-hidden="true">{index + 1}</span>
            )}
          </Fragment>
        ))}
      </h2>
      <div className={`written-blank-grid${slotCount === 1 ? " is-single" : ""}`}>
        {Array.from({ length: slotCount }, (_, index) => {
          const val = responses[index] ?? "";
          const filled = val.trim().length > 0;
          return (
            <label key={index} className={`written-blank-slot${filled ? " is-filled" : ""}`}>
              <span className="written-blank-number" aria-hidden="true">{index + 1}</span>
              <input
                aria-label={`${label("Blank", "الفراغ")} ${index + 1}`}
                dir="auto"
                placeholder={label("Your answer", "إجابتك")}
                maxLength={maxLength}
                autoComplete="off"
                disabled={disabled}
                readOnly={readOnly}
                value={val}
                onChange={(event) => onChange(index, event.target.value)}
              />
            </label>
          );
        })}
      </div>
    </div>
  );
}

export function ExamAnswerFields({ question, responses, onChange, disabled = false }) {
  const label = useWrittenLabels();
  const heading = question.kind === "complete" ? null : <h2 dir="auto">{question.prompt}</h2>;
  if (question.kind === "complete") return <WrittenBlankFields question={question} responses={responses} onChange={onChange} maxLength={240} disabled={disabled} />;
  if (question.kind === "mention") return <>{heading}<p className="written-exam-muted">{question.ordered
    ? label("Enter the points in the requested order.", "أدخل النقاط بالترتيب المطلوب.")
    : label("Enter a different point in each field, in any order.", "اكتب نقطة مختلفة في كل خانة، بأي ترتيب.")}</p>
    <div className="written-exam-points">{Array.from({ length: question.response_slots }, (_, index) =>
      <label className="field" key={index}><span>{label("Point", "النقطة")} {index + 1}</span><input dir="auto" maxLength={240} autoComplete="off" disabled={disabled} value={responses[index] ?? ""} onChange={(event) => onChange(index, event.target.value)} /></label>)}</div></>;
  return <>{heading}<label className="field"><span>{label("Your answer", "إجابتك")}</span>
    <textarea dir="auto" rows={6} maxLength={4800} disabled={disabled} value={responses[0] ?? ""} onChange={(event) => onChange(0, event.target.value)} />
  </label></>;
}
