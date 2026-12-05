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
  in_progress: ["In progress", "قيد الحل"], submitted: ["Submitted", "تم تسليم الامتحان"],
  queued: ["Queued", "في طابور التصحيح"], analyzing: ["Analyzing", "تحليل الإجابات"],
  grading: ["Grading", "تصحيح الإجابات"], completed: ["Completed", "اكتمل التصحيح"],
  pending_review: ["Pending review", "بانتظار المراجعة"], failed: ["Retry available", "إعادة التصحيح متاحة"],
};

export function ExamAnswerFields({ question, responses, onChange, disabled = false }) {
  const label = useWrittenLabels();
  const heading = question.kind === "complete" ? null : <h2 dir="auto">{question.prompt}</h2>;
  if (question.kind === "complete") return <div className="written-blanks" dir="auto">
    {question.prompt.split("___").map((part, index) => <Fragment key={index}>{part}{index < question.response_slots &&
      <input aria-label={`${label("Blank", "الفراغ")} ${index + 1}`} dir="auto" placeholder={String(index + 1)} maxLength={240} autoComplete="off" disabled={disabled} value={responses[index] ?? ""} onChange={(event) => onChange(index, event.target.value)} />}
    </Fragment>)}
  </div>;
  if (question.kind === "mention") return <>{heading}<p className="written-exam-muted">{question.ordered
    ? label("Enter the points in the requested order.", "أدخل النقاط بالترتيب المطلوب.")
    : label("Enter a different point in each field, in any order.", "اكتب نقطة مختلفة في كل خانة، بأي ترتيب.")}</p>
    <div className="written-exam-points">{Array.from({ length: question.response_slots }, (_, index) =>
      <label className="field" key={index}><span>{label("Point", "النقطة")} {index + 1}</span><input dir="auto" maxLength={240} autoComplete="off" disabled={disabled} value={responses[index] ?? ""} onChange={(event) => onChange(index, event.target.value)} /></label>)}</div></>;
  return <>{heading}<label className="field"><span>{label("Your answer", "إجابتك")}</span>
    <textarea dir="auto" rows={8} maxLength={4800} disabled={disabled} value={responses[0] ?? ""} onChange={(event) => onChange(0, event.target.value)} />
  </label></>;
}
