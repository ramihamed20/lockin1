import { useMemo, useState } from "react";
import { useI18n } from "../../../components/I18nProvider.jsx";
import { questionAudit } from "./questionAudit.js";

export default function QuestionChecks({ rows }) {
  const ar = useI18n().locale === "ar";
  const [open, setOpen] = useState(false);
  const audit = useMemo(() => open ? questionAudit(rows) : null, [rows, open]);
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{ar ? "فحص الأسئلة المعروضة" : "Check displayed questions"} ({rows.length})</summary>
    {audit && <><p>{ar ? "بدون شرح" : "Missing explanation"} · {audit.missingExplanation}
      {" / "}{ar ? "بدون صفحة مصدر" : "Missing source page"} · {audit.missingPage}</p>
      <p>{ar ? "مجموعات الأسئلة المتكررة" : "Repeated prompt groups"} · {audit.duplicates.length}</p>
      {audit.duplicates.length > 0 && <ul>{audit.duplicates.map((g,i) => <li key={i}>{g.prompt} × {g.count}
        {g.answers.size > 1 && <strong> · {ar ? "راجع اختلاف الإجابات" : "Review differing answer keys"}</strong>}</li>)}</ul>}</>}
  </details>;
}
