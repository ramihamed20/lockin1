import { Link } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { QuestionCategoryArt } from "./QuestionCategoryArt.jsx";
import "./assessment-system.css";

/**
 * Category-specific visual identity tokens so every question bank on the main
 * Questions hub is immediately recognizable without loud gradients or clutter.
 */
const CATEGORY_ACCENTS = {
  practice: "teal",
  years: "amber",
  "ai-sheet": "violet",
  written: "blue",
  lab: "emerald",
  mix: "rose"
};

/**
 * Distinctive Lock-in Questions hub category card with glossy 3D artwork.
 * Keeps `.catalog-tile` semantics for motion/interaction compatibility while
 * matching the approved 2x2 elevated Light/Dark visual identity.
 */
export function QuestionCategoryCard({ id = "", title, meta = "", icon: _icon = "file-question", to = "", status = "" }) {
  const { t } = useI18n();
  const accent = CATEGORY_ACCENTS[id] || "violet";
  const disabled = !to;
  const content = (
    <>
      <span className="qcat-card__badge" aria-hidden="true">
        <QuestionCategoryArt category={id} />
      </span>
      <span className="qcat-card__footer">
        <span className="qcat-card__body">
          <strong className="qcat-card__title" dir="auto">{title}</strong>
        </span>
        <span className={`qcat-card__trail${status ? " is-status" : ""}`} aria-hidden="true">
          {status ? (
            <>
              <Icon name="lock" size={13} />
              <span>{status}</span>
            </>
          ) : (
            <Icon name="chevron-right" size={18} />
          )}
        </span>
      </span>
    </>
  );

  return (
    <article
      className={`catalog-tile catalog-tile--question qcat-card ${disabled ? "is-pending" : "is-actionable"}`}
      data-category={id || undefined}
      data-accent={accent}
    >
      {to ? (
        <Link className="catalog-tile__surface qcat-card__surface" to={to} aria-label={t("materials.openNamed", { name: title })}>
          {content}
        </Link>
      ) : (
        <div className="catalog-tile__surface qcat-card__surface" aria-disabled="true" aria-label={[title, meta, status].filter(Boolean).join(". ")}>
          {content}
        </div>
      )}
    </article>
  );
}
