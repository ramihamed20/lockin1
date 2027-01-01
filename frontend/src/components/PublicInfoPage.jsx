import "../styles/route-auth.css";
import { request } from "../api/client.js";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Brand } from "./layout/index.jsx";
import { useI18n } from "./I18nProvider.jsx";
import { POLICY_CONTACT, POLICY_PDF, POLICY_SECTIONS, POLICY_VERSION } from "../lib/policyContent.js";
import { STAGING_MOTION6 } from "../lib/motionVariant.js";

export function PublicInfoPage({ page }) {
  const { locale, setLocale } = useI18n();
  const [effectiveAt, setEffectiveAt] = useState("");
  useEffect(() => {
    let active = true;
    request("/policies").then((data) => { if (active && data.version === POLICY_VERSION) setEffectiveAt(data.effective_at || ""); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const arabic = locale === "ar";
  const titles = arabic
    ? { terms: "شروط الاستخدام والاشتراك", privacy: "سياسة الخصوصية", refunds: "سياسة الاسترداد والتعويض", support: "الدعم والتواصل" }
    : { terms: "Terms and refund policy", privacy: "Privacy Policy", refunds: "Refund policy", support: "Support" };
  const title = titles[page] || titles.terms;
  useEffect(() => { document.title = `${title} — Lock-in`; }, [title]);
  const sections = POLICY_SECTIONS.filter((section) => section.group === page || (page === "terms" && section.group === "refunds") || (page === "support" && ["refund-request", "privacy-rights", "copyright-report", "complaints"].includes(section.id)));
  return (
    <main className="public-info-page" dir={arabic ? "rtl" : "ltr"}>
      <article className="public-info-card" aria-labelledby="public-info-title">
        <div className="public-info-topbar">
          <div className="public-info-brand"><Brand /></div>
          <label className="public-info-language">
            <select value={locale} onChange={(event) => setLocale(event.target.value)} aria-label={arabic ? "اللغة" : "Language"}>
              <option value="ar">العربية</option>
              <option value="en">English</option>
            </select>
          </label>
        </div>
        <header className="public-info-header">
          <h1 id="public-info-title">{title}</h1>
          <p>{arabic ? `الإصدار ${POLICY_VERSION} · 16 أكتوبر 2026` : `Version ${POLICY_VERSION} · 16 October 2026`}</p>
          <a href={POLICY_PDF} download>{arabic ? "تنزيل السياسات كاملة بصيغة PDF" : "Download the complete Arabic policies (PDF)"}</a>
          {!arabic && <p className="public-info-lang-note">The legally binding policy text is published in Arabic below.</p>}
          {STAGING_MOTION6 && <p><a href={`/policy-review.html?lang=${arabic ? "ar" : "en"}`}>{arabic ? "معاينة مسودة سياسات 2026.12 (غير سارية)" : "Preview the 2026.12 draft policies (not effective)"}</a></p>}
        </header>
        <div lang="ar" dir="rtl">
          {effectiveAt && <p className="public-info-meta">تاريخ بدء السريان المعلن: <time dateTime={effectiveAt}>{new Date(effectiveAt).toLocaleString("ar-LY", { timeZone: "Africa/Tripoli" })}</time> (توقيت ليبيا).</p>}
          <p className="public-info-notice">تسري هذه النسخة مع إطلاق تحديث السياسات وإعلان تاريخ التطبيق داخل الموقع. لا تُطبق تغييرات أقل فائدة بأثر رجعي على معاملات سابقة وتبقى الحقوق القانونية الإلزامية محفوظة. النص الكامل المعتمد متاح في ملف PDF أعلاه.</p>
          <section className="public-info-section">
            <h2>من يدير Lock-in؟ وكيف تتواصل معنا؟</h2>
            <p>يدير المنصة {POLICY_CONTACT.owner} بصفته الفردية. هذه السياسات مكملة لبيانات الخطة المعروضة قبل الشراء.</p>
            <p><a href={`mailto:${POLICY_CONTACT.email}`} dir="ltr">{POLICY_CONTACT.email}</a></p>
            <p><a href={POLICY_CONTACT.telegram} target="_blank" rel="noreferrer" dir="ltr">Telegram: @LockinTeam</a></p>
            <p><a href={`tel:${POLICY_CONTACT.phone}`} dir="ltr">{POLICY_CONTACT.phone}</a></p>
          </section>
          <section className="public-info-section" dir={arabic ? "rtl" : "ltr"} lang={locale}>
            <h2>{arabic ? "النطاق التعليمي ونسخة Google Play" : "Educational scope and Google Play distribution"}</h2>
            <p>{arabic ? "Lock-in منصة تعليمية عامة مصممة لطلاب الجامعات والشهادة الثانوية. المحتوى الطبي للدراسة الأكاديمية فقط. ليست جهازًا طبيًا ولا تشخّص أو تعالج أو تشفي أو تقي من أي حالة طبية. استشر مختصًا صحيًا مؤهلًا للمشورة الطبية أو التشخيص أو العلاج." : "Lock-in is an educational platform. It is not a medical device and does not diagnose, treat, cure or prevent any medical condition. Medical content is for academic study only. Consult a qualified healthcare professional for medical advice, diagnosis or treatment."}</p>
            <p>{arabic ? "توضح السياسات المالية أدناه الخدمات المتاحة على الموقع وفي التوزيعات الأخرى. نسخة Google Play للاستخدام التعليمي بالمحتوى المتاح للحساب ولا توفر الشراء أو تعبئة المحفظة أو تحويل الأموال أو الاسترداد من داخل التطبيق." : "The financial policy below explains services available on the website and other distributions. The Google Play consumption-only build provides educational access to existing entitlements and does not offer in-app purchases, wallet top-ups, transfers or refunds."}</p>
          </section>
          {sections.map((section) => <section className="public-info-section" key={section.id} id={`terms-${section.id}`}>
            <h2>{section.title}</h2>
            {section.items.map((item) => <p key={item}>{item}</p>)}
          </section>)}
          {page === "support" && <section className="public-info-section"><h2>حماية حسابك</h2><p>لا ترسل كلمة المرور أو رموز التحقق أو استعادة الحساب إلى الدعم عبر البريد أو Telegram.</p></section>}
        </div>
        <footer className="public-info-footer">
          <Link to="/">{arabic ? "العودة لتسجيل الدخول" : "Return to sign in"}</Link>
          <Link to="/terms">{arabic ? "الشروط" : "Terms"}</Link>
          <Link to="/privacy">{arabic ? "الخصوصية" : "Privacy"}</Link>
          <Link to="/refunds">{arabic ? "الاسترداد" : "Refunds"}</Link>
          <Link to="/support">{arabic ? "الدعم" : "Support"}</Link>
        </footer>
      </article>
    </main>
  );
}
