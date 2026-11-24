import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../../components/I18nProvider.jsx";
import AdminAutomationHub from "../../pages/admin/AdminAutomationHub.jsx";
import { AdminBadge, AdminCard, AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";

export default function AutomationCenterFeature({ operationsSession }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [tab, setTab] = useState("pipeline");

  return (
    <div className="a3-stack">
      <div className="a3-card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", padding: "10px 14px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <AdminBadge tone="success">{tr("aiEngineActive")}</AdminBadge>
          <span style={{ fontSize: 12.5, color: "var(--a3-text-secondary)" }}>{tr("aiRuleNoAutoPublish")}</span>
        </div>
        <AdminBadge tone="accent">Antigravity</AdminBadge>
      </div>

      <AdminSubTabs
        label={tr("secAutomation")}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "pipeline", label: tr("tabAutoPipeline"), icon: "sparkles" },
          { key: "engines", label: tr("tabAutoEngines"), icon: "layers" }
        ]}
      />

      {tab === "pipeline" && <AdminAutomationHub operationsSession={operationsSession} />}

      {tab === "engines" && (
        <div className="a3-stack">
          <div className="a3-grid a3-grid-2">
            <AdminCard
              title={tr("aiEngineAntigravity")}
              badge={<AdminBadge tone="success">{tr("aiEngineActive")}</AdminBadge>}
              subtitle={locale === "ar" ? "المحرك التشغيلي المعتمد حالياً" : "Current production-safe operator handoff"}
            >
              <p style={{ margin: "0 0 10px", color: "var(--a3-text-secondary)" }}>
                {locale === "ar"
                  ? "يتولى استخراج نصوص الصفحات الموثّقة بـ SHA-256، وربط المراجع السابقة، وتصدير حزمة مهمة محدودة لـ Antigravity، ثم التحقق من JSON وحفظه كمسودة للمراجعة قبل النشر."
                  : "Extracts SHA-256 verified lecture pages, attaches indexed subject references, exports bounded task packages for Antigravity, validates returned JSON, and stores drafts for human approval before publishing."}
              </p>
              <button type="button" className="btn btn-primary compact" onClick={() => setTab("pipeline")}>
                {tr("tabAutoPipeline")}
              </button>
            </AdminCard>

            <AdminCard
              title={tr("aiEngineExtensible")}
              badge={<AdminBadge tone="neutral">{tr("aiEnginePlanned")}</AdminBadge>}
              subtitle={locale === "ar" ? "البنية جاهزة لربط محركات إضافية لاحقاً" : "Architecture ready for future provider adapters"}
            >
              <p style={{ margin: "0 0 10px", color: "var(--a3-text-secondary)" }}>
                {locale === "ar"
                  ? "بنية المهام المخزنة في قاعدة البيانات (AutomationJob + Attempt + Artifact) تدعم إضافة محركات AI مستقبلية خلف نفس بوابة التحقق والمراجعة البشرية دون نشر تلقائي."
                  : "Persisted AutomationJob, Attempt, and Artifact models support future AI provider adapters behind the exact same schema validator and human draft-approval gate."}
              </p>
              <AdminBadge tone="info">{locale === "ar" ? "لا يوجد استدعاء API مدفوع مفعّل حالياً" : "No live external paid API enabled"}</AdminBadge>
            </AdminCard>
          </div>

          <AdminCard title={locale === "ar" ? "مسارات الإنتاج المدعومة" : "Supported Content Generation Pipelines"}>
            <div className="a3-grid a3-grid-3">
              <div className="a3-rec-item" style={{ flexDirection: "column" }}>
                <AdminBadge tone="success">{tr("aiPipelineReady")}</AdminBadge>
                <strong>{tr("aiPipelineQuestions")}</strong>
                <p style={{ margin: 0, fontSize: 12, color: "var(--a3-text-muted)" }}>
                  {locale === "ar" ? "رفع مسودات PDF → مهمة Antigravity → مراجعة المرشحين → اعتماد كمسودة." : "Draft PDF intake → Antigravity task → candidate review → draft import."}
                </p>
                <button type="button" className="btn btn-soft compact" onClick={() => setTab("pipeline")}>{tr("open")}</button>
              </div>
              <div className="a3-rec-item" style={{ flexDirection: "column" }}>
                <AdminBadge tone="info">{tr("aiPipelineSheetScoped")}</AdminBadge>
                <strong>{tr("aiPipelineTranslation")}</strong>
                <p style={{ margin: 0, fontSize: 12, color: "var(--a3-text-muted)" }}>
                  {locale === "ar" ? "تصدير واستيراد ومراجعة ترجمة الصفحات العربية لكل شيت وإصدار داخل استوديو المحتوى." : "Export, import, and review per-page Arabic translations per sheet & edition in Content Studio."}
                </p>
                <Link className="btn btn-soft compact" to="/operations/admin/content">{tr("secContent")}</Link>
              </div>
              <div className="a3-rec-item" style={{ flexDirection: "column" }}>
                <AdminBadge tone="info">{tr("aiPipelineSheetScoped")}</AdminBadge>
                <strong>{tr("aiPipelineCompanion")}</strong>
                <p style={{ margin: 0, fontSize: 12, color: "var(--a3-text-muted)" }}>
                  {locale === "ar" ? "نظام بطاقات تفاعلية مرتبطة بالصفحات مع استيراد مراجَع وتصفح كامل بدون حد 200 بطاقة." : "Page-linked interactive Study Companion cards with reviewed JSON import and full pagination."}
                </p>
                <Link className="btn btn-soft compact" to="/operations/admin/content">{tr("secContent")}</Link>
              </div>
            </div>
          </AdminCard>
        </div>
      )}
    </div>
  );
}
