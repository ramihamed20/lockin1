import { Link } from "react-router-dom";
import { Icon } from "../../lib/icons.jsx";
import { formatNumber } from "../../lib/i18n.js";

export function AdminCard({ title = "", subtitle = "", badge = null, action = null, className = "", children }) {
  return (
    <section className={`a3-card ${className}`.trim()}>
      {(title || badge || action) && (
        <header className="a3-card-head">
          <div>
            {title && <h2>{title}</h2>}
            {subtitle && <small>{subtitle}</small>}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {badge}
            {action}
          </div>
        </header>
      )}
      {children}
    </section>
  );
}

export function AdminKpi({ label, value, hint = "", icon = "activity", tone = "accent" }) {
  return (
    <article className="a3-kpi">
      <div className="a3-kpi-top">
        <span>{label}</span>
        <span className={`a3-kpi-icon tone-${tone}`} aria-hidden="true">
          <Icon name={icon} size={15} />
        </span>
      </div>
      <strong className="a3-kpi-value">{value ?? "—"}</strong>
      {hint && <span className="a3-kpi-hint">{hint}</span>}
    </article>
  );
}

export function AdminBadge({ tone = "neutral", children }) {
  return <span className={`a3-badge ${tone !== "neutral" ? `tone-${tone}` : ""}`.trim()}>{children}</span>;
}

export function AdminSubTabs({ tabs, active, onChange, label }) {
  if (!tabs || tabs.length <= 1) return null;
  return (
    <div className="a3-subtabs" role="tablist" aria-label={label}>
      {tabs.map((tab) => {
        const isActive = tab.key === active;
        return (
          <button
            key={tab.key}
            role="tab"
            type="button"
            aria-selected={isActive}
            className={`a3-subtab${isActive ? " is-active" : ""}`}
            onClick={() => onChange(tab.key)}
          >
            {tab.icon && <Icon name={tab.icon} size={15} />}
            <span>{tab.label}</span>
            {tab.count != null && <AdminBadge tone={tab.tone || "neutral"}>{formatNumber(tab.count)}</AdminBadge>}
          </button>
        );
      })}
    </div>
  );
}

export function AdminAttentionRow({ label, count, hint, to, icon = "activity", tone = "warning" }) {
  const waiting = Number(count) > 0;
  return (
    <Link className={`a3-attention-row${waiting ? ` is-waiting tone-${tone}` : ""}`} to={to}>
      <span className={`a3-kpi-icon ${waiting ? `tone-${tone}` : ""}`} aria-hidden="true">
        <Icon name={icon} size={15} />
      </span>
      <span className="a3-attention-copy">
        <strong>{label}</strong>
        <small>{waiting ? hint : "—"}</small>
      </span>
      <span className="a3-attention-count">{formatNumber(count || 0)}</span>
      <Icon name="chevron-right" size={15} />
    </Link>
  );
}

export function AdminMeter({ value, tone = "accent" }) {
  const clamped = Math.max(0, Math.min(100, Number(value) || 0));
  return (
    <div className={`a3-meter tone-${tone}`} role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${clamped}%` }} />
    </div>
  );
}
