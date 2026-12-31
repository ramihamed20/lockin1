import { Link } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { subjectCardStyle } from "../../lib/subjectCards.js";
import { SubjectCardArt } from "./SubjectCardArt.jsx";
import "../../styles/material-library.css";

/**
 * Shared subject selection card for every Questions bank (Normal, Exam, Lab,
 * Written), matching the approved Materials subject card layout with 3D
 * `SubjectCardArt` inside its tinted subject well.
 *
 * Keeps `.catalog-tile` on the card element so `SearchableDirectory` FLIP
 * filtering animations and existing selectors continue to work unchanged.
 *
 * @param {{
 *   subject: { slug?: string, id?: string, title: string },
 *   meta?: string,
 *   icon?: string,
 *   to?: string,
 *   onClick?: () => void
 * }} props
 */
export function QuestionSubjectCard({ subject, meta = "", icon = "file-question", to = "", onClick = undefined }) {
  const style = subjectCardStyle(subject);
  const className = "catalog-tile sheet-card catalog-sheet-card sheet-library-card subject-library-card--colorful question-subject-card";
  const body = (
    <>
      <span className="subject-library-head">
        <span className="subject-library-art-well" aria-hidden="true">
          <SubjectCardArt material={subject} className="subject-library-art" />
        </span>
        <span className="sheet-library-open" aria-hidden="true">
          <Icon name="chevron-right" size={16} />
        </span>
      </span>
      <span className="sheet-library-body">
        <strong className="sheet-library-title" dir="auto">{subject.title}</strong>
        {meta && (
          <span className="sheet-library-detail">
            <Icon name={icon} size={14} aria-hidden="true" />
            <span dir="auto">{meta}</span>
          </span>
        )}
      </span>
    </>
  );

  if (to) {
    return (
      <Link className={className} to={to} style={style}>
        {body}
      </Link>
    );
  }

  return (
    <button type="button" className={className} style={style} onClick={onClick}>
      {body}
    </button>
  );
}
