import { useCallback, useEffect, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";

export default function FreeAccessManagement({ canManage = false, canViewAnalytics = false }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const [tab, setTab] = useState("subjects");
  const [query, setQuery] = useState("");
  const [program, setProgram] = useState("");
  const [cohort, setCohort] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [subjectsData, setSubjectsData] = useState({ feature_enabled: false, results: [], filters: { programs: [], cohorts: [] } });
  const [selectedSubjectIds, setSelectedSubjectIds] = useState([]);
  const [config, setConfig] = useState(null);
  const [analytics, setAnalytics] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [editing, setEditing] = useState(null);
  const [confirmWarning, setConfirmWarning] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const loadSubjects = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await adminControlApi.freeAccessSubjects({ q: query, program, cohort, status: statusFilter });
      setSubjectsData(data);
    } catch (err) {
      setError(err?.message || "Failed to load Free Access subjects.");
    } finally {
      setLoading(false);
    }
  }, [cohort, program, query, statusFilter]);

  const loadExtras = useCallback(async () => {
    try {
      const [cfg, logs] = await Promise.all([
        adminControlApi.freeAccessConfig(),
        adminControlApi.freeAccessAudit()
      ]);
      setConfig(cfg);
      setAuditLogs(logs.results || []);
      if (canViewAnalytics) {
        const stats = await adminControlApi.freeAccessAnalytics(30);
        setAnalytics(stats);
      }
    } catch (err) {
      setError(err?.message || "Failed to load Free Access telemetry.");
    }
  }, [canViewAnalytics]);

  useEffect(() => { void loadSubjects(); }, [loadSubjects]);
  useEffect(() => { void loadExtras(); }, [loadExtras]);

  function openEditor(subject) {
    setEditing({
      subject,
      mode: subject.policy.mode || "automatic",
      enabled: subject.policy.enabled !== false,
      past_years_enabled: subject.policy.past_years_enabled !== false,
      starts_at: subject.policy.starts_at ? subject.policy.starts_at.slice(0, 16) : "",
      ends_at: subject.policy.ends_at ? subject.policy.ends_at.slice(0, 16) : "",
      sheet_ids: subject.policy.sheet_ids || [],
      reason: ""
    });
    setConfirmWarning(null);
    setNotice("");
  }

  async function saveSubjectPolicy(confirm = false) {
    if (!editing || busy) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        mode: editing.mode,
        enabled: editing.enabled,
        past_years_enabled: editing.past_years_enabled,
        starts_at: editing.starts_at ? new Date(editing.starts_at).toISOString() : null,
        ends_at: editing.ends_at ? new Date(editing.ends_at).toISOString() : null,
        sheet_ids: editing.sheet_ids,
        reason: editing.reason || "Updated from Admin 3.0",
        confirm
      };
      const result = await adminControlApi.updateFreeAccessSubject(editing.subject.subject_id, payload);
      if (result.requires_confirmation) {
        setConfirmWarning(result);
        return;
      }
      setEditing(null);
      setConfirmWarning(null);
      setNotice(isAr ? "تم حفظ سياسة الوصول المجاني وتحديث السجل." : "Free Access policy saved and audited.");
      await Promise.all([loadSubjects(), loadExtras()]);
    } catch (err) {
      setError(err?.message || "Failed to update policy.");
    } finally {
      setBusy(false);
    }
  }

  async function runBulk(action, confirm = false) {
    if (!selectedSubjectIds.length || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await adminControlApi.bulkFreeAccess({
        action,
        subject_ids: selectedSubjectIds,
        reason: `Bulk ${action} from Admin 3.0`,
        confirm
      });
      if (result.requires_confirmation) {
        if (window.confirm(result.warning)) {
          await adminControlApi.bulkFreeAccess({
            action,
            subject_ids: selectedSubjectIds,
            reason: `Bulk ${action} confirmed`,
            confirm: true
          });
        } else {
          return;
        }
      }
      setSelectedSubjectIds([]);
      setNotice(isAr ? "تم تنفيذ العملية الجماعية بنجاح." : "Bulk action completed.");
      await Promise.all([loadSubjects(), loadExtras()]);
    } catch (err) {
      setError(err?.message || "Bulk update failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveConfig(event) {
    event.preventDefault();
    if (!config || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await adminControlApi.updateFreeAccessConfig({
        written_ai_enabled: config.written_ai_enabled,
        written_ai_per_user_daily_limit: Number(config.written_ai_per_user_daily_limit),
        written_ai_global_daily_limit: Number(config.written_ai_global_daily_limit),
        written_ai_cost_millicents_per_call: Number(config.written_ai_cost_millicents_per_call),
        reason: "Updated written AI limits from Admin 3.0"
      });
      setConfig(updated);
      setNotice(isAr ? "تم حفظ حدود التصحيح بالذكاء الاصطناعي." : "Written AI limits saved.");
      await loadExtras();
    } catch (err) {
      setError(err?.message || "Failed to save config.");
    } finally {
      setBusy(false);
    }
  }

  function toggleSheetSelection(sheetId) {
    if (!editing) return;
    if (editing.mode === "manual") {
      setEditing({ ...editing, sheet_ids: [sheetId] });
      return;
    }
    const exists = editing.sheet_ids.includes(sheetId);
    setEditing({
      ...editing,
      sheet_ids: exists
        ? editing.sheet_ids.filter((id) => id !== sheetId)
        : [...editing.sheet_ids, sheetId]
    });
  }

  function toggleSubjectCheckbox(subjectId) {
    setSelectedSubjectIds((current) =>
      current.includes(subjectId)
        ? current.filter((id) => id !== subjectId)
        : [...current, subjectId]
    );
  }

  return (
    <section className="admin-panel" aria-labelledby="free-access-admin-heading">
      <header className="admin-panel-head" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <div>
          <h2 id="free-access-admin-heading" style={{ margin: 0 }}>
            {isAr ? "إدارة الوصول المجاني — Free Access 1.0" : "Free Access Management — Lock-in 1.0"}
          </h2>
          <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: "var(--text-sm)" }}>
            {subjectsData.feature_enabled
              ? (isAr ? "النظام مفعّل (FREE_ACCESS_V1_ENABLED = True)" : "Feature flag active (FREE_ACCESS_V1_ENABLED = True)")
              : (isAr ? "النظام غير مفعّل في هذه البيئة (FREE_ACCESS_V1_ENABLED = False)" : "Feature flag disabled in this environment")}
          </p>
        </div>
        <div className="admin-tab-strip" role="tablist" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {[
            ["subjects", isAr ? "المواد والشيتات" : "Subjects & Sheets"],
            ["analytics", isAr ? "الإحصائيات" : "Analytics"],
            ["config", isAr ? "حدود الذكاء الكتابي" : "Written AI Limits"],
            ["audit", isAr ? "سجل التدقيق" : "Audit Log"]
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`btn compact ${tab === key ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {error && <ErrorPanel message={error} onRetry={loadSubjects} />}
      {notice && <p className="form-alert success" role="status">{notice}</p>}

      {tab === "subjects" && (
        <div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isAr ? "بحث بالمادة أو الشيت أو الجامعة..." : "Search subject, sheet, program..."}
              style={{ minWidth: 220, flex: "1 1 220px" }}
            />
            <select value={program} onChange={(e) => setProgram(e.target.value)}>
              <option value="">{isAr ? "كل الجامعات/الكليات" : "All programs"}</option>
              {(subjectsData.filters?.programs || []).map((p) => (
                <option key={p.code} value={p.code}>{p.name}</option>
              ))}
            </select>
            <select value={cohort} onChange={(e) => setCohort(e.target.value)}>
              <option value="">{isAr ? "كل السنوات/الدفعات" : "All cohorts"}</option>
              {(subjectsData.filters?.cohorts || []).map((c) => (
                <option key={c.code} value={c.code}>{c.name}</option>
              ))}
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{isAr ? "كل الحالات" : "All statuses"}</option>
              <option value="enabled">{isAr ? "مفعّل" : "Enabled"}</option>
              <option value="disabled">{isAr ? "معطّل" : "Disabled"}</option>
              <option value="automatic">Automatic</option>
              <option value="manual">Manual</option>
              <option value="multiple">Multiple</option>
            </select>
          </div>

          {canManage && selectedSubjectIds.length > 0 && (
            <div className="admin-bulk-bar" style={{ marginBottom: 14 }}>
              <strong>{isAr ? `محدد: ${selectedSubjectIds.length}` : `Selected: ${selectedSubjectIds.length}`}</strong>
              <button type="button" className="btn compact btn-secondary" disabled={busy} onClick={() => void runBulk("enable")}>{isAr ? "تفعيل" : "Enable"}</button>
              <button type="button" className="btn compact btn-secondary" disabled={busy} onClick={() => void runBulk("disable")}>{isAr ? "تعطيل" : "Disable"}</button>
              <button type="button" className="btn compact btn-secondary" disabled={busy} onClick={() => void runBulk("set_automatic")}>{isAr ? "تلقائي" : "Set Automatic"}</button>
              <button type="button" className="btn compact btn-secondary" disabled={busy} onClick={() => void runBulk("disable_past_years")}>{isAr ? "تعطيل السنوات" : "Disable Past Years"}</button>
            </div>
          )}

          {loading ? <LoadingPanel /> : !subjectsData.results?.length ? (
            <EmptyState icon="layers" title={isAr ? "لا توجد مواد مطابقة" : "No matching subjects"} text={isAr ? "جرّب تغيير الفلاتر." : "Try adjusting filters."} />
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {subjectsData.results.map((item) => (
                <article key={item.subject_id} className="panel" style={{ padding: 14, display: "grid", gap: 8 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      {canManage && (
                        <input
                          type="checkbox"
                          checked={selectedSubjectIds.includes(item.subject_id)}
                          onChange={() => toggleSubjectCheckbox(item.subject_id)}
                        />
                      )}
                      <strong>{item.subject_title}</strong>
                      <small style={{ color: "var(--muted)" }}>{item.program_name} · {item.cohort_name}</small>
                    </label>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className={item.policy.enabled ? "free-badge-pill" : "locked-badge-pill"}>
                        {item.policy.enabled ? `${item.policy.mode}` : (isAr ? "معطّل" : "Disabled")}
                      </span>
                      {canManage && (
                        <button type="button" className="btn compact btn-secondary" onClick={() => openEditor(item)}>
                          {isAr ? "تعديل" : "Configure"}
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontSize: "var(--text-xs)", color: "var(--muted)" }}>
                    {isAr ? "معاينة الطالب: " : "Student preview: "}
                    {item.preview.free_sheet_titles.length
                      ? item.preview.free_sheet_titles.join("، ")
                      : (isAr ? "لا توجد شيتات مجانية حالياً" : "No free sheets currently")}
                    {" · "}
                    {isAr
                      ? `${item.preview.free_sheet_count} مجاني / ${item.preview.locked_sheet_count} مقفل`
                      : `${item.preview.free_sheet_count} free / ${item.preview.locked_sheet_count} locked`}
                  </div>
                </article>
              ))}
            </div>
          )}

          {editing && (
            <div className="panel" style={{ marginTop: 18, padding: 18, border: "1px solid var(--accent-border)" }}>
              <h3 style={{ marginTop: 0 }}>{isAr ? `إعدادات: ${editing.subject.subject_title}` : `Configure: ${editing.subject.subject_title}`}</h3>
              <div style={{ display: "grid", gap: 12 }}>
                <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} />
                  <span>{isAr ? "تفعيل الوصول المجاني لهذه المادة" : "Enable Free Access for this subject"}</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="checkbox" checked={editing.past_years_enabled} onChange={(e) => setEditing({ ...editing, past_years_enabled: e.target.checked })} />
                  <span>{isAr ? "تفعيل أسئلة السنوات للشيت المجاني" : "Enable past-years questions for free sheets"}</span>
                </label>
                <label>
                  <span>{isAr ? "وضع الاختيار" : "Selection Mode"}</span>
                  <select value={editing.mode} onChange={(e) => setEditing({ ...editing, mode: e.target.value })} style={{ display: "block", marginTop: 4 }}>
                    <option value="automatic">{isAr ? "تلقائي (أول شيت منشور)" : "Automatic (first published sheet)"}</option>
                    <option value="manual">{isAr ? "يدوي (شيت واحد محدد)" : "Manual (single selected sheet)"}</option>
                    <option value="multiple">{isAr ? "متعدد (عدة شيتات مجانية)" : "Multiple free sheets"}</option>
                  </select>
                </label>
                {editing.mode !== "automatic" && (
                  <div style={{ display: "grid", gap: 6 }}>
                    <strong>{isAr ? "اختر الشيتات المجانية:" : "Select free sheet(s):"}</strong>
                    {editing.subject.sheets.map((sheet) => (
                      <label key={sheet.id} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <input
                          type={editing.mode === "manual" ? "radio" : "checkbox"}
                          name="free-sheet-choice"
                          checked={editing.sheet_ids.includes(sheet.id)}
                          onChange={() => toggleSheetSelection(sheet.id)}
                        />
                        <span>#{sheet.number} — {sheet.title}</span>
                      </label>
                    ))}
                  </div>
                )}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                  <label>
                    <span>{isAr ? "بداية الجدولة (اختياري)" : "Schedule start (optional)"}</span>
                    <input type="datetime-local" value={editing.starts_at} onChange={(e) => setEditing({ ...editing, starts_at: e.target.value })} style={{ display: "block", marginTop: 4 }} />
                  </label>
                  <label>
                    <span>{isAr ? "نهاية الجدولة (اختياري)" : "Schedule end (optional)"}</span>
                    <input type="datetime-local" value={editing.ends_at} onChange={(e) => setEditing({ ...editing, ends_at: e.target.value })} style={{ display: "block", marginTop: 4 }} />
                  </label>
                </div>
                <label>
                  <span>{isAr ? "سبب التغيير (لسجل التدقيق)" : "Change reason (for Audit Log)"}</span>
                  <input type="text" value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} placeholder={isAr ? "مثال: حملة بداية الفصل" : "e.g. Semester launch campaign"} style={{ display: "block", width: "100%", marginTop: 4 }} />
                </label>
                {confirmWarning && (
                  <div className="form-alert error" role="alert">
                    <p style={{ margin: "0 0 8px" }}>{confirmWarning.warning}</p>
                    <button type="button" className="btn btn-primary compact" disabled={busy} onClick={() => void saveSubjectPolicy(true)}>
                      {isAr ? "تأكيد الحفظ رغم إزالة الوصول السابق" : "Confirm and save"}
                    </button>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void saveSubjectPolicy(false)}>
                    {isAr ? "حفظ" : "Save"}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => { setEditing(null); setConfirmWarning(null); }}>
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "analytics" && (
        analytics ? (
          <div style={{ display: "grid", gap: 16 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
              {[
                [isAr ? "المستخدمون المجانيون" : "Free users", analytics.free_users_count],
                [isAr ? "النشطون المجانيون (30 يوم)" : "Active free users", analytics.active_free_users_count],
                [isAr ? "الشيتات المجانية" : "Free sheets", analytics.free_sheets_count],
                [isAr ? "جلسات الدراسة المجانية" : "Free study sessions", analytics.free_study_sessions_count],
                [isAr ? "الأسئلة المجاب عنها" : "Questions answered", analytics.free_questions_answered_count],
                [isAr ? "محاولات فتح المحتوى المقفل" : "Locked attempts", analytics.locked_attempts_count],
                [isAr ? "مرات فتح نافذة الاشتراك" : "Paywall opens", analytics.paywall_opens_count],
                [isAr ? "المتحولون لاشتراك مدفوع" : "Converted to paid", analytics.converted_users_count],
                [isAr ? "معدل التحويل %" : "Conversion rate", `${analytics.conversion_rate_percent}%`],
                [isAr ? "متوسط الساعات للتحويل" : "Avg hours to convert", analytics.avg_hours_to_conversion ?? "—"],
                [isAr ? "تصحيح كتابي بالذكاء" : "Written AI calls", analytics.written_ai_graded_count],
                [isAr ? "تكلفة الذكاء الكتابي ($)" : "Written AI cost ($)", `$${analytics.written_ai_cost_usd}`]
              ].map(([label, value]) => (
                <div key={label} className="panel" style={{ padding: 14 }}>
                  <small style={{ color: "var(--muted)", display: "block" }}>{label}</small>
                  <strong style={{ fontSize: "1.35rem" }}>{value}</strong>
                </div>
              ))}
            </div>
            <div className="panel" style={{ padding: 14 }}>
              <h3 style={{ marginTop: 0 }}>{isAr ? "أكثر المواد المجانية استخداماً" : "Top Free Subjects"}</h3>
              {!analytics.top_free_subjects?.length ? (
                <p style={{ color: "var(--muted)", margin: 0 }}>{isAr ? "لا توجد بيانات نشاط بعد." : "No activity recorded yet."}</p>
              ) : (
                <ul style={{ margin: 0, paddingInlineStart: 18 }}>
                  {analytics.top_free_subjects.map((row) => (
                    <li key={row.subject_id}>
                      <strong>{row.subject_title}</strong> — {row.events} {isAr ? "نشاط" : "events"} ({row.unique_users} {isAr ? "طالب" : "students"})
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        ) : <LoadingPanel />
      )}

      {tab === "config" && config && (
        <form className="panel" style={{ padding: 16, display: "grid", gap: 12, maxWidth: 520 }} onSubmit={(e) => { void saveConfig(e); }}>
          <h3 style={{ margin: 0 }}>{isAr ? "ميزانية وحدود تصحيح الأسئلة الكتابية للمستخدمين المجانيين" : "Free User Written AI Grading Budget & Limits"}</h3>
          <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input type="checkbox" checked={config.written_ai_enabled} disabled={!canManage} onChange={(e) => setConfig({ ...config, written_ai_enabled: e.target.checked })} />
            <span>{isAr ? "تفعيل التصحيح بالذكاء الاصطناعي لأسئلة الشيت المجاني" : "Enable AI grading for free-sheet written questions"}</span>
          </label>
          <label>
            <span>{isAr ? "الحد اليومي لكل طالب مجاني" : "Per-user daily AI limit"}</span>
            <input type="number" min={0} disabled={!canManage} value={config.written_ai_per_user_daily_limit} onChange={(e) => setConfig({ ...config, written_ai_per_user_daily_limit: e.target.value })} style={{ display: "block", marginTop: 4 }} />
          </label>
          <label>
            <span>{isAr ? "الميزانية اليومية الإجمالية للمستخدمين المجانيين" : "Global daily AI call budget"}</span>
            <input type="number" min={0} disabled={!canManage} value={config.written_ai_global_daily_limit} onChange={(e) => setConfig({ ...config, written_ai_global_daily_limit: e.target.value })} style={{ display: "block", marginTop: 4 }} />
          </label>
          <label>
            <span>{isAr ? "التكلفة التقديرية لكل استدعاء (millicents)" : "Estimated cost per call (millicents)"}</span>
            <input type="number" min={0} disabled={!canManage} value={config.written_ai_cost_millicents_per_call} onChange={(e) => setConfig({ ...config, written_ai_cost_millicents_per_call: e.target.value })} style={{ display: "block", marginTop: 4 }} />
          </label>
          {canManage && <button type="submit" className="btn btn-primary" disabled={busy}>{isAr ? "حفظ الإعدادات" : "Save limits"}</button>}
        </form>
      )}

      {tab === "audit" && (
        <div className="panel" style={{ padding: 14 }}>
          <h3 style={{ marginTop: 0 }}>{isAr ? "سجل تدقيق الوصول المجاني" : "Free Access Audit Log"}</h3>
          {!auditLogs.length ? (
            <p style={{ color: "var(--muted)", margin: 0 }}>{isAr ? "لا توجد تعديلات مسجلة بعد." : "No audit entries yet."}</p>
          ) : (
            <div style={{ display: "grid", gap: 8 }}>
              {auditLogs.map((log) => (
                <div key={log.id} style={{ padding: 10, borderRadius: 10, background: "var(--surface-2)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <strong>{log.action}</strong>
                    <small style={{ color: "var(--muted)" }}>{log.created_at}</small>
                  </div>
                  <small style={{ color: "var(--muted)", display: "block" }}>
                    {log.actor_email || "system"} · {log.reason}
                  </small>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
