# Lock-in 0.1.6 final SEO and AI search readiness

**Audit date:** 14 December 2026

**Release baseline:** `origin/0.1.6` at `24e1c01dc021e63686b8568487f031cb6e3dde08`
**SEO verdict: NO-GO for Production indexing.** The audited code passed the local search checks and both production Docker jobs. The current public edge still serves `noindex` on both showcases, an outdated sitemap and a redirect to port 8443. Complete the edge checks after an owner-authorized deployment before submitting the sitemap or requesting indexing.

## Routing and technical findings

- Production Nginx serves the app shell at `/` and `/index.html` with `noindex, follow`. The showcase lives at `/home/` and `/en/home/`. The old Card paths and the English root return a single 308 to the corresponding showcase. GET and HEAD preserve repeated keys, encoded characters and query order. The release keeps the approved showcase markup, styling, app entry and PWA behavior.
- Django owns the dynamic XML sitemap and public product, learning, pricing and study-path pages. Nginx serves the showcase and exact generated feature/help routes. The generator still emits 132 static pages as a build and development artifact. Eight paths overlap by design with higher-priority production Django routes. The dynamic sitemap deduplicates those paths and respects the database publication state. The 224 URLs in the local release sitemap reflect its migrated test database, and the count can change with approved publication edits.
- **Fixed a language inconsistency.** The runtime sitemap omitted alternates on generated help and feature pages even though their HTML contained them. Both sitemap representations now carry Arabic, English and Arabic `x-default` where available. The dynamic sitemap suppresses withdrawn translations and includes the two canonical showcases. Root, Card, held features, app URLs, API URLs and Markdown editions stay out.
- **Fixed public navigation.** Generated help and feature headers, footers and breadcrumb markup now link directly to the local-language showcase. Previously these links pointed to the app entry or the English redirect. Explicit sign-in links still lead to the app.
- **Improved search appearance.** The two showcase titles and descriptions now identify Lock-in as an independent educational platform in Libya. Open Graph and Twitter copy match the HTML metadata. The Arabic planning guide matches the smart study-plan query while explaining account-dependent availability. The visible showcase design is intact.
- The crawl checked one H1, locale and direction, a self-canonical URL, reciprocal alternates, title and description, Open Graph brand and image, favicon, and JSON-LD Organization on every sitemap page. The complete crawl found zero exact duplicate titles, descriptions and normalized main texts. A word-count screen flagged seven short English help answers (82–99 words). Each answers a separate user task, so they retain their existing focused content. Legal/account destinations remain outside the sitemap.
- The root app, showcase and discovery pages share the `Lock-in` brand and a domain-level WebSite identity. Organization markup points to the crawlable 512 × 512 gold logo. The ICO is served directly with 48, 96 and 192 px frames. The site-name signal on the domain root must coexist with intentional app `noindex`, so actual search display is an observation for Search Console. [Google site-name guidance](https://developers.google.com/search/docs/appearance/site-names)
- In local anonymous probes, `/settings`, `/account/`, `/operations/`, and `/materials/` returned 404 with noindex. The session and profile APIs returned 403 with private no-store and noindex. Authenticated content remains behind the existing application and file authorization. Staging returned 401 for anonymous page requests, set noindex when authorized, served `Disallow: /` and returned 404 for `/sitemap.xml`.
- The earlier [Arabic SEO report](docs/PUBLIC_WEBSITE_SEO_AR.md), [route map](docs/PUBLIC_ROUTE_OWNERSHIP_AND_SEO_MAP.md) and [search setup](docs/PUBLIC_SEARCH_SETUP.md) document earlier routing and test counts. Use this audit for the 0.1.6 app-first route ownership and retest after deployment. The [knowledge reverification log](docs/PUBLIC_KNOWLEDGE_REVERIFICATION.md) remains feature evidence.

## Product claims and bilingual intent

The content review compared the published HTML, the feature registry, help evidence and release code/settings. Production flag values and administrator-published content still require deployment-side verification.

| Surface | Verified public scope |
| --- | --- |
| Study Plan | Describe organizing subjects, dates, reading, practice and review. Keep the newer planner conditional on cohort, account and configuration. The production template defaults V3 off. |
| Lock-in Intelligence | Intelligence code and interfaces exist. Personalization, provider-backed capabilities and plan mutations have separate controls. The public AI tool route remains held. |
| Starmo and Starsea | The authenticated implementation has contextual companion actions and chat. Those surfaces have entitlement, configuration and context constraints. The published Study Companion guide describes page-linked explanatory material. General availability of either character’s chat remains unannounced. |
| PDF Reader and Offline Study | Reader and notes are documented. Offline saving requires eligible content, an authorized account/device and a completed save. Sync, export and edition access depend on policy and connection. |
| Active Study | The guide ties checks to published questions and supported sheets, modes and difficulty. Standalone question banks retain separate access conditions. |
| Active Reading | The Intelligence profile exposes a separate, default-off Active Reading setting. Public guides keep the product claim to reader functionality and Active Study. |
| Flashcards | The standalone feature and generated draft remain withheld. Study Companion cards are covered in the Companion guide. |
| Written Questions | Published written practice is conditional on access. Sheet exams and AI marking have separate default-off production gates. Public guidance explains those dependencies. |
| Review Bank | The Review Center describes eligible recorded mistakes and practice history. Weekly Recall depends on an eligible session. |
| Wallet and subscriptions | Public pricing derives from current published offers and is subject to account eligibility. The wallet pilot is a build-time opt-in, and the Libyana SMS test is separately scoped to Staging. Public copy makes no claim that automatic payment or funding is generally enabled. |

Brand searches for **Lock-in Libya**, **Lockin Libya** and **منصة لوك إن** lead to the bilingual showcases and About pages. **منصة تعليمية في ليبيا** maps to the same platform identity. **منصة دراسة الطب البشري** and **منصة دراسة طب الأسنان** map to the language-specific Medicine and Dentistry pages. **الدراسة النشطة** maps to the Active Study guide, and **الخطة الدراسية الذكية** maps to the Study Plan guide. The Universities page explains current cohort availability while About describes the independent platform.

## AI discovery

- The repository serves a public allowlist for Googlebot, Bingbot, OAI-SearchBot and other search agents, with separate training-crawler restrictions. Google AI Overviews and AI Mode depend on the underlying Search index, snippet eligibility and the property’s Search generative AI control. Bing and Copilot rely on crawlable, indexable pages with consistent canonical signals. ChatGPT Search requires OAI-SearchBot access, including at the CDN. [Google Search AI guidance](https://developers.google.com/search/docs/fundamentals/ai-optimization-guide), [Google AI controls](https://developers.google.com/search/docs/fundamentals/gen-ai-controls), [Bing Webmaster Guidelines](https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a), [OpenAI crawler documentation](https://developers.openai.com/api/docs/bots)
- Django serves `/llms.txt` and `/llms-full.txt` as UTF-8 text and serves individual public Markdown editions with an HTTP canonical pointing to the HTML. The exports follow published visibility, exclude drafts and held features, and carry `noindex, follow` as supplemental formats. **Fixed hard-coded full-export links** that could point to withdrawn Arabic editions and omitted English catalog references. The full export now emits both locales according to public visibility. The sitemap lists the canonical HTML pages.
- The generated knowledge checks verified 52 published answers and eight withheld drafts against the source evidence. Current HTML stays the reference for available prices and study paths. Search indexing, rankings, snippets and AI citations depend on the search provider and its recrawl.

## Local release evidence

| Check | Result |
| --- | --- |
| Source gate | Shell syntax and Python probe compilation passed. Generated content check passed with 132 pages. All 26 Node public search and catalog tests passed. |
| Production Vite build | Passed, including the public build boundary check. Vite warned about two existing application bundles above 500 kB. |
| Browser | Three Chromium public-search Playwright tests passed, including no-JavaScript Arabic rendering at 320, 390, 820 and 1280 px and showcase alias checks. |
| Django | All 18 public-site tests passed on PostgreSQL 18.4 and Django 5.2.20, including sitemap reciprocity, withdrawn editions and the bilingual text exports. A concurrent retry collided with the temporary test database during setup. The final suite used a separate test database and passed. |
| Both production Nginx configurations | Passed syntax checks and the existing `scripts/ci/public-search-smoke.sh` against real HTTP. The managed-container configuration ran with Django; the separate edge ran the script’s static mode with Django available for the independent full crawl. |
| Full HTTP crawl | On each production configuration, all 224 sitemap URLs returned 200, indexable HTML and matching sitemap/HTML alternates. Checked 342 unique internal destinations, including linked assets and Open Graph images, with zero broken links or missing inspected internal anchors. An outbound sample covered 11 learning references and two Telegram links. PubMed presented browser checks on some requests. The UNESCO reference resolved through an independent browser fetch after the local client connection failed. |
| Staging | Real HTTP through the Staging config verified Basic Auth, noindex, robots disallow and disabled sitemap. |
| Docker | Local build and both smoke entry points stopped at missing Docker. This Windows workstation has no Docker daemon or installed WSL distribution. The local HTTP lab used Nginx 1.30.0, the release Vite build and a fresh local PostgreSQL database. The harness substituted listener, filesystem and upstream paths and omitted container TLS. GitHub Actions passed `source-contract`, `container-runtime` and `edge-runtime` for code commit `05c4a3cd3472e67a86a5f082b54efc7bac4295b0`. The follow-up commit records this result in the report only. [SEO release gate run](https://github.com/ramihamed20/lockin1/actions/runs/49196471813) |

### Mobile lab measurements

Lighthouse 13.8.0 used mobile emulation and simulated throttling against the local edge. Values are single lab runs.

| Page | Performance | SEO | LCP | CLS | TBT |
| --- | ---: | ---: | ---: | ---: | ---: |
| `/home/` | 98 | 100 | 2.21 s | 0 | 76 ms |
| `/en/home/` | 98 | 100 | 2.44 s | 0 | 26 ms |
| `/study-tools/active/` | 97 | 100 | 1.43 s | 0 | 188 ms |
| `/help/start-active-study/` | 100 | 100 | 0.90 s | 0 | 0 ms |

The Django audit used a local DNS mapping for `lockin.ly` so the release’s hostname check returned indexable headers. Mobile Playwright Event Timing recorded longest click durations of 56 ms on the Arabic showcase and 40 ms on the English showcase for sample taps on the brand link. These are interaction samples. TBT is a Lighthouse diagnostic. Field LCP, CLS and INP for the deployed revision remain to be measured in the mobile Core Web Vitals report once it has data. [Web Vitals](https://web.dev/articles/vitals), [Search Console Core Web Vitals](https://support.google.com/webmasters/answer/9205520)

## Live edge findings and owner actions

Read-only HTTPS and redirect probes ran against the existing public deployment on 14 December. Cloudflare dashboard configuration and verified crawler traffic require owner access.

| Probe | Observed live result |
| --- | --- |
| `/home/`, `/en/home/` and `/pricing/` | HTTP 200 with `X-Robots-Tag: noindex, nofollow, noarchive`. |
| `/card`, `/card/`, `/en/card/` | Slashless Card redirected to `https://lockin.ly:8443/card/`. Both slash versions returned 200 instead of redirecting to the showcase. |
| `/sitemap.xml` | HTTP 200, 132 entries and neither canonical showcase. |
| `/robots.txt` | Cloudflare-managed preamble present, followed by origin groups missing the showcase allow rules. The managed wildcard adds `Allow: /` while the origin wildcard uses `Disallow: /` plus explicit allows. Equal-length wildcard rules can broaden access for agents that use the fallback group. |
| `/llms-full.txt` and `/favicon.ico` | The text export returned HTML. The icon response carried noindex. |
| Scheme and host | HTTP apex upgraded in one hop. HTTP www first upgraded to HTTPS www, and HTTPS www served a separate 200. |
| WAF and cache observations | Browser, Googlebot, Bingbot, OAI-SearchBot and ChatGPT-User user-agent probes received responses without a `CF-Mitigated` challenge on the sampled endpoints. These are user-agent probes from one network. Main documents were `DYNAMIC`, robots was `REVALIDATED`, and the icon sample was `MISS`. The older responses were observable, but the probes did not establish a stale cache as their cause. [Cloudflare cache statuses](https://developers.cloudflare.com/cache/concepts/cache-responses/) |

Before requesting indexing, the owner should confirm the approved image digest is active, then compare origin and edge GET/HEAD on both showcases, robots, sitemap, the exports and favicon. Review Bot Preference Sync and the effective edge robots file. With owner approval, use one coherent robots policy that preserves exact public access and the existing training preferences. Check Security Events and AI Crawl Control for verified Google, Bing and OpenAI crawler access to the public routes. Verify the OpenAI published search IP ranges where CDN policy requires it. Keep private and Staging protections in place. Check redirect rules for a single-hop canonical apex HTTPS destination, retaining paths and query strings, and confirm OAuth callbacks and provider webhooks before any host-policy change. If the origin and edge diverge after rollout, inspect Cache Rules and purge only affected public URLs with approval. [Cloudflare managed robots](https://developers.cloudflare.com/bots/additional-configurations/managed-robots-txt/), [Cloudflare AI Crawl Control and WAF](https://developers.cloudflare.com/ai-crawl-control/configuration/ai-crawl-control-with-waf/)

## Google Search Console after deployment

1. In the property selector, open the existing **Domain** property `lockin.ly`. Prior records indicate DNS verification. Confirm owner access now and retain the existing DNS TXT record. If the property is unavailable, use **Add property → Domain**, enter `lockin.ly`, and have the owner add and verify the exact DNS TXT value supplied by Google. [Property setup](https://support.google.com/webmasters/answer/34592)
2. In **Settings**, review the robots.txt report for the apex HTTPS host and verify the latest fetched policy. In **Settings → Search generative AI control**, confirm inclusion in Search generative AI features if approved and if the control appears for the property. Keep model-training controls under the owner’s separate policy. [Google AI controls](https://developers.google.com/search/docs/fundamentals/gen-ai-controls)
3. Use **URL Inspection → Test live URL** for `https://lockin.ly/home/`, `https://lockin.ly/en/home/`, the Arabic and English editions of `/about/`, `/medicine/`, `/dentistry/`, `/study-tools/active/` and `/study-tools/plan/`, and at least one `/help/` article. Check that fetch and crawl succeed, indexing is allowed, the declared canonical equals the inspected URL, and rendered HTML shows the correct language, content and favicon. Also inspect `/` as a control for intentional noindex. Check redirects independently over HTTP because Live Test follows them. [URL Inspection](https://support.google.com/webmasters/answer/9012289/)
4. In **Indexing → Sitemaps**, submit `https://lockin.ly/sitemap.xml` once, or resubmit that same URL if already configured, after the live gate passes. Confirm **Success**, a fresh **Last read**, and a discovered-page count consistent with the deployed sitemap. [Sitemaps report](https://support.google.com/webmasters/answer/7451001)
5. For priority pages with a passing live test, use **Request indexing** for the two showcases first, then the Arabic and English About, Medicine and Dentistry editions as quota permits. Use the sitemap for the remaining canonical inventory. Follow up in **Page indexing** and in each URL’s indexed inspection for crawl status and Google-selected canonical. Review **Performance → Search results** for the brand spellings and topic queries, and **Experience → Core Web Vitals → Mobile** for field data once available. Do not request indexing for root, redirects, private, withdrawn or Staging routes. [URL Inspection](https://support.google.com/webmasters/answer/9012289/), [Core Web Vitals](https://support.google.com/webmasters/answer/9205520)
6. In parallel, open the verified HTTPS apex property in Bing Webmaster Tools, submit the same sitemap and inspect both showcases for Bingbot access. Check OpenAI search access at the edge without widening public scope. [Bing Webmaster Guidelines](https://www.bing.com/webmasters/help/webmaster-guidelines-30fba23a), [OpenAI crawler documentation](https://developers.openai.com/api/docs/bots)

The Docker requirement is satisfied. The SEO verdict can move to GO after the owner verifies the post-deployment edge behavior. This audit made no live Cloudflare changes, search-console submissions or deployments.
