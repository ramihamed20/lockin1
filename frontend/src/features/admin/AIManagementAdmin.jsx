import { useCallback, useEffect, useState } from "react";
import {
  discoverAdminAIModels,
  getAdminAIOverview,
  listAdminAIArtifacts,
  reviewAdminAIArtifact,
  searchAdminAIPDFs,
  setAdminAIPDFApproval,
  toggleAdminAIFlag,
  triggerAdminAIEmergencyKillSwitch,
  updateAdminAIModel,
} from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";

export default function AIManagementAdmin({ canManage = false }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const [overview, setOverview] = useState(null);
  const [artifacts, setArtifacts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pdfQuery, setPDFQuery] = useState("");
  const [pdfRows, setPDFRows] = useState([]);
  const [pdfReason, setPDFReason] = useState("");
  const [pdfRights, setPDFRights] = useState(false);
  const [pdfSearched, setPDFSearched] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [ov, art] = await Promise.all([
        getAdminAIOverview(),
        listAdminAIArtifacts("draft"),
      ]);
      setOverview(ov);
      setArtifacts(art?.items || []);
    } catch (err) {
      setError(err?.message || (isAr ? "تعذر تحميل لوحة إدارة الذكاء الاصطناعي." : "Failed to load AI Management console."));
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleDiscover = async () => {
    if (!canManage) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await discoverAdminAIModels();
      setNotice(
        res?.ok
          ? (isAr
              ? `تم اكتشاف ${res.discovered_count} نموذجاً وتوثيق ${res.verified_models?.length || 0} نموذجاً.`
              : `Discovered ${res.discovered_count} models and verified ${res.verified_models?.length || 0} candidates.`)
          : (isAr ? `تعذر الاكتشاف: ${res?.reason}` : `Discovery skipped/failed: ${res?.reason}`)
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || "Discovery failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleFlag = async (flagKey, nextVal) => {
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      await toggleAdminAIFlag(flagKey, nextVal);
      await loadAll();
    } catch (err) {
      setError(err?.message || "Flag toggle failed");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleModel = async (modelRow) => {
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      await updateAdminAIModel(modelRow.id, { is_enabled: !modelRow.is_enabled });
      await loadAll();
    } catch (err) {
      setError(err?.message || "Model update failed");
    } finally {
      setBusy(false);
    }
  };

  const handleKillSwitch = async () => {
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      await triggerAdminAIEmergencyKillSwitch();
      setNotice(isAr ? "تم تفعيل مفتاح الإيقاف الطارئ وتعطيل جميع نماذج Google AI." : "Emergency kill switch activated: all Google AI flags and models disabled.");
      await loadAll();
    } catch (err) {
      setError(err?.message || "Kill switch failed");
    } finally {
      setBusy(false);
    }
  };

  const handleReviewArtifact = async (artifactId, decision) => {
    if (!canManage) return;
    setBusy(true);
    setError("");
    try {
      await reviewAdminAIArtifact(artifactId, { validation_status: decision });
      await loadAll();
    } catch (err) {
      setError(err?.message || "Artifact review failed");
    } finally {
      setBusy(false);
    }
  };

  const searchPDFs = async () => {
    if (!canManage || pdfQuery.trim().length < 2) return;
    setBusy(true);
    setError("");
    try {
      const res = await searchAdminAIPDFs(pdfQuery.trim());
      setPDFRows(res?.items || []);
      setPDFSearched(true);
    } catch (err) {
      setError(err?.message || (isAr ? "تعذر البحث عن الملفات." : "PDF search failed."));
    } finally {
      setBusy(false);
    }
  };

  const changePDFApproval = async (row, approved) => {
    if (!canManage || pdfReason.trim().length < 8 || (approved && !pdfRights)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await setAdminAIPDFApproval({
        asset_id: row.asset_id,
        checksum: row.checksum,
        approved,
        reason: pdfReason.trim(),
        rights_confirmed: approved && pdfRights,
      });
      setPDFRows((rows) => rows.map((item) => item.checksum === row.checksum ? { ...item, approved } : item));
      setPDFReason("");
      setPDFRights(false);
      setNotice(isAr ? "تم حفظ قرار اعتماد الملف." : "PDF approval decision saved.");
    } catch (err) {
      setError(err?.message || (isAr ? "تعذر حفظ الاعتماد." : "PDF approval failed."));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview) {
    return <div className="a3-card">{isAr ? "جارٍ تحميل لوحة إدارة الذكاء الاصطناعي..." : "Loading AI Management console..."}</div>;
  }

  const googleProv = overview?.providers?.google_ai || {};
  const cfProv = overview?.providers?.cloudflare_workers_ai || {};
  const telemetry = overview?.telemetry || {};
  const queue = overview?.scientific_queue || {};
  const flags = overview?.flags || {};
  const models = overview?.models || [];

  return (
    <div className="a3-stack" data-testid="admin-ai-management">
      <div className="a3-card">
        <div className="a3-card-head">
          <div>
            <h2>{isAr ? "إدارة الذكاء الاصطناعي — Google AI والأسئلة الكتابية" : "AI Management — Google AI / Written Questions"}</h2>
            <p className="a3-muted">
              {isAr
                ? "بوابة مجانية للمحتوى الأكاديمي، ومسار Google مستقل للخطط الخاصة يتطلب اعتماد مشروع مدفوع، مع Cloudflare للأسئلة الكتابية."
                : "Public curriculum uses the free-tier gateway. Private study-plan Google AI requires separate paid-project approval; written questions retain Cloudflare."}
            </p>
          </div>
          {canManage && (
            <div className="a3-actions">
              <button type="button" className="a3-btn" disabled={busy} onClick={handleDiscover} data-testid="ai-discover-btn">
                {isAr ? "اكتشاف النماذج المتاحة" : "Discover Google Models"}
              </button>
              <button type="button" className="a3-btn a3-btn-danger" disabled={busy} onClick={handleKillSwitch} data-testid="ai-kill-switch-btn">
                {isAr ? "إيقاف طارئ شامل" : "Emergency Kill Switch"}
              </button>
            </div>
          )}
        </div>

        {error && <div className="a3-alert a3-alert-danger">{error}</div>}
        {notice && <div className="a3-alert a3-alert-info">{notice}</div>}

        <div className="a3-kpi-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "0.75rem", marginTop: "0.75rem" }}>
          <div className="a3-kpi">
            <span className="a3-muted">{isAr ? "مشروع Google AI" : "Google AI Project"}</span>
            <strong>{googleProv.project_id || "lookin-yt"}</strong>
            <small>{googleProv.configured ? `Key: ${googleProv.key_hint}` : (isAr ? "المفتاح غير مضبوط في البيئة" : "GEMINI_API_KEY not set")}</small>
          </div>
          <div className="a3-kpi">
            <span className="a3-muted">{isAr ? "Cloudflare (الأسئلة المقالية)" : "Cloudflare (Written Qs)"}</span>
            <strong>{cfProv.configured ? (isAr ? "متصل" : "Configured") : (isAr ? "غير مضبوط" : "Not configured")}</strong>
            <small>{cfProv.model_id}</small>
          </div>
          <div className="a3-kpi">
            <span className="a3-muted">{isAr ? "تكلفة البوابة المجانية" : "Free-tier gateway spend"}</span>
            <strong>${Number(telemetry.total_cost_usd || 0).toFixed(2)}</strong>
            <small>{isAr ? "الطبقة المجانية فقط" : "Free Tier Only"}</small>
          </div>
          <div className="a3-kpi">
            <span className="a3-muted">{isAr ? "نسبة إصابة الذاكرة المؤقتة" : "Cache Hit Rate"}</span>
            <strong>{Math.round(Number(telemetry.cache_hit_rate || 0) * 100)}%</strong>
            <small>{isAr ? `طلبات: ${telemetry.total_calls || 0} | 429: ${telemetry.rate_limited_429 || 0}` : `Calls: ${telemetry.total_calls || 0} | 429s: ${telemetry.rate_limited_429 || 0}`}</small>
          </div>
          <div className="a3-kpi">
            <span className="a3-muted">{isAr ? "طابور المراجعة العلمية" : "Scientific Review Queue"}</span>
            <strong>{queue.pending_drafts || 0}</strong>
            <small>{isAr ? `معتمد: ${queue.validated || 0} | منشور: ${queue.published || 0}` : `Validated: ${queue.validated || 0} | Published: ${queue.published || 0}`}</small>
          </div>
        </div>
      </div>

      {canManage && (
        <section className="a3-card" data-testid="ai-pdf-approvals">
          <h3>{isAr ? "اعتماد ملفات Starmo وStarsea" : "Starmo & Starsea PDF approvals"}</h3>
          <p className="a3-muted">
            {isAr
              ? "ابحث عن شيت منشور. اعتمد الملف فقط بعد التأكد من حق استخدام محتواه مع Google AI وفق شروط معالجة البيانات. الاعتماد خاص ببصمة الملف، والملفات المحمية من التصدير تبقى محجوبة."
              : "Search published sheets. Approve a PDF only after confirming rights to use its content with Google AI under the applicable data-use terms. Approval is tied to the exact file checksum; export-restricted PDFs remain blocked."}
          </p>
          <div className="a3-actions">
            <input
              aria-label={isAr ? "البحث عن شيت" : "Search published sheets"}
              value={pdfQuery}
              disabled={busy}
              onChange={(event) => {
                setPDFQuery(event.target.value);
                setPDFRows([]);
                setPDFSearched(false);
                setPDFRights(false);
              }}
              placeholder={isAr ? "اسم الشيت أو الملف" : "Sheet title or filename"}
            />
            <button type="button" className="a3-btn" disabled={busy || pdfQuery.trim().length < 2} onClick={searchPDFs}>
              {isAr ? "بحث" : "Search"}
            </button>
          </div>
          {pdfSearched && pdfRows.length === 0 && <p className="a3-muted">{isAr ? "لا توجد ملفات مطابقة." : "No matching PDFs."}</p>}
          {pdfRows.length > 0 && (
            <>
              <label>
                {isAr ? "سبب القرار (8 أحرف على الأقل)" : "Audit reason (at least 8 characters)"}
                <input value={pdfReason} maxLength={300} disabled={busy} onChange={(event) => setPDFReason(event.target.value)} />
              </label>
              <label>
                <input type="checkbox" checked={pdfRights} disabled={busy} onChange={(event) => setPDFRights(event.target.checked)} />
                {isAr ? "أؤكد أن لدينا حق معالجة الملف المحدد عبر Google AI." : "I confirm permission to process the selected PDF with Google AI."}
              </label>
              <div className="a3-stack">
                {pdfRows.map((row) => (
                  <div className="a3-card" key={row.asset_id}>
                    <strong>{row.title}</strong>
                    <div className="a3-muted">{row.filename} · {row.role}</div>
                    <small>{row.checksum}</small>
                    <p>{row.approved ? (isAr ? "معتمد" : "Approved") : (isAr ? "غير معتمد" : "Not approved")}</p>
                    {!row.eligible && <p className="a3-muted">{isAr ? "الملف غير مؤهل للمعالجة." : "File is not eligible for processing."}</p>}
                    <button type="button" className="a3-btn" disabled={busy || pdfReason.trim().length < 8 || (!row.approved && (!row.eligible || !pdfRights))} onClick={() => changePDFApproval(row, !row.approved)}>
                      {row.approved ? (isAr ? "إلغاء الاعتماد" : "Revoke") : (isAr ? "اعتماد الملف" : "Approve PDF")}
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      )}

      <div className="a3-card">
        <h3>{isAr ? "مفاتيح تفعيل ميزات Google AI (مغلقة افتراضياً)" : "Google AI Feature Flags (Fail-Closed Default OFF)"}</h3>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "0.75rem", marginTop: "0.5rem" }}>
          {Object.entries(flags).map(([key, meta]) => (
            <div key={key} className="a3-card" style={{ padding: "0.75rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.5rem" }}>
                <strong>{key}</strong>
                <span className={`a3-badge ${meta.effective ? "a3-badge-success" : "a3-badge-muted"}`}>
                  {meta.effective ? "ON" : "OFF"}
                </span>
              </div>
              {meta.blocked_by?.length > 0 && (
                <small className="a3-muted">{isAr ? "محجوب بواسطة: " : "Blocked by: "}{meta.blocked_by.join(", ")}</small>
              )}
              {canManage && (
                <div style={{ marginTop: "0.5rem" }}>
                  <button
                    type="button"
                    className="a3-btn a3-btn-sm"
                    disabled={busy}
                    onClick={() => handleToggleFlag(key, !meta.raw)}
                    data-testid={`ai-flag-toggle-${key}`}
                  >
                    {meta.raw ? (isAr ? "تعطيل" : "Disable") : (isAr ? "تفعيل" : "Enable")}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="a3-card">
        <h3>{isAr ? "سجل النماذج والحصص المقدّرة محلياً (إعادة ضبط يومية بتوقيت المحيط الهادئ)" : "Model Registry & Locally Estimated Quotas (Pacific Time RPD Reset)"}</h3>
        <p className="a3-muted">
          {isAr
            ? "ملاحظة: الأرقام أدناه هي تقديرات محلية من سجل الحصص وليست قيماً مؤكدة من المزود."
            : "Note: Usage and remaining figures below are Local Estimates from Lock-in's atomic quota ledger, not provider-confirmed counters."}
        </p>
        <div style={{ overflowX: "auto" }}>
          <table className="a3-table" data-testid="ai-model-registry-table">
            <thead>
              <tr>
                <th>{isAr ? "النموذج" : "Model"}</th>
                <th>{isAr ? "المزود" : "Provider"}</th>
                <th>{isAr ? "الحالة" : "Verified / Circuit"}</th>
                <th>{isAr ? "RPM (محلي)" : "RPM (Local Est.)"}</th>
                <th>{isAr ? "TPM (محلي)" : "TPM (Local Est.)"}</th>
                <th>{isAr ? "RPD المحيط الهادئ" : "RPD Pacific (Local Est.)"}</th>
                <th>{isAr ? "متوسط التأخير" : "Avg Latency"}</th>
                {canManage && <th>{isAr ? "إجراء" : "Action"}</th>}
              </tr>
            </thead>
            <tbody>
              {models.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.display_name}</strong>
                    <div className="a3-muted" style={{ fontSize: "0.8em" }}>{m.model_id}</div>
                  </td>
                  <td>{m.provider}</td>
                  <td>
                    <span className={`a3-badge ${m.free_tier_verified ? "a3-badge-success" : "a3-badge-muted"}`}>
                      {m.free_tier_verified ? "Verified" : "Unverified"}
                    </span>{" "}
                    <span className="a3-muted">{m.circuit_state}</span>
                  </td>
                  <td>{m.quota?.rpm_used_local ?? 0} / {m.quota?.rpm_effective_cap ?? m.quota?.rpm_limit}</td>
                  <td>{m.quota?.tpm_used_local ?? 0} / {m.quota?.tpm_effective_cap ?? m.quota?.tpm_limit}</td>
                  <td>{m.quota?.rpd_used_local ?? 0} / {m.quota?.rpd_effective_cap ?? m.quota?.rpd_limit}</td>
                  <td>{m.avg_latency_ms ? `${Math.round(m.avg_latency_ms)} ms` : "—"}</td>
                  {canManage && (
                    <td>
                      <button
                        type="button"
                        className="a3-btn a3-btn-sm"
                        disabled={busy || (!m.free_tier_verified && !m.is_enabled)}
                        onClick={() => handleToggleModel(m)}
                      >
                        {m.is_enabled ? (isAr ? "تعطيل" : "Disable") : (isAr ? "تفعيل" : "Enable")}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="a3-card">
        <h3>{isAr ? "طابور التحقق العلمي للمحتوى المولّد بالذكاء الاصطناعي (مسودات)" : "Scientific Validation Queue (AI Draft Artifacts)"}</h3>
        {artifacts.length === 0 ? (
          <p className="a3-muted">{isAr ? "لا توجد مسودات بانتظار المراجعة العلمية حالياً." : "No AI draft artifacts pending scientific review."}</p>
        ) : (
          <div className="a3-stack" data-testid="ai-artifacts-queue">
            {artifacts.map((art) => (
              <div key={art.id} className="a3-card" style={{ padding: "0.75rem" }}>
                <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
                  <div>
                    <strong>{art.artifact_type}</strong> — {art.concept_title_en || "General"} ({art.language})
                    <div className="a3-muted" style={{ fontSize: "0.85em" }}>
                      Model: {art.model_id} | Prompt: {art.prompt_version} | Status: {art.validation_status}
                    </div>
                  </div>
                  {canManage && (
                    <div className="a3-actions">
                      <button type="button" className="a3-btn a3-btn-sm" disabled={busy} onClick={() => handleReviewArtifact(art.id, "validated")}>
                        {isAr ? "اعتماد علمي" : "Validate"}
                      </button>
                      <button type="button" className="a3-btn a3-btn-sm a3-btn-danger" disabled={busy} onClick={() => handleReviewArtifact(art.id, "rejected")}>
                        {isAr ? "رفض" : "Reject"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
