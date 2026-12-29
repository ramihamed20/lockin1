import { useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { FreeAccessUpgradeModal } from "../subscription/FreeAccessUpgradeModal.jsx";
import { sheetCoverTone, sheetReadingPosition } from "../../lib/sheetPresentation.js";

/** Shared sheet affordance for Materials and Questions catalogue routes. */
export function CatalogSheetCard({ material, sheet, to, actionLabel = "", detail = "", readingEntry = null }) {
  const { t, locale } = useI18n();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const isAr = locale === "ar";
  const title = sheet.title || t("materials.coverSheet", { number: sheet.number });
  const position = sheetReadingPosition(readingEntry);
  const action = actionLabel || t(position ? "dashboard.resumeSheet" : "materials.openSheet");
  const editions = sheet.editions?.length ? sheet.editions : [sheet];
  const university = editions.find((item) => item.edition === "university") || editions[0];
  const lockin = editions.find((item) => item.edition === "lockin");
  const hasUniversity = university?.deliverable !== false;
  const hasLockin = Boolean(lockin && lockin.deliverable !== false);
  const availability = hasUniversity && hasLockin
    ? t("materials.editionsAvailable.both")
    : hasLockin
      ? t("materials.editionsAvailable.lockin")
      : hasUniversity
        ? t("materials.editionsAvailable.university")
        : t("materials.editionsAvailable.none");
  const meta = detail || availability;
  const unavailable = sheet.deliverable === false;
  const locked = !unavailable && sheet.is_locked === true;
  const showFreeBadge = !unavailable && !locked && sheet.access_status === "free";
  const contents = <>
    <span className="sheet-library-cover" data-tone={sheetCoverTone(material)}>
      <span className="sheet-library-file" aria-hidden="true"><Icon name={locked ? "lock" : "file"} size={25} /></span>
      <span className="sheet-library-copy">
        <strong className="sheet-library-title" dir="auto">{title}</strong>
        <span className="sheet-library-description" dir="auto">{unavailable ? t("materials.sheetNotFoundText") : (sheet.summary || availability)}</span>
      </span>
      {Number.isInteger(sheet.pageCount) && sheet.pageCount > 0 && <span className="sheet-library-pages">{t("materials.coverPages", { count: sheet.pageCount })}</span>}
    </span>
    <span className="sheet-library-body">
      {!unavailable && !locked && position && <span className="sheet-library-reading">
        <span>{t("dashboard.readingPage", { page: position.page, total: position.total })}</span>
        <span className="sheet-library-meter" role="progressbar" aria-label={t("dashboard.readingPosition")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position.percent}><span style={{ width: `${position.percent}%` }} /></span>
      </span>}
      <span className="sheet-library-footer">
        <span className="sheet-library-detail"><Icon name={sheet.writtenQuestions ? "file-question" : "book-open"} size={16} aria-hidden="true" /><span dir="auto">{detail || (sheet.writtenQuestions
          ? t("questions.questionCount", { count: sheet.writtenQuestions.count }) + " · " + (isAr ? "كتابي" : "Written")
          : (sheet.summary ? meta : (sheet.number ? t("materials.coverSheet", { number: sheet.number }) : meta)))}</span></span>
        {showFreeBadge && <span className="free-badge-pill">{isAr ? "مجاني" : "Free"}</span>}
        {locked && <span className="locked-badge-pill">{isAr ? "للمشتركين" : "Subscribers only"}</span>}
        {!unavailable && !locked && <span className="sheet-library-open" aria-hidden="true"><span>{action}</span><Icon name="chevron-right" size={17} /></span>}
      </span>
    </span>
  </>;
  const className = `sheet-card catalog-sheet-card sheet-library-card${unavailable ? " is-unavailable" : ""}${locked ? " is-locked" : ""}`;
  if (unavailable) {
    return <article className={className} data-unavailable="true">{contents}</article>;
  }
  if (locked) {
    return <>
      <button
        type="button"
        className={className}
        data-locked="true"
        aria-label={`${isAr ? "محتوى مقفل" : "Locked"}: ${title}`}
        onClick={() => setUpgradeOpen(true)}
      >
        {contents}
      </button>
      <FreeAccessUpgradeModal
        open={upgradeOpen}
        onClose={() => setUpgradeOpen(false)}
        surface="materials"
        resourceId={sheet.learningObjectId || sheet.slug || ""}
        learningObjectId={sheet.learningObjectId || ""}
      />
    </>;
  }
  return <Link className={className} to={to} aria-label={`${action}: ${title}`}>{contents}</Link>;
}
