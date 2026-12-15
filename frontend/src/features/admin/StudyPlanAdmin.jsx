import { useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { useI18n } from "../../components/I18nProvider.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { formatNumber } from "../../lib/i18n.js";
import { FormButton, humanize, MetricCard, Notice, shortDate } from "./shared.jsx";
import ExamScheduleAdmin from "./ExamScheduleAdmin.jsx";

const SECTIONS = [
  ["overview", "Overview", "نظرة عامة"],
  ["exams", "Exam Schedule", "جدول الامتحانات"],
  ["rollout", "Cohort Rollout", "التفعيل بالدفعات"],
  ["configs", "Planner Configs", "إعدادات الخوارزمية"],
  ["difficulty", "Sheet Difficulty", "صعوبة الشيتات"],
  ["ai-ops", "AI, Cost & Ops", "الـAI والتكلفة والعمليات"]
];

const DIFFICULTY_LEVELS = ["easy", "medium", "advanced", "hard"];

/**
 * Admin 3.0 Study Plan Control Center.
 * Capabilities:
 * - `study_plan.view`: read-only overview, difficulties, configs, rollouts, telemetry, operations.
 * - `study_plan.manage`: difficulty overrides and Draft/Publish/Rollback planner config versions.
 * - `study_plan.rollout`: cohort rollout/shadow toggles and independent global AI kill switch.
 * Every write requires a documented audit reason and writes an immutable AuditRecord on the server.
 */
export default function StudyPlanAdmin({ operationsSession }) {
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = (en, ar) => (isAr ? ar : en);

  const canManage = hasOperationalCapability(operationsSession, "study_plan.manage");
  const canRollout = hasOperationalCapability(operationsSession, "study_plan.rollout");

  const [section, setSection] = useState("overview");
  const [notice, setNotice] = useState({ error: null, message: "" });
  const [pending, setPending] = useState("");

  const overview = useAsyncData(() => adminControlApi.studyPlanOverview(), []);
  const rollouts = useAsyncData(() => adminControlApi.studyPlanRollouts(), []);
  const configs = useAsyncData(() => adminControlApi.studyPlanConfigs(), []);
  const difficulties = useAsyncData(() => adminControlApi.studyPlanDifficulties(), []);
  const aiTelemetry = useAsyncData(() => adminControlApi.studyPlanAiTelemetry(), []);
  const operations = useAsyncData(() => adminControlApi.studyPlanOperations(), []);

  // Rollout editor state
  const [rolloutReason, setRolloutReason] = useState("");
  const [rolloutEdits, setRolloutEdits] = useState({});

  // Config draft state
  const [draftQuota, setDraftQuota] = useState("5");
  const [draftRescueEnter, setDraftRescueEnter] = useState("0.90");
  const [draftRescueExit, setDraftRescueExit] = useState("1.00");
  const [draftReviewShare, setDraftReviewShare] = useState("20");
  const [draftPostExamPct, setDraftPostExamPct] = useState("40");
  const [draftNotes, setDraftNotes] = useState("");
  const [configActionReason, setConfigActionReason] = useState("");

  // Difficulty override form state
  const [diffSheetId, setDiffSheetId] = useState("");
  const [diffLevel, setDiffLevel] = useState("medium");
  const [diffRationale, setDiffRationale] = useState("");
  const [diffReason, setDiffReason] = useState("");

  // AI Kill switch & quota form state
  const [aiQuotaInput, setAiQuotaInput] = useState("");
  const [aiReason, setAiReason] = useState("");

  async function runMutation(key, work, successMsg, reloads = []) {
    setPending(key);
    setNotice({ error: null, message: "" });
    try {
      await work();
      setNotice({ error: null, message: successMsg });
      for (const reload of reloads) reload();
    } catch (err) {
      setNotice({ error: err, message: "" });
    } finally {
      setPending("");
    }
  }

  function currentRolloutDraft(row) {
    return rolloutEdits[row.cohort_id] || {
      enabled: row.enabled,
      shadow_mode: row.shadow_mode,
      ai_enabled: row.ai_enabled,
      assistant_enabled: row.assistant_enabled
    };
  }

  function patchRolloutDraft(row, field, value) {
    setRolloutEdits((prev) => ({
      ...prev,
      [row.cohort_id]: { ...currentRolloutDraft(row), [field]: value }
    }));
  }

  return (
    <section className="operations-workspace">
      <div className="creator-page-tools">
        <div>
          <p>{tr("Adaptive Planner Control Center", "مركز التحكم بخطة الدراسة 3.0")}</p>
          <h2>{tr("Study Plan 3.0 Governance", "حوكمة وتشغيل Study Plan 3.0")}</h2>
          <span>
            {tr(
              "Zero-PII cohort telemetry (k-anonymity N≥20), versioned config rollout, and audited kill switches.",
              "مؤشرات مجمعة بلا PII (عتبة الخصوصية N≥20)، إصدارات إعدادات، ومفاتيح إيقاف مدققة."
            )}
          </span>
        </div>
        <div role="tablist" aria-label={tr("Study Plan Admin sections", "أقسام إدارة خطة الدراسة")} style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {SECTIONS.map(([key, en, ar]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={section === key}
              className={`btn compact ${section === key ? "btn-primary" : "btn-soft"}`}
              onClick={() => {
                setSection(key);
                setNotice({ error: null, message: "" });
              }}
            >
              {tr(en, ar)}
            </button>
          ))}
        </div>
      </div>

      <Notice error={notice.error} message={notice.message} />

      {section === "exams" && <ExamScheduleAdmin canManage={canManage} isAr={isAr} />}

      {/* 1. OVERVIEW */}
      {section === "overview" && (
        overview.loading ? <LoadingPanel variant="admin-list" /> :
          overview.error ? <ErrorPanel message={overview.errorDetails || overview.error} onRetry={overview.reload} /> : (
            <>
              <div className="creator-metrics">
                <MetricCard label={tr("Active students", "الطلبة النشطون")} value={formatNumber(overview.data.active_students)} hint={tr("With active v3 plans", "لديهم خطط v3 نشطة")} icon="user" />
                <MetricCard label={tr("Active plans", "الخطط النشطة")} value={formatNumber(overview.data.active_plans)} hint={tr("Across enabled cohorts", "عبر الدفعات المفعّلة")} icon="calendar" />
                <MetricCard label={tr("Rescue plans", "خطط الإنقاذ")} value={formatNumber(overview.data.rescue_plans)} hint={tr("Feasibility below 90%", "الجدوى أقل من 90%")} icon="activity" tone="amber" />
                <MetricCard label={tr("Enabled cohorts", "الدفعات المفعّلة")} value={formatNumber(overview.data.enabled_cohorts)} hint={`Config v${overview.data.active_config_version}`} icon="layers" />
                <MetricCard
                  label={tr("AI budget status", "حالة ميزانية الـAI")}
                  value={overview.data.ai_budget_approved ? tr("Approved", "معتمدة") : tr("Paused (Deterministic)", "متوقفة (حتمي)")}
                  hint={`${formatNumber(overview.data.ai_today?.total_tokens || 0)} tokens today`}
                  icon="sparkles"
                />
              </div>

              <section className="creator-panel list-panel">
                <div className="creator-panel-heading">
                  <div>
                    <p>{tr("Privacy-preserving aggregates", "تجميعات تحفظ الخصوصية")}</p>
                    <h2>{tr("Cohort Health (k-anonymity N ≥ 20)", "صحة الدفعات (عتبة N ≥ 20)")}</h2>
                  </div>
                </div>
                {overview.data.cohorts?.length ? overview.data.cohorts.map((cohort) => (
                  <article className="list-row" key={cohort.cohort_id || cohort.cohort_code || "none"}>
                    <div>
                      <h2>{cohort.cohort_name || cohort.cohort_code || "Unassigned"}</h2>
                      <p>
                        {cohort.program_code || "—"} · {formatNumber(cohort.students)} {tr("students", "طالب")}
                        {" · "}
                        {cohort.k_anonymity_met
                          ? `${tr("Rescue rate", "نسبة الإنقاذ")}: ${cohort.rescue_rate_pct}%`
                          : tr("Suppressed (N < 20)", "مخفي للخصوصية (N < 20)")}
                      </p>
                    </div>
                    <span className="pill">{cohort.k_anonymity_met ? "N ≥ 20" : "Protected"}</span>
                  </article>
                )) : (
                  <EmptyState title={tr("No active v3 cohorts yet", "لا توجد دفعات v3 نشطة بعد")} text={tr("Enable a cohort in Rollout to start shadow or pilot operation.", "فعّل دفعة من تبويب التفعيل للبدء بوضع Shadow أو Pilot.")} />
                )}
              </section>
            </>
          )
      )}

      {/* 2. COHORT ROLLOUT */}
      {section === "rollout" && (
        rollouts.loading ? <LoadingPanel variant="admin-list" /> :
          rollouts.error ? <ErrorPanel message={rollouts.errorDetails || rollouts.error} onRetry={rollouts.reload} /> : (
            <section className="creator-panel list-panel">
              <div className="creator-panel-heading">
                <div>
                  <p>{tr("Feature Flags & Kill Switches", "أعلام التفعيل ومفاتيح الإيقاف")}</p>
                  <h2>{tr("Per-Cohort Rollout Control", "التحكم بتفعيل الدفعات")}</h2>
                </div>
                {!canRollout && <span className="pill">{tr("Read-only (needs study_plan.rollout)", "قراءة فقط")}</span>}
              </div>

              {canRollout && (
                <label className="field" style={{ maxWidth: 480, marginBottom: 12 }}>
                  <span>{tr("Audit reason (min 8 chars, required for every change)", "سبب التعديل لسجل التدقيق (8 أحرف على الأقل)")}</span>
                  <input
                    type="text"
                    value={rolloutReason}
                    onChange={(e) => setRolloutReason(e.target.value)}
                    placeholder={tr("e.g. Enable Tripoli Dentistry Y2 pilot after QA sign-off", "مثال: تفعيل تجربة طب الأسنان سنة ثانية طرابلس")}
                  />
                </label>
              )}

              {(rollouts.data?.results || []).map((row) => {
                const draft = currentRolloutDraft(row);
                return (
                  <article className="list-row" key={row.cohort_id} style={{ flexWrap: "wrap", gap: 12 }}>
                    <div style={{ flex: "1 1 220px" }}>
                      <h2>{isAr ? (row.cohort_name_ar || row.cohort_name_en) : row.cohort_name_en}</h2>
                      <p>{row.program_code} · {row.cohort_code} {row.reason ? `· ${row.reason}` : ""}</p>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
                      {[
                        ["enabled", tr("Enabled", "مفعّل")],
                        ["shadow_mode", tr("Shadow", "Shadow")],
                        ["ai_enabled", tr("AI 48h", "تحليل AI")],
                        ["assistant_enabled", tr("Assistant", "المساعد")]
                      ].map(([field, label]) => (
                        <label key={field} style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 40 }}>
                          <input
                            type="checkbox"
                            disabled={!canRollout}
                            checked={Boolean(draft[field])}
                            onChange={(e) => patchRolloutDraft(row, field, e.target.checked)}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                      {canRollout && (
                        <button
                          type="button"
                          className="btn btn-primary compact"
                          disabled={pending === `rollout-${row.cohort_id}`}
                          onClick={() => runMutation(
                            `rollout-${row.cohort_id}`,
                            () => adminControlApi.updateStudyPlanRollout({
                              cohortId: row.cohort_id,
                              enabled: draft.enabled,
                              shadowMode: draft.shadow_mode,
                              aiEnabled: draft.ai_enabled,
                              assistantEnabled: draft.assistant_enabled,
                              changeReason: rolloutReason
                            }),
                            tr("Cohort rollout saved and audited.", "تم حفظ وتدقيق إعدادات تفعيل الدفعة."),
                            [rollouts.reload, overview.reload]
                          )}
                        >
                          {pending === `rollout-${row.cohort_id}` ? "…" : tr("Save", "حفظ")}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </section>
          )
      )}

      {/* 3. PLANNER CONFIGS (Draft -> Publish -> Rollback) */}
      {section === "configs" && (
        configs.loading ? <LoadingPanel variant="admin-list" /> :
          configs.error ? <ErrorPanel message={configs.errorDetails || configs.error} onRetry={configs.reload} /> : (
            <div style={{ display: "grid", gap: 16 }}>
              {canManage && (
                <form
                  className="creator-panel"
                  style={{ display: "grid", gap: 12, padding: 16 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runMutation(
                      "create-draft",
                      () => adminControlApi.createStudyPlanConfigDraft({
                        config: {
                          assistant_daily_quota: Number(draftQuota),
                          rescue_enter_feasibility: Number(draftRescueEnter),
                          rescue_exit_feasibility: Number(draftRescueExit),
                          daily_review_share_pct: Number(draftReviewShare),
                          post_exam_capacity_pct: Number(draftPostExamPct)
                        },
                        notes: draftNotes
                      }),
                      tr("Validated config draft created.", "تم إنشاء مسودة إعدادات صالحة."),
                      [configs.reload]
                    );
                  }}
                >
                  <div>
                    <p>{tr("Validated Parameters", "معاملات مُحققة الحدود")}</p>
                    <h2>{tr("Create Draft Config Version", "إنشاء مسودة إصدار إعدادات")}</h2>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 10 }}>
                    <label className="field">
                      <span>{tr("Assistant daily quota (0–50)", "حصة المساعد اليومية")}</span>
                      <input type="number" min={0} max={50} value={draftQuota} onChange={(e) => setDraftQuota(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>{tr("Rescue enter (0.50–1.49)", "دخول الإنقاذ")}</span>
                      <input type="number" step="0.05" min={0.5} max={1.49} value={draftRescueEnter} onChange={(e) => setDraftRescueEnter(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>{tr("Rescue exit (0.51–1.50)", "خروج الإنقاذ")}</span>
                      <input type="number" step="0.05" min={0.51} max={1.5} value={draftRescueExit} onChange={(e) => setDraftRescueExit(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>{tr("Review share % (5–50)", "نسبة المراجعة %")}</span>
                      <input type="number" min={5} max={50} value={draftReviewShare} onChange={(e) => setDraftReviewShare(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>{tr("Post-exam capacity % (0–100)", "سعة بعد الامتحان %")}</span>
                      <input type="number" min={0} max={100} value={draftPostExamPct} onChange={(e) => setDraftPostExamPct(e.target.value)} />
                    </label>
                  </div>
                  <label className="field">
                    <span>{tr("Notes", "ملاحظات الإصدار")}</span>
                    <input type="text" value={draftNotes} onChange={(e) => setDraftNotes(e.target.value)} placeholder={tr("Reason for this parameter set", "سبب هذا التعديل")} />
                  </label>
                  <div>
                    <FormButton pending={pending === "create-draft"}>{tr("Save Validated Draft", "حفظ المسودة")}</FormButton>
                  </div>
                </form>
              )}

              <section className="creator-panel list-panel">
                <div className="creator-panel-heading">
                  <div>
                    <p>{tr("Version History", "سجل الإصدارات")}</p>
                    <h2>{tr("Planner Config Versions", "إصدارات إعدادات الخوارزمية")}</h2>
                  </div>
                </div>
                {canManage && (
                  <label className="field" style={{ maxWidth: 460, marginBottom: 12 }}>
                    <span>{tr("Publish / Rollback audit reason (min 8 chars)", "سبب النشر أو التراجع (8 أحرف على الأقل)")}</span>
                    <input type="text" value={configActionReason} onChange={(e) => setConfigActionReason(e.target.value)} placeholder={tr("Documented operational reason", "سبب تشغيلي موثق")} />
                  </label>
                )}
                {(configs.data?.results || []).length ? configs.data.results.map((ver) => (
                  <article className="list-row" key={ver.id} style={{ flexWrap: "wrap", gap: 10 }}>
                    <div>
                      <h2>v{ver.version_number} · {humanize(ver.status)}</h2>
                      <p>
                        {ver.notes || tr("No notes", "بلا ملاحظات")} · {shortDate(ver.published_at || ver.created_at)}
                        {" · "}Quota: {ver.config?.assistant_daily_quota ?? 5} · Active Study: {ver.config?.active_study_pass_pct ?? 80}%
                      </p>
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      {canManage && ver.status === "draft" && (
                        <button
                          type="button"
                          className="btn btn-primary compact"
                          disabled={pending === `pub-${ver.id}`}
                          onClick={() => runMutation(
                            `pub-${ver.id}`,
                            () => adminControlApi.studyPlanConfigAction(ver.id, "publish", configActionReason),
                            tr("Config version published.", "تم نشر إصدار الإعدادات."),
                            [configs.reload, overview.reload]
                          )}
                        >
                          {tr("Publish", "نشر")}
                        </button>
                      )}
                      {canManage && ver.status === "published" && (
                        <button
                          type="button"
                          className="btn btn-soft compact"
                          disabled={pending === `rb-${ver.id}`}
                          onClick={() => runMutation(
                            `rb-${ver.id}`,
                            () => adminControlApi.studyPlanConfigAction(ver.id, "rollback", configActionReason),
                            tr("Config version rolled back.", "تم التراجع عن إصدار الإعدادات."),
                            [configs.reload, overview.reload]
                          )}
                        >
                          {tr("Rollback", "تراجع")}
                        </button>
                      )}
                    </div>
                  </article>
                )) : (
                  <EmptyState title={tr("Using built-in defaults", "تُستخدم الإعدادات الافتراضية")} text={tr("Active Study 80%, 5 assistant messages/day, 960m cap, 480m warning.", "Active Study 80%، 5 رسائل مساعد/يوم، سقف 960 دقيقة، تحذير فوق 480.")} />
                )}
              </section>
            </div>
          )
      )}

      {/* 4. SHEET DIFFICULTY */}
      {section === "difficulty" && (
        difficulties.loading ? <LoadingPanel variant="admin-list" /> :
          difficulties.error ? <ErrorPanel message={difficulties.errorDetails || difficulties.error} onRetry={difficulties.reload} /> : (
            <div style={{ display: "grid", gap: 16 }}>
              {canManage && (
                <form
                  className="creator-panel"
                  style={{ display: "grid", gap: 12, padding: 16 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void runMutation(
                      "save-diff",
                      () => adminControlApi.updateStudyPlanDifficulties({
                        items: [{ sheet_id: diffSheetId.trim(), level: diffLevel, rationale: diffRationale }],
                        changeReason: diffReason
                      }),
                      tr("Sheet difficulty updated and audited.", "تم تحديث وتدقيق صعوبة الشيت."),
                      [difficulties.reload]
                    );
                  }}
                >
                  <div>
                    <p>{tr("4-Level Scale (Easy / Medium / Advanced / Hard)", "مقياس 4 مستويات (سهل / متوسط / متقدم / صعب)")}</p>
                    <h2>{tr("Override Sheet Difficulty", "تعديل صعوبة شيت")}</h2>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
                    <label className="field">
                      <span>{tr("Sheet UUID", "معرّف الشيت (UUID)")}</span>
                      <input type="text" required value={diffSheetId} onChange={(e) => setDiffSheetId(e.target.value)} placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" />
                    </label>
                    <label className="field">
                      <span>{tr("Difficulty level", "مستوى الصعوبة")}</span>
                      <select value={diffLevel} onChange={(e) => setDiffLevel(e.target.value)}>
                        {DIFFICULTY_LEVELS.map((lvl) => (
                          <option key={lvl} value={lvl}>{humanize(lvl)}</option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span>{tr("Rationale", "التبرير العلمي")}</span>
                      <input type="text" value={diffRationale} onChange={(e) => setDiffRationale(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>{tr("Audit reason (min 8 chars)", "سبب التدقيق (8 أحرف على الأقل)")}</span>
                      <input type="text" required value={diffReason} onChange={(e) => setDiffReason(e.target.value)} />
                    </label>
                  </div>
                  <div>
                    <FormButton pending={pending === "save-diff"}>{tr("Approve Difficulty", "اعتماد الصعوبة")}</FormButton>
                  </div>
                </form>
              )}

              <section className="creator-panel list-panel">
                <div className="creator-panel-heading">
                  <div>
                    <p>{tr("Classified Sheets", "الشيتات المصنفة")}</p>
                    <h2>{tr("Sheet Difficulty Profiles", "ملفات صعوبة الشيتات")}</h2>
                  </div>
                </div>
                {(difficulties.data?.results || []).length ? difficulties.data.results.map((row) => (
                  <article className="list-row" key={row.id}>
                    <div>
                      <h2>{row.sheet_title}</h2>
                      <p>
                        {humanize(row.source)} · {tr("Confidence", "الثقة")}: {Math.round((row.confidence || 0) * 100)}%
                        {row.legacy_level_1_to_5 ? ` · Legacy: ${row.legacy_level_1_to_5}/5` : ""}
                        {row.rationale ? ` · ${row.rationale}` : ""}
                      </p>
                    </div>
                    <span className="pill">{humanize(row.level)}</span>
                  </article>
                )) : (
                  <EmptyState title={tr("No difficulty profiles yet", "لا توجد ملفات صعوبة بعد")} text={tr("Run backfill or approve a sheet difficulty above.", "شغّل backfill أو اعتمد صعوبة شيت أعلاه.")} />
                )}
              </section>
            </div>
          )
      )}

      {/* 5. AI, COST & OPERATIONS */}
      {section === "ai-ops" && (
        (aiTelemetry.loading || operations.loading) ? <LoadingPanel variant="admin-list" /> :
          (aiTelemetry.error || operations.error) ? <ErrorPanel message={aiTelemetry.errorDetails || aiTelemetry.error || operations.errorDetails || operations.error} onRetry={() => { aiTelemetry.reload(); operations.reload(); }} /> : (
            <div style={{ display: "grid", gap: 16 }}>
              <div className="creator-metrics">
                <MetricCard label={tr("Analysis runs (7d)", "تحليلات 7 أيام")} value={formatNumber(aiTelemetry.data.analysis_runs_7d)} hint={`${aiTelemetry.data.fallback_rate_pct}% fallback`} icon="sparkles" />
                <MetricCard label={tr("Avg AI latency", "متوسط زمن AI")} value={`${aiTelemetry.data.avg_latency_ms} ms`} hint={tr("12s gateway timeout", "مهلة البوابة 12 ثانية")} icon="activity" />
                <MetricCard label={tr("Assistant actions (7d)", "إجراءات المساعد (7 أيام)")} value={formatNumber(aiTelemetry.data.assistant_actions_7d)} hint={`Quota: ${aiTelemetry.data.assistant_daily_quota}/day`} icon="messages" />
                <MetricCard label={tr("Due replans backlog", "تراكم إعادة الجدولة")} value={formatNumber(operations.data.due_replans_backlog)} hint={`${formatNumber(operations.data.revisions_24h)} revisions (24h)`} icon="calendar" />
              </div>

              {canRollout && (
                <section className="creator-panel" style={{ display: "grid", gap: 12, padding: 16 }}>
                  <div>
                    <p>{tr("Independent Kill Switch", "مفتاح إيقاف مستقل للـAI")}</p>
                    <h2>{tr("Global AI Budget & Assistant Quota Control", "التحكم بميزانية الـAI وحصة المساعد")}</h2>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 10 }}>
                    <label className="field">
                      <span>{tr("Assistant daily quota override", "تعديل حصة المساعد اليومية")}</span>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={aiQuotaInput}
                        onChange={(e) => setAiQuotaInput(e.target.value)}
                        placeholder={String(aiTelemetry.data.assistant_daily_quota ?? 5)}
                      />
                    </label>
                    <label className="field">
                      <span>{tr("Audit reason (min 8 chars)", "سبب التدقيق (8 أحرف على الأقل)")}</span>
                      <input type="text" value={aiReason} onChange={(e) => setAiReason(e.target.value)} placeholder={tr("Emergency pause or approved budget update", "إيقاف طارئ أو اعتماد ميزانية")} />
                    </label>
                  </div>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
                    <button
                      type="button"
                      className="btn btn-soft"
                      disabled={pending === "ai-toggle"}
                      onClick={() => runMutation(
                        "ai-toggle",
                        () => adminControlApi.updateStudyPlanAiControl({
                          aiMonthlyBudgetApproved: !aiTelemetry.data.ai_monthly_budget_approved,
                          changeReason: aiReason
                        }),
                        tr("Global AI switch updated and audited.", "تم تحديث وتدقيق مفتاح الـAI العام."),
                        [aiTelemetry.reload, overview.reload]
                      )}
                    >
                      {aiTelemetry.data.ai_monthly_budget_approved
                        ? tr("Pause Global AI (Kill Switch)", "إيقاف الـAI عالميًا (Kill Switch)")
                        : tr("Approve Global AI Budget", "اعتماد ميزانية الـAI عالميًا")}
                    </button>
                    {aiQuotaInput !== "" && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={pending === "ai-quota"}
                        onClick={() => runMutation(
                          "ai-quota",
                          () => adminControlApi.updateStudyPlanAiControl({
                            assistantDailyQuota: Number(aiQuotaInput),
                            changeReason: aiReason
                          }),
                          tr("Assistant daily quota updated.", "تم تحديث حصة المساعد اليومية."),
                          [aiTelemetry.reload]
                        )}
                      >
                        {tr("Update Quota", "تحديث الحصة")}
                      </button>
                    )}
                  </div>
                </section>
              )}

              <section className="creator-panel list-panel">
                <div className="creator-panel-heading">
                  <div>
                    <p>{tr("Operations Scheduler", "مجدول العمليات")}</p>
                    <h2>{tr("Study Plan Background Ticks", "مهام الخلفية لخطة الدراسة")}</h2>
                  </div>
                </div>
                {(operations.data?.jobs || []).length ? operations.data.jobs.map((job) => (
                  <article className="list-row" key={job.code}>
                    <div>
                      <h2>{job.code}</h2>
                      <p>
                        {tr("Last succeeded", "آخر نجاح")}: {shortDate(job.last_succeeded_at)}
                        {job.last_duration_ms != null ? ` · ${job.last_duration_ms} ms` : ""}
                        {job.last_error_code ? ` · Error: ${job.last_error_code}` : ""}
                      </p>
                    </div>
                    <span className="pill">{humanize(job.status)}</span>
                  </article>
                )) : (
                  <EmptyState title={tr("No scheduler ticks recorded yet", "لم تُسجل دورات مجدول بعد")} text={tr("Run run_study_plan_v3_tick / run_study_plan_ai_tick via operations scheduler.", "تُشغّل عبر مجدول العمليات.")} />
                )}
              </section>
            </div>
          )
      )}
    </section>
  );
}
