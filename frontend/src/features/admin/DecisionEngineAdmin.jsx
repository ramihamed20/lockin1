import { useCallback, useEffect, useState } from "react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";

export default function DecisionEngineAdmin({ canManage = false }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [analytics, setAnalytics] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [sharedBundles, setSharedBundles] = useState([]);

  const [policyNotes, setPolicyNotes] = useState("");
  const [cooldownHours, setCooldownHours] = useState("48");
  const [balancedMinPriority, setBalancedMinPriority] = useState("0.72");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [an, pol, sb] = await Promise.all([
        intelligenceApi.adminP2Analytics(),
        intelligenceApi.adminListDecisionPolicies(),
        intelligenceApi.adminListSharedBundles(),
      ]);
      setAnalytics(an);
      setPolicies(pol.items || []);
      setSharedBundles(sb.items || []);
    } catch (err) {
      setError(err?.message || tr("Could not load Decision Engine console.", "تعذر تحميل وحدة محرك القرارات."));
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreatePolicy(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminCreateDecisionPolicy({
        notes: policyNotes.trim() || "Updated via Admin 3.0",
        config: {
          dismissal_cooldown_hours: Math.max(1, Number(cooldownHours) || 48),
          balanced_min_priority: Math.min(1, Math.max(0.1, Number(balancedMinPriority) || 0.72)),
        },
      });
      setPolicyNotes("");
      setNotice(tr("Draft decision policy version created.", "تم إنشاء مسودة إصدار سياسة قرارات جديدة."));
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Could not create policy draft.", "تعذر إنشاء مسودة السياسة."));
    } finally {
      setBusy(false);
    }
  }

  async function handlePublishPolicy(policyId) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminPublishDecisionPolicy(policyId);
      setNotice(tr("Decision policy version published and audited.", "تم نشر إصدار سياسة القرارات وتوثيقه."));
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Publish failed.", "تعذر النشر."));
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleFlag(flagName, nextEnabled) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminToggleFlag(flagName, nextEnabled, "admin_3_0_decision_console");
      setNotice(
        tr(
          `Flag "${flagName}" set to ${nextEnabled ? "ON" : "OFF"} across all worker processes.`,
          `تم ضبط العلم "${flagName}" إلى ${nextEnabled ? "مفعّل" : "متوقف"} عبر جميع العمليات.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Could not toggle flag.", "تعذر تبديل العلم."));
    } finally {
      setBusy(false);
    }
  }

  async function handleEmergencyDisable(scope) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await intelligenceApi.adminEmergencyDisableFlags(scope);
      setNotice(
        tr(
          `Emergency kill switch executed (${scope.toUpperCase()}): disabled ${(res.disabled_flags || []).length} flags.`,
          `تم تفعيل مفتاح الإيقاف الطارئ (${scope.toUpperCase()}): تم إيقاف ${(res.disabled_flags || []).length} أعلام.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Emergency disable failed.", "تعذر الإيقاف الطارئ."));
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewSharedBundle(cacheId, nextStatus) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminReviewSharedBundle(cacheId, nextStatus);
      setNotice(
        tr(
          `Shared Tier 1 bundle marked as ${nextStatus}.`,
          `تم تحديث حالة حزمة المستوى 1 إلى ${nextStatus}.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Could not update shared bundle.", "تعذر تحديث الحزمة المشتركة."));
    } finally {
      setBusy(false);
    }
  }

  const [dryRunResult, setDryRunResult] = useState(null);

  async function handleBackfillDryRun() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const res = await intelligenceApi.adminBackfillDryRun({ batch_size: 100 });
      setDryRunResult(res);
      setNotice(
        tr(
          `Backfill dry-run completed (read-only): scanned ${res?.totals?.scanned ?? 0} rows.`,
          `اكتمل الفحص التجريبي للاستيراد التاريخي (للقراءة فقط): تم فحص ${res?.totals?.scanned ?? 0} سجل.`
        )
      );
    } catch (err) {
      setError(err?.message || tr("Backfill dry-run failed.", "تعذر الفحص التجريبي للاستيراد."));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !analytics) {
    return <LoadingPanel />;
  }

  const flags = analytics?.flags || {};
  const dec = analytics?.decision_engine || {};
  const bun = analytics?.personal_bundles || {};
  const ob = analytics?.outbox || {};
  const cov = analytics?.mapping_coverage || {};
  const ledger = ob.suppression_ledger_health || {};

  return (
    <div className="a3-stack" data-testid="admin-decision-engine">
      <div className="a3-card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>{tr("Decision Engine & Deterministic Intelligence (P2)", "محرك القرارات والذكاء الحتمي (P2)")}</h2>
            <p style={{ margin: "4px 0 0", opacity: 0.78 }}>
              {tr(
                "Zero-PII operational governance: policy versioning, intervention effectiveness, Tier 0/1 PersonalBundles, outbox SLO, and 7-flag dependency DAG ($0 AI).",
                "حوكمة تشغيلية خالية من البيانات الشخصية: إصدارات السياسات، فعالية التدخلات، حزم المستوى 0/1، أداء الطابور، وشجرة الأعلام السبعة ($0 ذكاء اصطناعي)."
              )}
            </p>
          </div>
          {canManage && (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="btn btn-soft"
                disabled={busy}
                data-testid="emergency-disable-p2"
                onClick={() => void handleEmergencyDisable("p2")}
              >
                {tr("Emergency Disable P2", "إيقاف طارئ لـ P2")}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                data-testid="emergency-disable-all"
                onClick={() => void handleEmergencyDisable("all")}
              >
                {tr("Kill All Intelligence Flags", "إيقاف كافة أعلام الذكاء")}
              </button>
            </div>
          )}
        </div>
        {notice && <p role="status" style={{ marginTop: 10, color: "var(--success, #15803d)" }}>{notice}</p>}
        {error && <ErrorPanel message={error} onRetry={loadAll} />}
      </div>

      {/* KPI Metrics Row */}
      <div className="a3-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
        <div className="a3-card">
          <small>{tr("Decisions / Interventions", "القرارات / التدخلات")}</small>
          <strong style={{ display: "block", fontSize: "1.35rem" }} data-testid="kpi-decisions">
            {dec.decisions_total ?? 0} / {dec.interventions_total ?? 0}
          </strong>
          <small>{tr("Verified", "مُتحقق منها")}: {dec.verified_interventions_count ?? 0}</small>
        </div>
        <div className="a3-card">
          <small>{tr("Avg Effectiveness Delta", "متوسط تحسّن الإتقان")}</small>
          <strong style={{ display: "block", fontSize: "1.35rem" }}>
            {dec.average_effectiveness_delta != null ? `${(dec.average_effectiveness_delta * 100).toFixed(1)}%` : "—"}
          </strong>
          <small>{tr("Quality Escalations", "تصعيد جودة")}: {dec.escalated_to_quality_count ?? 0}</small>
        </div>
        <div className="a3-card">
          <small>{tr("PersonalBundles (Tier 0 / 1)", "الحزم الشخصية (0 / 1)")}</small>
          <strong style={{ display: "block", fontSize: "1.35rem" }} data-testid="kpi-bundles">
            {bun.bundles_total ?? 0} ({bun.shared_cache_hits ?? 0} {tr("T1 hits", "إصابات T1")})
          </strong>
          <small>{tr("AI Spend", "إنفاق AI")}: $0.00 (Tier 2/3 OFF)</small>
        </div>
        <div className="a3-card">
          <small>{tr("Outbox Throughput / Pending", "سرعة الطابور / المعلّق")}</small>
          <strong style={{ display: "block", fontSize: "1.35rem" }} data-testid="kpi-outbox">
            {ob.recent_throughput_events_per_sec ?? 0}/s · {ob.counts?.pending ?? 0}
          </strong>
          <small>
            {tr("Lag", "التأخر")}: {ob.oldest_pending_lag_seconds ?? 0}s · {tr("Ledger", "السجل")}: {ledger.healthy ? "OK" : "CHECK"}
          </small>
        </div>
        <div className="a3-card">
          <small>{tr("Knowledge Coverage", "تغطية الرسم المعرفي")}</small>
          <strong style={{ display: "block", fontSize: "1.35rem" }}>
            {cov.question_bank?.coverage_pct ?? cov.summary?.mapped_questions_pct ?? cov.questions_mapped_pct ?? 0}%
          </strong>
          <small>
            {tr("Dirty Queue", "قائمة التقييم")}: {analytics?.decision_queue?.pending ?? dec.dirty_concepts_pending ?? 0}
            {" · "}
            {tr("Lag", "التأخر")}: {analytics?.decision_queue?.oldest_pending_lag_seconds ?? 0}s
          </small>
        </div>
      </div>

      {/* 7-Flag Dependency DAG */}
      <section className="a3-card" data-testid="admin-flag-dag">
        <h3>{tr("7-Flag Dependency DAG (Addendum C-12)", "شجرة تبعيات الأعلام السبعة (الملحق C-12)")}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(250px, 1fr))", gap: 10 }}>
          {Object.entries(flags).map(([name, info]) => (
            <div
              key={name}
              data-testid={`flag-node-${name}`}
              style={{
                padding: 12,
                borderRadius: 10,
                border: "1px solid var(--border)",
                display: "grid",
                gap: 6,
                minWidth: 0,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8, minWidth: 0 }}>
                <strong style={{ fontSize: "0.84rem", overflowWrap: "anywhere", minWidth: 0 }}>{name}</strong>
                <span className="a3-pill" style={{ flexShrink: 0 }}>{info.phase || "P1"}</span>
              </div>
              <small style={{ opacity: 0.78, overflowWrap: "anywhere" }}>
                {tr("Parents", "الآباء")}: {(info.parents || []).length ? info.parents.join(" → ") : tr("Root", "جذر")}
              </small>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span data-testid={`flag-effective-${name}`} style={{ fontSize: "0.84rem" }}>
                  {tr("Effective", "الفعّال")}: <strong>{info.effective ? "ON" : "OFF"}</strong> (raw: {info.raw ? "ON" : "OFF"})
                </span>
                {canManage && (
                  <button
                    type="button"
                    className={`btn compact ${info.raw ? "btn-soft" : "btn-primary"}`}
                    disabled={busy}
                    data-testid={`flag-toggle-${name}`}
                    onClick={() => void handleToggleFlag(name, !info.raw)}
                  >
                    {info.raw ? tr("Disable", "تعطيل") : tr("Enable", "تفعيل")}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Versioned Decision Policies */}
      <section className="a3-card" data-testid="admin-decision-policies">
        <h3>{tr("Versioned Decision Policies", "إصدارات سياسات محرك القرارات")}</h3>
        {canManage && (
          <form onSubmit={handleCreatePolicy} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <label style={{ display: "grid", gap: 4, fontSize: "0.82rem" }}>
              {tr("Dismissal Cooldown (h)", "تهدئة التجاهل (ساعة)")}
              <input
                type="number"
                min="1"
                max="336"
                value={cooldownHours}
                onChange={(e) => setCooldownHours(e.target.value)}
                data-testid="policy-cooldown-input"
              />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: "0.82rem" }}>
              {tr("Balanced Min Priority", "أدنى أولوية (متوازن)")}
              <input
                type="number"
                step="0.01"
                min="0.1"
                max="1.0"
                value={balancedMinPriority}
                onChange={(e) => setBalancedMinPriority(e.target.value)}
                data-testid="policy-priority-input"
              />
            </label>
            <label style={{ display: "grid", gap: 4, fontSize: "0.82rem", flex: "1 1 200px" }}>
              {tr("Audit Notes", "ملاحظات التدقيق")}
              <input
                type="text"
                value={policyNotes}
                onChange={(e) => setPolicyNotes(e.target.value)}
                placeholder={tr("Reason for policy revision", "سبب تعديل السياسة")}
                data-testid="policy-notes-input"
              />
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy} data-testid="create-policy-btn">
              {tr("Create Draft Policy", "إنشاء مسودة سياسة")}
            </button>
          </form>
        )}

        <div style={{ display: "grid", gap: 8 }}>
          {policies.length === 0 ? (
            <p style={{ margin: 0, opacity: 0.75 }}>
              {tr("Using built-in deterministic defaults (v0).", "يتم استخدام الإعدادات الافتراضية الحتمية (v0).")}
            </p>
          ) : (
            policies.map((pol) => (
              <div
                key={pol.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div>
                  <strong>v{pol.version_number}</strong> · <span className="a3-pill">{pol.status}</span>
                  <div style={{ fontSize: "0.82rem", opacity: 0.8 }}>{pol.notes || "—"}</div>
                </div>
                {canManage && pol.status !== "published" && (
                  <button
                    type="button"
                    className="btn btn-primary compact"
                    disabled={busy}
                    data-testid={`publish-policy-${pol.version_number}`}
                    onClick={() => void handlePublishPolicy(pol.id)}
                  >
                    {tr("Publish", "نشر")}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Tier 1 Curated SharedBundleCache */}
      <section className="a3-card" data-testid="admin-shared-bundles">
        <h3>{tr("Tier 1 SharedBundleCache (Zero-PII Curated)", "حزم المستوى 1 المشتركة (معتمدة وخالية من البيانات الشخصية)")}</h3>
        {sharedBundles.length === 0 ? (
          <p style={{ margin: 0, opacity: 0.75 }}>
            {tr("No curated Tier 1 shared bundles yet. Tier 0 deterministic assembly runs automatically.", "لا توجد حزم مشتركة معتمدة بعد. التجميع الحتمي للمستوى 0 يعمل تلقائياً.")}
          </p>
        ) : (
          <div style={{ display: "grid", gap: 8 }}>
            {sharedBundles.map((sc) => (
              <div
                key={sc.id}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div>
                  <strong dir="auto">{isAr ? sc.title_ar : sc.title_en}</strong> ·{" "}
                  <span className="a3-pill">{sc.status}</span>
                  <div style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                    {sc.cache_key} · {sc.item_count} {tr("items", "عناصر")} · {sc.hit_count} {tr("hits", "إصابات")}
                  </div>
                </div>
                {canManage && (
                  <div style={{ display: "flex", gap: 6 }}>
                    {sc.status !== "approved" && (
                      <button
                        type="button"
                        className="btn btn-primary compact"
                        disabled={busy}
                        onClick={() => void handleReviewSharedBundle(sc.id, "approved")}
                      >
                        {tr("Approve", "اعتماد")}
                      </button>
                    )}
                    {sc.status !== "invalidated" && (
                      <button
                        type="button"
                        className="btn btn-soft compact"
                        disabled={busy}
                        onClick={() => void handleReviewSharedBundle(sc.id, "invalidated")}
                      >
                        {tr("Invalidate", "إبطال")}
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Historical Backfill Management (Read-Only Dry-Run & Cursors) */}
      <section className="a3-card" data-testid="admin-backfill-management">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <div>
            <h3 style={{ margin: 0 }}>
              {tr("Historical Backfill Management (Read-Only Dry-Run)", "إدارة الاستيراد التاريخي (فحص تجريبي فقط)")}
            </h3>
            <p style={{ margin: "4px 0 0", opacity: 0.8, fontSize: "0.85rem" }}>
              {tr(
                "Supported sources: ",
                "المصادر المدعومة: "
              )}
              {(analytics?.supported_backfill_sources || []).join(", ") || "—"}
            </p>
          </div>
          {canManage && (
            <button
              type="button"
              className="btn btn-soft compact"
              disabled={busy}
              data-testid="backfill-dry-run-btn"
              onClick={() => void handleBackfillDryRun()}
            >
              {tr("Run Safe Dry-Run Estimate", "تشغيل تقدير تجريبي آمن")}
            </button>
          )}
        </div>
        {dryRunResult?.totals && (
          <p style={{ marginTop: 10, fontSize: "0.85rem" }} data-testid="backfill-dry-run-summary">
            {tr("Scanned", "تم الفحص")}: <strong>{dryRunResult.totals.scanned ?? 0}</strong> ·{" "}
            {tr("Would emit", "سيتم إصدار")}: <strong>{dryRunResult.totals.emitted ?? 0}</strong> ·{" "}
            {tr("Duplicates", "مكرر")}: <strong>{dryRunResult.totals.duplicates ?? 0}</strong> ·{" "}
            {tr("Suppressed", "محجوب خصوصية")}: <strong>{dryRunResult.totals.skipped_suppressed ?? 0}</strong>
          </p>
        )}
        {(analytics?.backfill_cursors || []).length > 0 && (
          <div style={{ overflowX: "auto", marginTop: 10 }}>
            <table className="a3-table">
              <thead>
                <tr>
                  <th>{tr("Source", "المصدر")}</th>
                  <th>{tr("Status", "الحالة")}</th>
                  <th>{tr("Scanned", "المفحوص")}</th>
                  <th>{tr("Emitted", "المُصدر")}</th>
                  <th>{tr("Duplicates", "المكرر")}</th>
                </tr>
              </thead>
              <tbody>
                {analytics.backfill_cursors.map((c) => (
                  <tr key={c.source_name}>
                    <td><code>{c.source_name}</code></td>
                    <td><span className="a3-pill">{c.status}</span></td>
                    <td>{c.total_scanned}</td>
                    <td>{c.total_emitted}</td>
                    <td>{c.total_duplicates}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
