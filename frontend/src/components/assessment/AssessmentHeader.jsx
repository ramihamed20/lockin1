import { useEffect, useId, useRef, useState } from "react";
import { BookOpen, ChevronDown, MoreHorizontal } from "lucide-react";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
import { usePresence } from "../../lib/motion.js";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { AssessmentResultArt } from "./AssessmentResultArt.jsx";
import "../shared/question-flow.css";
import "./assessment-system.css";

/**
 * Compact, single-row assessment progress header.
 *
 * Displays only essential progress context: the current position (`12 / 50`),
 * an optional status/timer slot, an organized session-actions menu (keeping
 * destructive/reset controls like Restart out of the main solving surface),
 * and one unified progress track (segmented rail up to 60 items, smooth bar
 * beyond 60) with no redundant remaining-count text.
 */
export function AssessmentHeader({
  current,
  total,
  progressValue = current,
  ariaProgress = "",
  progressLabel = "",
  meta = null,
  items = null,
  currentIndex = -1,
  onSelectIndex = null,
  actions = [],
  trailing = null,
  className = ""
}) {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const menuId = useId();
  const visibleActions = Array.isArray(actions) ? actions.filter(Boolean) : [];
  const safeTotal = Math.max(1, Number(total) || 1);
  const ratio = Math.min(1, Math.max(0, (Number(progressValue) || 0) / safeTotal));
  const useRail = Array.isArray(items) && items.length > 0 && items.length <= 60;

  useEffect(() => {
    if (!menuOpen) return undefined;
    function onPointerDown(event) {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  return (
    <header className={`assessment-header question-progress ${className}`.trim()}>
      <div className="assessment-header__bar question-progress-meta">
        <div className="assessment-header__lead">
          <strong
            className="assessment-header__counter"
            aria-live="polite"
            aria-label={ariaProgress || t("questions.progress", { index: current, total })}
          >
            <bdi dir="ltr">{current} / {total}</bdi>
          </strong>
          {meta && <div className="assessment-header__meta">{meta}</div>}
        </div>
        {(visibleActions.length > 0 || trailing) && (
          <div className="assessment-header__controls question-progress-side">
            {trailing}
            {visibleActions.length > 0 && (
              <div className="assessment-menu" ref={menuRef}>
                <button
                  ref={triggerRef}
                  type="button"
                  className="assessment-menu__trigger"
                  aria-label={t("questions.sessionActions")}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </button>
                {menuOpen && (
                  <div className="assessment-menu__popover" id={menuId} role="menu">
                    {visibleActions.map((action) => (
                      <button
                        key={action.id || action.label}
                        type="button"
                        role="menuitem"
                        className={`assessment-menu__item${action.danger ? " is-danger" : ""}`}
                        disabled={Boolean(action.disabled)}
                        onClick={() => {
                          setMenuOpen(false);
                          action.onClick?.();
                        }}
                      >
                        {action.icon && <Icon name={action.icon} size={16} aria-hidden="true" />}
                        <span>{action.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      <div
        className="assessment-header__track question-progress-track"
        role="progressbar"
        aria-label={progressLabel || t("questions.progressLabel")}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={progressValue}
      >
        {!useRail && <span className="assessment-header__fill" style={{ transform: `scaleX(${ratio})` }} />}
        {useRail && (
          <span className="question-rail" aria-hidden={!onSelectIndex}>
            {items.map((item, itemIndex) => {
              const state = item.state || "open";
              const isCurrent = itemIndex === currentIndex;
              if (onSelectIndex) {
                return (
                  <button
                    key={item.id ?? itemIndex}
                    type="button"
                    className="question-rail__step"
                    data-state={state}
                    data-current={isCurrent ? "" : undefined}
                    aria-current={isCurrent ? "step" : undefined}
                    aria-label={t("questions.questionLabel", { number: itemIndex + 1 })}
                    onClick={() => onSelectIndex(itemIndex)}
                  />
                );
              }
              return (
                <i
                  key={item.id ?? itemIndex}
                  data-state={state}
                  data-current={isCurrent ? "" : undefined}
                />
              );
            })}
          </span>
        )}
      </div>
    </header>
  );
}

const RING_RADIUS = 44;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Unified completion and results summary hero used across sheet questions,
 * practical exams, written exams, review sessions, and released quiz results.
 * @param {{
 *   scorePercent?: number | null,
 *   scoreLabel?: import("react").ReactNode,
 *   scoreSub?: string,
 *   tone?: string,
 *   title: import("react").ReactNode,
 *   subtitle?: import("react").ReactNode,
 *   xpLabel?: string,
 *   stats?: Array<{ label: string, value: import("react").ReactNode, tone?: string }>,
 *   statsClassName?: string,
 *   railItems?: Array<{ id?: string | number, state?: string, label?: string }> | null,
 *   onSelectIndex?: ((index: number) => void) | null,
 *   headingRef?: import("react").RefObject<HTMLHeadingElement> | null,
 *   headingId?: string,
 *   children?: import("react").ReactNode,
 *   actions?: import("react").ReactNode,
 *   className?: string
 * }} props
 */
export function AssessmentCompletion({
  scorePercent = null,
  scoreLabel = null,
  scoreSub = "",
  tone = "accent",
  title,
  subtitle = "",
  xpLabel = "",
  stats = [],
  statsClassName = "",
  railItems = null,
  onSelectIndex = null,
  headingRef = null,
  headingId = undefined,
  children = null,
  actions = null,
  className = ""
}) {
  const clamped = scorePercent == null ? null : Math.min(100, Math.max(0, Math.round(Number(scorePercent) || 0)));
  const dashOffset = clamped == null ? RING_CIRCUMFERENCE : RING_CIRCUMFERENCE * (1 - clamped / 100);
  const effectiveTone = tone === "auto"
    ? (clamped != null && clamped >= 80 ? "success" : clamped != null && clamped >= 50 ? "accent" : "warning")
    : tone;
  const visibleStats = Array.isArray(stats) ? stats.filter((item) => item && item.value !== undefined && item.value !== null && item.value !== "") : [];

  return (
    <section
      className={`assessment-completion question-player question-player-summary ${className}`.trim()}
      data-tone={effectiveTone}
      aria-live="polite"
    >
      <div className="assessment-completion__hero">
        <div className="assessment-completion__visual" aria-hidden="true">
          {clamped != null ? (
            <div className="assessment-ring">
              <svg viewBox="0 0 104 104" width="104" height="104" focusable="false">
                <circle className="assessment-ring__track" cx="52" cy="52" r={RING_RADIUS} />
                <circle
                  className="assessment-ring__value"
                  cx="52"
                  cy="52"
                  r={RING_RADIUS}
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={dashOffset}
                />
              </svg>
              <div className="assessment-ring__center">
                <strong dir="ltr">
                  {scoreLabel || <>{clamped}<small>%</small></>}
                </strong>
                {scoreSub && <span dir="ltr">{scoreSub}</span>}
              </div>
            </div>
          ) : (
            <AssessmentResultArt tone={effectiveTone} />
          )}
        </div>

        <div className="assessment-completion__copy">
          <h2 ref={headingRef} id={headingId} tabIndex={headingRef ? -1 : undefined} dir="auto">{title}</h2>
          {subtitle && <p className="assessment-completion__subtitle muted" dir="auto">{subtitle}</p>}
          {xpLabel && <span className="question-xp-chip">{xpLabel}</span>}
        </div>

        {clamped != null && (
          <span className="assessment-completion__art" aria-hidden="true">
            <AssessmentResultArt tone={effectiveTone} />
          </span>
        )}
      </div>

      {visibleStats.length > 0 && (
        <dl className={`assessment-stat-strip ${statsClassName}`.trim()} data-cols={Math.min(visibleStats.length, 4)}>
          {visibleStats.map((stat) => (
            <div key={stat.label} className="assessment-stat-tile" data-tone={stat.tone || "neutral"}>
              <dt>{stat.label}</dt>
              <dd dir="ltr">{stat.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {Array.isArray(railItems) && railItems.length > 0 && railItems.length <= 60 && (
        <span className="question-rail assessment-completion__rail" aria-hidden={!onSelectIndex}>
          {railItems.map((item, idx) => onSelectIndex ? (
            <button
              key={item.id ?? idx}
              type="button"
              className="question-rail__step"
              data-state={item.state || "open"}
              aria-label={item.label || String(idx + 1)}
              onClick={() => onSelectIndex(idx)}
            />
          ) : (
            <i key={item.id ?? idx} data-state={item.state || "open"} />
          ))}
        </span>
      )}

      {children}

      {actions && (
        <div className="assessment-completion__actions question-player-actions">
          {actions}
        </div>
      )}
    </section>
  );
}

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
