import { useId, useState } from "react";
import { BookOpen, ChevronDown } from "lucide-react";
import { usePresence } from "../../lib/motion.js";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { useI18n } from "../I18nProvider.jsx";
import "./question-flow.css";
import "../assessment/assessment-system.css";

/**
 * The product's one explanation control: once a question is answered and the
 * explanation exists, an "Explanation" control reveals it in a dedicated
 * reading section in place. Returns null when there is no explanation.
 */
export function QuestionExplanation({ explanation, className = "", labelKey = "question.explanation", hideLabelKey = "question.hideExplanation" }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();
  const presence = usePresence(EXPRESSIVE_MOTION && open);
  const text = typeof explanation === "string" ? explanation.trim() : "";
  if (!text) return null;
  return (
    <div className={`question-explanation ${className}`.trim()}>
      <button
        className="btn btn-soft compact question-explanation-toggle"
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <BookOpen size={15} aria-hidden="true" />
        <span>{t(open ? hideLabelKey : labelKey)}</span>
        <ChevronDown size={15} className="question-explanation-chevron" aria-hidden="true" />
      </button>
      {(EXPRESSIVE_MOTION ? presence.mounted : open) && (
        <div
          ref={presence.ref}
          {...presence.attrs}
          id={id}
          className="question-explanation-body"
          data-motion6-overlay={EXPRESSIVE_MOTION ? "content" : undefined}
        >
          <p className="question-explanation-text" dir="auto">{text}</p>
        </div>
      )}
    </div>
  );
}
