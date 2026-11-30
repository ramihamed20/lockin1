import { useCallback, useEffect, useState } from "react";
import { studyPlanV3Api } from "../../api/studyPlanV3.js";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { formatDateTime } from "../../lib/i18n.js";
import { sp3Text } from "./studyPlanV3Copy.js";

function MetricBar({ label, value }) {
  const numeric = typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : null;
  return (
    <div className="sp3-bar-row">
      <div className="sp3-bar-label">
        <span>{label}</span>
        <strong>{numeric === null ? "—" : `${Math.round(numeric)}%`}</strong>
      </div>
      <div className="sp3-bar-track" role="progressbar" aria-valuenow={numeric ?? 0} aria-valuemin={0} aria-valuemax={100}>
        <div className="sp3-bar-fill" style={{ width: `${numeric ?? 0}%` }} />
      </div>
    </div>
  );
}

/**
 * Lazy-loaded Study Plan 3.0 Analytics view.
 * Strictly separates Task Completion %, Verified Coverage %, Declared External %,
 * Bayesian Mastery, Readiness (0-100), and Schedule Risk, plus the 48h Report.
 */
export default function AnalyticsPanel() {
  const { locale } = useI18n();
  const tr = (key, params) => sp3Text(locale, key, params);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async (signal) => {
    setLoading(true);
    try {
      const payload = await studyPlanV3Api.getAnalytics({ signal });
      if (!signal?.aborted) {
        setData(payload);
        setError(null);
      }
    } catch (err) {
      if (!signal?.aborted) setError(err);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function handleRefreshReport() {
    if (refreshing) return;
    setRefreshing(true);
    setError(null);
    try {
      await studyPlanV3Api.refreshAnalytics();
      await load();
    } catch (err) {
      setError(err);
    } finally {
      setRefreshing(false);
    }
  }

  if (loading) return <LoadingPanel />;
  if (error && !data) return <ErrorPanel message={error?.message || "Could not load analytics."} onRetry={() => load()} />;

  const subjects = Array.isArray(data?.subjects) ? data.subjects : [];
  const report = data?.latest_report || null;
  const reportOutput = report?.output && typeof report.output === "object" ? report.output : null;

  return (
    <section style={{ display: "grid", gap: 16 }} aria-label={tr("analyticsTitle")}>
      <div className="sp3-task-head">
        <div>
          <h2 style={{ margin: 0 }}>{tr("analyticsTitle")}</h2>
          <p className="sp3-reason" style={{ marginTop: 4 }}>{tr("analyticsDisclaimer")}</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleRefreshReport} disabled={refreshing}>
          {refreshing ? tr("analyticsRefreshing") : tr("analyticsRefreshBtn")}
        </button>
      </div>

      {error && <div className="sp3-banner error" role="alert">{error?.message}</div>}

      <div className="sp3-kpis">
        <div className="sp3-kpi">
          <small>{tr("analyticsOverall")}</small>
          <strong>{data?.overall_readiness != null ? `${data.overall_readiness} / 100` : "—"}</strong>
        </div>
        <div className="sp3-kpi">
          <small>{tr("analyticsLastReport")}</small>
          <strong style={{ fontSize: "0.95rem" }}>
            {report?.created_at ? formatDateTime(report.created_at) : "—"}
          </strong>
        </div>
      </div>

      {/* 48h Report Card */}
      <article className="sp3-card">
        <div className="sp3-task-head">
          <h3 style={{ margin: 0 }}>{tr("analyticsLastReport")}</h3>
          {report && (
            <span className={`sp3-pill ${report.fallback_used ? "warn" : "accent"}`}>
              {report.fallback_used ? tr("analyticsFallbackBadge") : tr("analyticsAiBadge")}
            </span>
          )}
        </div>
        {reportOutput ? (
          <div style={{ display: "grid", gap: 10 }}>
            {reportOutput.summary && <p style={{ margin: 0 }}>{reportOutput.summary}</p>}
            {Array.isArray(reportOutput.recommendations) && reportOutput.recommendations.length > 0 && (
              <ul style={{ margin: 0, paddingInlineStart: 20, display: "grid", gap: 6 }}>
                {reportOutput.recommendations.map((rec, idx) => (
                  <li key={idx}>
                    {typeof rec === "string" ? rec : (rec.text || rec.action || rec.title || JSON.stringify(rec))}
                  </li>
                ))}
              </ul>
            )}
            {Array.isArray(reportOutput.weak_areas) && reportOutput.weak_areas.length > 0 && (
              <div className="sp3-meta-row">
                {reportOutput.weak_areas.map((area, idx) => (
                  <span key={idx} className="sp3-pill warn">
                    {typeof area === "string" ? area : (area.subject || area.title || String(area))}
                  </span>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="sp3-reason">{tr("analyticsNoReport")}</p>
        )}
      </article>

      {/* Per-subject separated metrics */}
      <div className="sp3-subject-grid">
        {subjects.map((subj) => {
          const riskTone = subj.schedule_risk === "critical" || subj.schedule_risk === "at_risk"
            ? "danger"
            : subj.schedule_risk === "tight" ? "warn" : "ok";
          return (
            <article key={subj.catalog_subject_id} className="sp3-card">
              <div className="sp3-task-head">
                <div>
                  <h3 className="sp3-task-title">{subj.subject_title}</h3>
                  <div className="sp3-meta-row" style={{ marginTop: 4 }}>
                    <span className="sp3-pill accent">{tr(`sheetState_${subj.sheet_state}`)}</span>
                    <span className={`sp3-pill ${riskTone}`}>{tr(`risk_${subj.schedule_risk}`)}</span>
                    <span className="sp3-pill">{tr("analyticsSample", { n: subj.sample_size ?? 0 })}</span>
                  </div>
                </div>
                <strong>{subj.readiness_score != null ? `${subj.readiness_score}` : "—"}</strong>
              </div>

              <div className="sp3-metric-bars">
                <MetricBar label={tr("analyticsCoverage")} value={subj.verified_coverage_pct} />
                <MetricBar label={tr("analyticsCompletion")} value={subj.task_completion_pct} />
                <MetricBar label={tr("analyticsMastery")} value={subj.mastery_score} />
                {Number(subj.declared_external_pct) > 0 && (
                  <MetricBar label={tr("analyticsExternal")} value={subj.declared_external_pct} />
                )}
              </div>

              {subj.confidence === "insufficient_data" && (
                <small className="sp3-reason">{tr("analyticsInsufficient")}</small>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
