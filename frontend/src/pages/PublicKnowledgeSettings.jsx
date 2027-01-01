import { Link } from "react-router-dom";
import { useI18n } from "../components/I18nProvider.jsx";
import { Icon } from "../lib/icons.jsx";

const ABOUT_LINKS = [
  ["/about/", "settings.public.aboutLink", "globe"],
  ["/features/", "settings.public.features", "layers"],
  ["/medicine/", "settings.public.medicine", "microscope"],
  ["/dentistry/", "settings.public.dentistry", "book-open"]
];
const STUDY_LINKS = [
  ["/help/start-active-study/", "settings.public.active", "brain"],
  ["/help/pdf-notes/", "settings.public.notes", "pencil"],
  ["/help/find-mistakes/", "settings.public.review", "target"]
];
/** The public pages have an English edition under /en/; app routes (/#/…) are shared. */
export function publicPagePath(path, locale) {
  return locale === "en" && path.startsWith("/") && !path.startsWith("/#") ? "/en" + path : path;
}

const SUPPORT_LINKS = [
  ["/help/topics/getting-started/", "settings.public.start", "book-open"],
  ["/help/topics/troubleshooting/", "settings.public.troubleshooting", "help"],
  ["/#/support", "settings.public.contact", "messages"]
];

function KnowledgeRows({ items, includePresentation = false }) {
  const { t, locale } = useI18n();
  const rows = items.map(([path, key, icon]) => [publicPagePath(path, locale), t(key), icon]);
  if (includePresentation) rows.unshift(["/card/", locale === "ar" ? "عرض Lock-in" : "Lock-in presentation", "layers"]);
  return <ul className="ui-group">
    {rows.map(([href, label, icon]) => <li key={href}>
      <a className="ui-row" href={href}>
        <span className="ui-row-icon settings-public-icon"><Icon name={icon} size={17} /></span>
        <span className="ui-row-body"><span>{label}</span></span>
        <Icon className="ui-row-chevron" name="chevron-right" size={17} />
      </a>
    </li>)}
  </ul>;
}

export default function PublicKnowledgeSettings({ section }) {
  const { t, locale } = useI18n();
  const about = section === "about";
  if (import.meta.env.VITE_PAYMENT_DISTRIBUTION_MODE === "consumption_only") {
    return <section className="settings-v2-section settings-public">
      <h3>{about ? "Lock-in" : t("settings.public.supportGroup")}</h3>
      <p>{locale === "ar" ? "منصة تعليمية لطلاب الجامعات والثانوية. المحتوى الطبي للدراسة الأكاديمية فقط وليس للتشخيص أو العلاج." : "Educational platform for university and secondary students. Medical materials are for academic study only, not diagnosis or treatment."}</p>
      <Link className="ui-row" to="/settings?section=suggest">{t("settings.public.report")}</Link>
    </section>;
  }
  return (
    <section className="settings-v2-section settings-public" id={"settings-" + section} aria-labelledby={"settings-" + section + "-heading"}>
      {about ? <>
        <div className="settings-public-intro">
          <p className="settings-public-eyebrow">{t("settings.public.eyebrow")}</p>
          <h3>{t("settings.public.headline")}</h3>
          <p>{locale === "ar" ? "منصة تعليمية عامة مصممة لطلاب الجامعات والشهادة الثانوية. تجمع الشيتات وبنوك الأسئلة والامتحانات وأدوات الدراسة والمراجعة. يختلف المحتوى حسب المسار المنشور." : "A general learning platform designed for university and secondary school certificate students. Study sheets, question banks, exams and review tools depend on published study paths."}</p>
          <p className="settings-public-brandline" lang="en" dir="ltr">Everything in sync.</p>
        </div>
        <div className="ui-group-block settings-v2-block">
          <KnowledgeRows items={ABOUT_LINKS} includePresentation />
          <p className="ui-group-footer">{t("settings.public.available")}</p>
          <p className="ui-group-footer">{locale === "ar" ? "Lock-in منصة تعليمية. ليست جهازًا طبيًا، ولا تشخّص أو تعالج أو تشفي أو تقي من أي حالة طبية. المحتوى الطبي مخصص للدراسة الأكاديمية فقط. استشر مختصًا صحيًا مؤهلًا للحصول على المشورة الطبية أو التشخيص أو العلاج." : "Lock-in is an educational platform. It is not a medical device and does not diagnose, treat, cure or prevent any medical condition. Medical content is for academic study only. Consult a qualified healthcare professional for medical advice, diagnosis or treatment."}</p>
        </div>
      </> : <>
        <div className="ui-group-block settings-v2-block">
          <h3 className="ui-group-title">{t("settings.public.helpHeadline")}</h3>
          <ul className="ui-group settings-public-primary">
            <li><a className="ui-row" href={publicPagePath("/help/", locale)} aria-label={t("settings.public.help")} aria-describedby="settings-public-help-summary">
              <span className="ui-row-icon"><Icon name="book-open" size={17} /></span>
              <span className="ui-row-body"><span>{t("settings.public.help")}</span><small id="settings-public-help-summary">{t("settings.public.helpLead")}</small></span>
              <Icon className="ui-row-chevron" name="chevron-right" size={17} />
            </a></li>
          </ul>
        </div>
        <div className="ui-group-block settings-v2-block">
          <h3 className="ui-group-title">{t("settings.public.studying")}</h3>
          <KnowledgeRows items={STUDY_LINKS} />
        </div>
        <div className="ui-group-block settings-v2-block">
          <h3 className="ui-group-title">{t("settings.public.supportGroup")}</h3>
          <KnowledgeRows items={SUPPORT_LINKS} />
          <div className="ui-group"><Link className="ui-row" to="/settings?section=suggest">
            <span className="ui-row-icon settings-public-icon"><Icon name="flag" size={17} /></span>
            <span className="ui-row-body"><span>{t("settings.public.report")}</span></span>
            <Icon className="ui-row-chevron" name="chevron-right" size={17} />
          </Link></div>
        </div>
      </>}
    </section>
  );
}
