import { Check, Sparkles, Target } from "lucide-react";
import "./assessment-system.css";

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
          <span className="assessment-completion__emblem">
            {effectiveTone === "success" ? <Check size={30} strokeWidth={2.4} /> : effectiveTone === "warning" ? <Target size={28} /> : <Sparkles size={28} />}
          </span>
        )}
      </div>

      <div className="assessment-completion__copy">
        <h2 ref={headingRef} id={headingId} tabIndex={headingRef ? -1 : undefined} dir="auto">{title}</h2>
        {subtitle && <p className="assessment-completion__subtitle muted" dir="auto">{subtitle}</p>}
        {xpLabel && <span className="question-xp-chip">{xpLabel}</span>}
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
