import { useEffect, useId, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { Icon } from "../../lib/icons.jsx";
import { useI18n } from "../I18nProvider.jsx";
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
