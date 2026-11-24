import { useMemo } from "react";
import { RadioGroup, RadioOption } from "../../components/ui/index.jsx";
import { formatDateTime, formatNumber } from "../../lib/i18n.js";

export function humanize(value) {
  return String(value || "Not available").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function shortDate(value) {
  if (!value) return "—";
  return formatDateTime(value);
}

export function money(value, currency = "USD", exponent = 2) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  try {
    return formatNumber(amount / Math.pow(10, Number(exponent) || 2), {
      style: "currency",
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: Number(exponent) || 2
    });
  } catch {
    return `${amount} ${currency}`;
  }
}

export function dateWindow(days) {
  const end = new Date();
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: start.toISOString().slice(0, 10), to: end.toISOString().slice(0, 10) };
}

export function Notice({ error = null, message = "" }) {
  const fields = error?.fields && typeof error.fields === "object"
    ? Object.entries(error.fields).flatMap(([name, values]) => `${humanize(name)}: ${Array.isArray(values) ? values.join(" ") : values}`)
    : [];
  if (!error && !message) return null;
  return (
    <div className={`form-alert ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>
      {typeof error === "string" ? error : error?.message || (error ? "Something went wrong. Try again." : message)}
      {fields.map((field) => <small key={field}>{field}</small>)}
    </div>
  );
}

export function Pager({ page, count, onPage }) {
  const canBack = page > 1;
  const canNext = page * 25 < count;
  return (
    <div className="operations-pager">
      <span>{count} server record{count === 1 ? "" : "s"}</span>
      <div>
        <button className="btn btn-soft compact" type="button" disabled={!canBack} onClick={() => onPage(page - 1)}>Previous</button>
        <button className="btn btn-soft compact" type="button" disabled={!canNext} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

export function FormButton({ pending, children, className = "btn btn-primary", ...props }) {
  return <button className={className} type="submit" disabled={pending} {...props}>{pending ? "Working…" : children}</button>;
}

export function SearchBar({ label, value, onChange, placeholder }) {
  return (
    <label className="field operations-search">
      <span>{label}</span>
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  );
}

export function RangePicker({ days, onChange }) {
  return (
    <RadioGroup className="creator-range" label="Analytics period" value={String(days)} onChange={(next) => onChange(Number(next))}>
      {[7, 30, 90].map((value) => (
        <RadioOption key={value} value={String(value)} className={days === value ? "active" : ""}>
          {value}d
        </RadioOption>
      ))}
    </RadioGroup>
  );
}

export function ActivityChart({ points, days }) {
  const filled = useMemo(() => {
    const values = new Map((points || []).map((point) => [point.day, Number(point.sessions) || 0]));
    const { from } = dateWindow(days);
    const cursor = new Date(`${from}T00:00:00Z`);
    return Array.from({ length: days }, (_, index) => {
      const day = new Date(cursor);
      day.setUTCDate(cursor.getUTCDate() + index);
      const key = day.toISOString().slice(0, 10);
      return { day: key, value: values.get(key) || 0 };
    });
  }, [days, points]);
  const width = 760;
  const height = 220;
  const pad = 26;
  const max = Math.max(1, ...filled.map((point) => point.value));
  const coords = filled.map((point, index) => ({
    ...point,
    x: pad + (index / Math.max(1, filled.length - 1)) * (width - pad * 2),
    y: height - pad - (point.value / max) * (height - pad * 2)
  }));
  const line = coords.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = coords.length ? `${line} L${coords.at(-1).x},${height - pad} L${coords[0].x},${height - pad} Z` : "";
  return (
    <div className="creator-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Daily study sessions over ${days} days`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="creator-chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--a3-accent, var(--accent))" stopOpacity=".30" />
            <stop offset="1" stopColor="var(--a3-accent, var(--accent))" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 1, 2, 3].map((row) => (
          <line key={row} x1={pad} x2={width - pad} y1={pad + row * ((height - pad * 2) / 3)} y2={pad + row * ((height - pad * 2) / 3)} />
        ))}
        <path className="creator-chart-area" d={area} />
        <path className="creator-chart-line" d={line} />
      </svg>
      <div className="creator-chart-axis">
        <span>{filled[0]?.day || "—"}</span>
        <span>Peak {formatNumber(max)}</span>
        <span>{filled.at(-1)?.day || "—"}</span>
      </div>
    </div>
  );
}
