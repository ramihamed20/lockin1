import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { intelligenceApi } from "../api/intelligence.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import "./learning-memory.css";

const KIND_LABELS = {
  sheet_pages: ["Sheet Pages", "صفحات الشيت"],
  sheet_summary: ["Personal Summary", "ملخصك الشخصي"],
  companion_card: ["Study Companion Card", "بطاقة رفيق الدراسة"],
  review_item: ["Spaced Review", "مراجعة متباعدة"],
  unseen_mcq: ["Unseen Practice MCQ", "سؤال تدريبي غير مرئي"],
  written_question: ["Written Question", "سؤال كتابي"],
  prerequisite_concept: ["Prerequisite Bridge", "جسر المتطلب السابق"],
  verification_check: ["Delayed Verification", "تحقق الاستدعاء المؤجل"],
};

export default function PersonalBundleView() {
  const { bundleId = "" } = useParams();
  const { locale } = useI18n();
  const isAr = locale === "ar";
  const tr = useCallback((en, ar) => (isAr ? ar : en), [isAr]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bundle, setBundle] = useState(null);
  const [busyItemId, setBusyItemId] = useState("");

  const loadBundle = useCallback(async () => {
    if (!bundleId) return;
    setLoading(true);
    setError("");
    try {
      const res = await intelligenceApi.getPersonalBundle(bundleId);
      setBundle(res);
    } catch (err) {
      setError(err?.message || tr("Could not load PersonalBundle.", "تعذر تحميل حزمة التعويض."));
    } finally {
      setLoading(false);
    }
  }, [bundleId, tr]);

  useEffect(() => {
    void loadBundle();
  }, [loadBundle]);

  async function handleCompleteItem(itemId) {
    setBusyItemId(itemId);
    setError("");
    try {
      const updated = await intelligenceApi.completeBundleItem(bundleId, itemId);
      setBundle(updated);
    } catch (err) {
      setError(err?.message || tr("Could not mark step complete.", "تعذر تحديث الخطوة."));
    } finally {
      setBusyItemId("");
    }
  }

  return (
    <Page title={tr("Personal Recovery Bundle", "حزمة التعويض الشخصية")}>
      <div className="lm-page" data-testid="personal-bundle-page">
        <div style={{ marginBottom: 12 }}>
          <Link to="/memory" className="lm-btn">
            {tr("← Back to Learning Memory", "← العودة إلى ذاكرة التعلّم")}
          </Link>
        </div>

        {loading ? (
          <LoadingPanel />
        ) : error ? (
          <ErrorPanel message={error} onRetry={loadBundle} />
        ) : bundle ? (
          <>
            <section className="lm-hero">
              <div>
                <h2 dir="auto">{isAr ? bundle.title_ar : bundle.title_en}</h2>
                <p dir="auto">{isAr ? bundle.goal_ar : bundle.goal_en}</p>
                <div className="lm-badges" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                  <span className="lm-pill" data-testid="bundle-tier-pill">
                    {bundle.tier === "tier_1_shared_cache"
                      ? tr("Tier 1 Curated Cache", "المستوى 1 · حزمة معتمدة")
                      : tr("Tier 0 Deterministic", "المستوى 0 · حتمي")}
                  </span>
                  <span className="lm-pill" data-testid="bundle-status-pill">
                    {bundle.status}
                  </span>
                  <span className="lm-pill">{bundle.estimated_minutes} {tr("min", "د")}</span>
                  <span className="lm-pill">$0 AI</span>
                </div>
              </div>
              <div className="lm-stat-card" style={{ minWidth: 160 }}>
                <small>{tr("Progress", "التقدّم")}</small>
                <strong data-testid="bundle-progress-pct">{bundle.progress?.pct ?? 0}%</strong>
                <small>
                  {bundle.progress?.completed ?? 0} / {bundle.progress?.total ?? 0}
                </small>
              </div>
            </section>

            {bundle.status === "stale" && (
              <div className="lm-banner lm-banner--warn" role="status" data-testid="bundle-stale-banner">
                {tr(
                  "A linked sheet or question published a newer version since this bundle was assembled.",
                  "تم نشر نسخة أحدث لأحد المصادر المرتبطة منذ تجميع هذه الحزمة."
                )}
              </div>
            )}

            {bundle.status === "invalidated" && (
              <div className="lm-banner lm-banner--warn" role="alert" data-testid="bundle-invalidated-banner">
                {tr(
                  "One or more items were quarantined by content quality review and hidden automatically.",
                  "تم عزل عنصر أو أكثر بواسطة مراجعة جودة المحتوى وإخفاؤه تلقائياً."
                )}
              </div>
            )}

            {!bundle.subscription_active && (
              <div className="lm-banner" role="status" data-testid="bundle-post-expiry-banner">
                {tr(
                  "Your subscription is inactive: your personal metadata and progress remain preserved while premium source items are locked.",
                  "اشتراكك غير نشط حالياً: تبقى بياناتك الشخصية وتقدمك محفوظة بينما تبقى المصادر المدفوعة مقفلة."
                )}
              </div>
            )}

            <section className="lm-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                <h3>{tr("Authorized Recovery Steps", "خطوات التعويض المصرّح بها")}</h3>
                <code style={{ fontSize: "0.75rem", opacity: 0.75 }} data-testid="bundle-checksum">
                  SHA-256: {String(bundle.manifest_checksum || "").slice(0, 16)}…
                </code>
              </div>

              <ol className="lm-bundle-steps" style={{ listStyle: "none", padding: 0, display: "grid", gap: 10 }}>
                {(bundle.items || []).map((item) => {
                  const kindLabel = KIND_LABELS[item.item_kind] || [item.item_kind, item.item_kind];
                  return (
                    <li
                      key={item.id}
                      className="lm-bundle-step"
                      data-testid={`bundle-item-${item.position}`}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        border: "1px solid var(--border)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 12,
                        flexWrap: "wrap",
                        opacity: item.locked ? 0.72 : 1,
                      }}
                    >
                      <div style={{ flex: "1 1 240px" }}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
                          <span className="lm-pill">{isAr ? kindLabel[1] : kindLabel[0]}</span>
                          <span className="lm-pill">{item.estimated_minutes} {tr("min", "د")}</span>
                          {item.locked && (
                            <span className="lm-pill" data-testid="bundle-item-locked">
                              {tr("Locked", "مقفل")} ({item.lock_reason})
                            </span>
                          )}
                          {item.stale_version && (
                            <span className="lm-pill">{tr("Newer version available", "نسخة أحدث متاحة")}</span>
                          )}
                        </div>
                        <strong dir="auto">{isAr ? item.title_ar : item.title_en}</strong>
                        {!item.locked && item.provenance && (
                          <div style={{ fontSize: "0.78rem", opacity: 0.75, marginTop: 4 }}>
                            {tr("Source", "المصدر")}: {item.provenance.source || item.target_type}
                            {item.provenance.page_start ? ` · p.${item.provenance.page_start}` : ""}
                            {item.provenance.unseen ? ` · ${tr("Unseen", "غير مرئي")}` : ""}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className={`lm-btn ${item.is_completed ? "" : "lm-btn--primary"}`}
                        disabled={item.is_completed || item.locked || busyItemId === item.id}
                        data-testid={`bundle-complete-${item.position}`}
                        onClick={() => void handleCompleteItem(item.id)}
                      >
                        {item.is_completed
                          ? tr("Completed ✓", "مكتمل ✓")
                          : busyItemId === item.id
                            ? tr("Saving...", "جاري الحفظ...")
                            : tr("Mark Done", "تم الإنجاز")}
                      </button>
                    </li>
                  );
                })}
              </ol>
            </section>
          </>
        ) : null}
      </div>
    </Page>
  );
}
