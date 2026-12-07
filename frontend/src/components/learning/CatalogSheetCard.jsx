import { useState } from "react";
import { Link } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { FreeAccessUpgradeModal } from "../subscription/FreeAccessUpgradeModal.jsx";
import { sheetCoverTone, sheetReadingPosition } from "../../lib/sheetPresentation.js";
import { preloadWorkspaceModules, useOriginNavigate } from "../../lib/originTransition.js";
import { SmartSheetProgressBar } from "./SmartSheetProgressBar.jsx";

/** Shared sheet affordance for Materials and Questions catalogue routes. */
export function CatalogSheetCard({ material, sheet, to, actionLabel = "", detail = "", readingEntry = null, smartSheet = null }) {
  const { t, locale } = useI18n();
  const originClick = useOriginNavigate();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const isAr = locale === "ar";
  const title = sheet.title || `${material.title} Sheet ${sheet.number}`;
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
      {Number.isInteger(sheet.pageCount) && sheet.pageCount > 0 && <span className="sheet-library-pages">{t("materials.coverPages", { count: sheet.pageCount })}</span>}
    </span>
    <span className="sheet-library-body">
      <span className="sheet-library-subject" dir="auto">
        {material.title}
        {showFreeBadge && <span className="free-badge-pill" style={{ marginInlineStart: 8 }}>{isAr ? "مجاني" : "Free"}</span>}
        {locked && <span className="locked-badge-pill" style={{ marginInlineStart: 8 }}><Icon name="lock" size={12} aria-hidden="true" />{isAr ? "للمشتركين" : "Locked"}</span>}
        {!unavailable && !locked && smartSheet?.cached && <span className="smart-sheet-cached-badge" title={t("smartSheet.cachedBadge")}>{t("smartSheet.cachedBadge")}</span>}
      </span>
      <strong className="sheet-library-title" dir="auto">{title}</strong>
      <span className="sheet-library-description" dir="auto">{unavailable ? t("materials.sheetNotFoundText") : (sheet.summary || availability)}</span>
      {!unavailable && !locked && position && <span className="sheet-library-reading">
        <span>{t("dashboard.readingPage", { page: position.page, total: position.total })}</span>
        <span className="sheet-library-meter" role="progressbar" aria-label={t("dashboard.readingPosition")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={position.percent}><span style={{ width: `${position.percent}%` }} /></span>
      </span>}
      <span className="sheet-library-footer">
        <span className="sheet-library-detail"><Icon name={sheet.writtenQuestions ? "file-question" : "book-open"} size={16} aria-hidden="true" /><span dir="auto">{detail || (sheet.writtenQuestions
          ? t("questions.questionCount", { count: sheet.writtenQuestions.count }) + " · " + (isAr ? "كتابي" : "Written")
          : (sheet.summary ? meta : (sheet.number ? t("materials.coverSheet", { number: sheet.number }) : meta)))}</span></span>
        <span className="sheet-library-open" aria-hidden="true">{!unavailable && !locked && <span>{action}</span>}<Icon name={unavailable || locked ? "lock" : "chevron-right"} size={17} /></span>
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
  const isWorkspaceRoute = typeof to === "string" && (to.endsWith("/workspace") || to.endsWith("/summary"));
  const handleLinkClick = smartSheet?.onOpen
    ? (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault();
      smartSheet.onOpen(event.currentTarget);
    }
    : originClick(to, { preload: isWorkspaceRoute ? preloadWorkspaceModules : null });
  const link = <Link className={className} to={to} onClick={handleLinkClick} aria-label={`${action}: ${title}`}>{contents}</Link>;
  if (!smartSheet) return link;
  return (
    <div className="smart-sheet-card-wrap">
      {link}
      <SmartSheetProgressBar
        snapshot={smartSheet.snapshot}
        onCancel={smartSheet.onCancel}
        onRetry={smartSheet.onOpen}
        onStreamFallback={smartSheet.onStreamFallback}
      />
    </div>
  );
}
