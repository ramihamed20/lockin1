import "./styles/layers.css";
import "./styles.css";
import "./styles/tokens.css";
import "./styles/system.css";
import "./styles/interaction.css";
import "./styles/motion-system.css";
import "./styles/route-auth.css";
import "./styles/policy-review.css";

import { createRoot } from "react-dom/client";
import { Brand } from "./components/layout/index.jsx";
import { STAGING_MOTION6 } from "./lib/motionVariant.js";
import {
  CANDIDATE_POLICY,
  CANDIDATE_SECTIONS,
  PROVIDER_PRIVACY_LINKS,
} from "./lib/policyCandidate202612.js";

function PolicyReview({ locale, direction }) {
  const content = CANDIDATE_POLICY[locale];
  const arabic = locale === "ar";

  return (
    <main className="public-info-page policy-review" dir={direction}>
      <article className="public-info-card" aria-labelledby="policy-review-title">
        <div className="public-info-brand"><Brand /></div>
        <header className="public-info-header">
          <nav className="policy-review-language" aria-label={arabic ? "اللغة" : "Language"}>
            <a href="?lang=ar" lang="ar" aria-current={arabic ? "page" : undefined}>العربية</a>
            <a href="?lang=en" lang="en" aria-current={!arabic ? "page" : undefined}>English</a>
          </nav>
          <h1 id="policy-review-title">{content.title}</h1>
          <p className="public-info-notice">{CANDIDATE_POLICY.version} · {content.status}</p>
          <p className="policy-review-revision-note">{arabic ? "هذه معاينة للنص المعدّل على الموقع. ملفات PDF السابقة ليست مرجعًا لهذه المراجعة. لا تسري المسودة قبل اعتمادها." : "This is the revised web preview. Earlier PDF copies do not represent this revision. The draft is not effective until approved."}</p>
        </header>
        <section aria-labelledby="policy-review-changes">
          <h2 id="policy-review-changes">{content.changesTitle}</h2>
          <p>{content.changes}</p>
        </section>
        <nav className="policy-review-index" aria-labelledby="policy-review-contents">
          <h2 id="policy-review-contents">{content.contents}</h2>
          <ol>
            {CANDIDATE_SECTIONS.map(({ id, title }) => <li key={id}><a href={`#${id}`}>{title[locale]}</a></li>)}
          </ol>
        </nav>
        {CANDIDATE_SECTIONS.map(({ id, title, paragraphs }, sectionIndex) => (
          <section className="public-info-section" key={id} id={id}>
            <h2><span className="policy-clause-number" aria-hidden="true">{String(sectionIndex + 1).padStart(2, "0")}</span><span>{title[locale]}</span></h2>
            {paragraphs.map((paragraph, paragraphIndex) => <div className="policy-clause" key={paragraph.en}><span className="policy-clause-id" aria-hidden="true" dir="ltr">{sectionIndex + 1}.{paragraphIndex + 1}</span><p>{paragraph[locale]}</p></div>)}
            {id === "privacy" && (
              <ul aria-label={arabic ? "سياسات خصوصية المزودين" : "Provider privacy information"}>
                {PROVIDER_PRIVACY_LINKS.map(([name, url]) => <li key={name}><a href={url} dir="ltr">{name}</a></li>)}
              </ul>
            )}
          </section>
        ))}
      </article>
    </main>
  );
}

if (import.meta.env.DEV || STAGING_MOTION6) {
  const locale = new URLSearchParams(window.location.search).get("lang") === "ar" ? "ar" : "en";
  const direction = locale === "ar" ? "rtl" : "ltr";
  document.documentElement.lang = locale;
  document.documentElement.dir = direction;
  document.title = `${CANDIDATE_POLICY[locale].title} · ${CANDIDATE_POLICY.version}`;
  createRoot(document.getElementById("root")).render(<PolicyReview locale={locale} direction={direction} />);
}
