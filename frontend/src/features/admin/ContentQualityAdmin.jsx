import { useCallback, useEffect, useState } from "react";
import { intelligenceApi } from "../../api/intelligence.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";

export default function ContentQualityAdmin({ canManage = false }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [overview, setOverview] = useState(null);
  const [flags, setFlags] = useState([]);
  const [issueReports, setIssueReports] = useState([]);

  const [targetType, setTargetType] = useState("question_version");
  const [targetId, setTargetId] = useState("");
  const [reasonCode, setReasonCode] = useState("faulty_answer_key");
  const [severity, setSeverity] = useState("high");
  const [notes, setNotes] = useState("");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [ov, fl, ir] = await Promise.all([
        intelligenceApi.adminOverview(),
        intelligenceApi.adminListQualityFlags(),
        intelligenceApi.adminListIssueReports(),
      ]);
      setOverview(ov);
      setFlags(fl.items || []);
      setIssueReports(ir.items || []);
    } catch (err) {
      setError(err?.message || tr("Failed to load content quality console.", "تعذر تحميل وحدة جودة المحتوى."));
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreateFlag(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminCreateQualityFlag({
        target_type: targetType,
        target_id: targetId.trim(),
        reason_code: reasonCode,
        severity,
        notes: notes.trim(),
      });
      setTargetId("");
      setNotes("");
      setNotice(tr("Content quality flag opened.", "تم فتح بلاغ جودة محتوى جديد."));
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Could not create quality flag.", "تعذر إنشاء البلاغ."));
    }
  }

  async function handleQuarantine(flagId) {
    setError("");
    setNotice("");
    try {
      const res = await intelligenceApi.adminQuarantineFlag(flagId, "Quarantined via Admin 3.0");
      setNotice(
        tr(
          `Item quarantined. Invalidated ${res.invalidated_evidences} evidence rows and recomputed ${res.recomputed_states} learner concept states.`,
          `تم عزل العنصر وإبطال ${res.invalidated_evidences} دليلاً وإعادة حساب ${res.recomputed_states} حالة مفهوم.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Quarantine failed.", "تعذر العزل."));
    }
  }

  async function handleResolve(flagId) {
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminResolveFlag(flagId, { notes: "Resolved via Admin 3.0" });
      setNotice(tr("Quality flag marked as fixed.", "تم تعليم البلاغ كمُصلَح."));
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Resolve failed.", "تعذر الإنهاء."));
    }
  }

  async function handleDismiss(flagId) {
    setError("");
    setNotice("");
    try {
      const res = await intelligenceApi.adminDismissFlag(flagId, "Dismissed false positive");
      setNotice(
        tr(
          `Flag dismissed. Restored ${res.restored_evidences} evidence rows.`,
          `تم رفض البلاغ واستعادة ${res.restored_evidences} دليلاً.`
        )
      );
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Dismiss failed.", "تعذر الرفض."));
    }
  }

  async function handleRetryOutbox(outboxId) {
    setError("");
    setNotice("");
    try {
      await intelligenceApi.adminRetryOutbox(outboxId);
      setNotice(tr("Dead-letter outbox event requeued.", "تمت إعادة جدولة الحدث المتعثر."));
      await loadAll();
    } catch (err) {
      setError(err?.message || tr("Outbox retry failed.", "تعذرت إعادة المحاولة."));
    }
  }

  if (loading && !overview) return <LoadingPanel variant="admin-list" />;

  return (
    <div className="a3-stack" data-testid="admin-content-quality">
      {error && <ErrorPanel message={error} onRetry={loadAll} />}
      {notice && (
        <div className="a3-card" role="status" data-testid="cq-status-msg">
          <strong>{notice}</strong>
        </div>
      )}

      {overview && (
        <div className="a3-grid-2">
          <div className="a3-card">
            <h3>{tr("P1 Intelligence Feature Flags (Fail-Closed)", "مفاتيح تشغيل المرحلة الأولى")}</h3>
            <ul>
              {Object.entries(overview.flags || {}).map(([k, meta]) => {
                const enabled = typeof meta === "boolean" ? meta : Boolean(meta?.effective);
                const blocked = Array.isArray(meta?.blocked_by) && meta.blocked_by.length > 0;
                return (
                  <li key={k}>
                    <code>{k}</code>:{" "}
                    <strong>{enabled ? tr("ENABLED", "مُفعّل") : tr("OFF (default)", "مُعطّل")}</strong>
                    {blocked && <small> ({tr("blocked by", "متوقف بسبب")}: {meta.blocked_by.join(", ")})</small>}
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="a3-card" data-testid="cq-outbox-health">
            <h3>{tr("Fast Outbox Lane Health", "صحة طابور الأحداث السريع")}</h3>
            <p style={{ margin: "0.25rem 0" }}>
              Pending: <strong>{overview.outbox?.pending ?? 0}</strong> · Processing:{" "}
              <strong>{overview.outbox?.processing ?? 0}</strong> · Done:{" "}
              <strong>{overview.outbox?.done ?? 0}</strong> · Dead Letter:{" "}
              <strong>{overview.outbox?.dead_letter ?? 0}</strong>
            </p>
            <small>
              {tr("Oldest pending lag (s):", "أقدم حدث معلّق (ثانية):")}{" "}
              {overview.outbox?.oldest_pending_age_seconds ?? 0}s
            </small>
          </div>
        </div>
      )}

      {canManage && (
        <form className="a3-card" onSubmit={handleCreateFlag} data-testid="cq-create-flag-form">
          <h3>{tr("Open Content Quality Flag", "فتح بلاغ جودة محتوى")}</h3>
          <div className="a3-form-grid">
            <label>
              <span>{tr("Target Type", "نوع العنصر")}</span>
              <select value={targetType} onChange={(e) => setTargetType(e.target.value)}>
                <option value="question_version">question_version</option>
                <option value="active_study_question">active_study_question</option>
                <option value="written_question">written_question</option>
                <option value="content_anchor">content_anchor</option>
              </select>
            </label>
            <label>
              <span>{tr("Target ID", "معرّف العنصر")}</span>
              <input
                required
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                placeholder="UUID or question UID"
                data-testid="cq-input-target-id"
              />
            </label>
            <label>
              <span>{tr("Reason", "السبب")}</span>
              <select value={reasonCode} onChange={(e) => setReasonCode(e.target.value)}>
                <option value="faulty_answer_key">faulty_answer_key</option>
                <option value="ambiguous_wording">ambiguous_wording</option>
                <option value="outdated_science">outdated_science</option>
                <option value="wrong_explanation">wrong_explanation</option>
                <option value="broken_anchor">broken_anchor</option>
              </select>
            </label>
            <label>
              <span>{tr("Severity", "الخطورة")}</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value)}>
                <option value="critical">critical</option>
                <option value="high">high</option>
                <option value="medium">medium</option>
                <option value="low">low</option>
              </select>
            </label>
            <label>
              <span>{tr("Notes", "ملاحظات")}</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
          </div>
          <button type="submit" className="btn btn-primary" data-testid="cq-create-submit">
            {tr("Create Quality Flag", "إنشاء بلاغ")}
          </button>
        </form>
      )}

      <div className="a3-card">
        <h3>{tr("Content Quality Flags & Quarantine", "بلاغات الجودة والعزل")}</h3>
        <div style={{ overflowX: "auto", maxWidth: "100%" }}>
        <table className="a3-table" data-testid="cq-flags-table">
          <thead>
            <tr>
              <th>{tr("Target", "العنصر")}</th>
              <th>{tr("Reason / Severity", "السبب / الخطورة")}</th>
              <th>{tr("Status", "الحالة")}</th>
              <th>{tr("Quarantined", "معزول")}</th>
              <th>{tr("Actions", "الإجراءات")}</th>
            </tr>
          </thead>
          <tbody>
            {flags.map((f) => (
              <tr key={f.id} data-testid={`cq-flag-${f.target_id}`}>
                <td>
                  <code>{f.target_type}</code>
                  <br />
                  <small>{f.target_id}</small>
                </td>
                <td>
                  {f.reason_code} ({f.severity})
                </td>
                <td>{f.status}</td>
                <td>{f.quarantined_from_personalization ? tr("YES", "نعم") : tr("No", "لا")}</td>
                <td style={{ display: "flex", gap: "0.4rem", flexWrap: "wrap" }}>
                  {canManage && f.status !== "quarantined" && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => handleQuarantine(f.id)}
                      data-testid={`cq-quarantine-${f.target_id}`}
                    >
                      {tr("Quarantine & Invalidate", "عزل وإبطال الأدلة")}
                    </button>
                  )}
                  {canManage && f.status !== "fixed" && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleResolve(f.id)}
                    >
                      {tr("Mark Fixed", "تم الإصلاح")}
                    </button>
                  )}
                  {canManage && f.status !== "dismissed" && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => handleDismiss(f.id)}
                    >
                      {tr("Dismiss", "رفض")}
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {flags.length === 0 && (
              <tr>
                <td colSpan={5}>{tr("No content quality flags.", "لا توجد بلاغات جودة حالياً.")}</td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      {overview?.dead_letters?.length > 0 && (
        <div className="a3-card" data-testid="cq-dead-letters">
          <h3>{tr("Outbox Dead-Letter Queue", "أحداث الطابور المتعثرة")}</h3>
          <table className="a3-table">
            <thead>
              <tr>
                <th>{tr("Event", "الحدث")}</th>
                <th>{tr("Source", "المصدر")}</th>
                <th>{tr("Attempts", "المحاولات")}</th>
                <th>{tr("Last Error", "آخر خطأ")}</th>
                <th>{tr("Action", "إجراء")}</th>
              </tr>
            </thead>
            <tbody>
              {overview.dead_letters.map((dl) => (
                <tr key={dl.id}>
                  <td><code>{dl.event_type}</code></td>
                  <td>{dl.source_system}:{dl.source_record_id}</td>
                  <td>{dl.attempts}/{dl.max_attempts}</td>
                  <td><small>{dl.last_error}</small></td>
                  <td>
                    {canManage && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => handleRetryOutbox(dl.id)}
                      >
                        {tr("Retry", "إعادة المحاولة")}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {issueReports.length > 0 && (
        <div className="a3-card">
          <h3>{tr("Recent Student Question Issue Reports", "بلاغات الطلبة حول الأسئلة")}</h3>
          <table className="a3-table">
            <thead>
              <tr>
                <th>{tr("Category", "التصنيف")}</th>
                <th>{tr("Prompt Excerpt", "مقتطف السؤال")}</th>
                <th>{tr("Linked Flags", "البلاغات المرتبطة")}</th>
              </tr>
            </thead>
            <tbody>
              {issueReports.slice(0, 20).map((rep) => (
                <tr key={rep.id}>
                  <td>{rep.category}</td>
                  <td>{rep.prompt_excerpt || rep.details}</td>
                  <td>{rep.linked_flags?.length ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
