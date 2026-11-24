import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import AdminContentManagement from "../../pages/AdminContentManagement.jsx";
import { AdminBadge, AdminCard, AdminKpi, AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";

function AssessmentQualityPanel({ tr, locale }) {
  const data = useAsyncData(() => adminControlApi.learningIntelligence(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const q = data.data.question_quality;
  const total = Math.max(1, q.total_published || 0);
  const pct = (val) => `${Math.round((Number(val || 0) * 100) / total)}%`;

  return (
    <div className="a3-stack">
      <div className="a3-grid a3-grid-4">
        <AdminKpi label={locale === "ar" ? "إجمالي الأسئلة المنشورة" : "Published questions"} value={formatNumber(q.total_published)} icon="file-question" tone="accent" />
        <AdminKpi label={tr("intMissingExplanation")} value={formatNumber(q.missing_explanation)} tone={q.missing_explanation ? "warning" : "success"} icon="alert-triangle" />
        <AdminKpi label={tr("intUnlinkedSourcePage")} value={formatNumber(q.unlinked_source_page)} tone={q.unlinked_source_page ? "info" : "success"} icon="file" />
        <AdminKpi label={tr("intDuplicatePrompts")} value={formatNumber(q.duplicate_prompts)} tone={q.duplicate_prompts ? "danger" : "success"} icon="alert-triangle" />
      </div>

      <AdminCard
        title={tr("intDifficultyTitle")}
        action={<Link className="btn btn-soft compact" to="/operations/admin/intelligence">{tr("secIntelligence")}</Link>}
      >
        <div className="a3-grid a3-grid-3">
          {[["easy", locale === "ar" ? "سهل" : "Easy", "success"], ["medium", locale === "ar" ? "متوسط" : "Medium", "warning"], ["hard", locale === "ar" ? "صعب" : "Hard", "danger"]].map(([key, label, tone]) => (
            <div className="a3-funnel-step" key={key}>
              <span>{label}</span>
              <strong>{formatNumber(q.difficulty?.[key] || 0)}</strong>
              <AdminBadge tone={tone}>{pct(q.difficulty?.[key])}</AdminBadge>
            </div>
          ))}
        </div>
      </AdminCard>
    </div>
  );
}

export default function AssessmentStudioFeature({ operationsSession }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const [tab, setTab] = useState("banks");

  return (
    <div className="a3-stack">
      <AdminSubTabs
        label={tr("secQuestions")}
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "banks", label: tr("tabAssessBanks"), icon: "file-question" },
          { key: "practice", label: tr("tabAssessPractice"), icon: "brain" },
          { key: "imports", label: tr("tabAssessImports"), icon: "activity" },
          { key: "quality", label: tr("tabAssessQuality"), icon: "check" }
        ]}
      />
      {tab === "banks" && <AdminContentManagement operationsSession={operationsSession} initialArea="questions" />}
      {tab === "practice" && <AdminContentManagement operationsSession={operationsSession} initialArea="practice" />}
      {tab === "imports" && <AdminContentManagement operationsSession={operationsSession} initialArea="imports" />}
      {tab === "quality" && <AssessmentQualityPanel tr={tr} locale={locale} />}
    </div>
  );
}
