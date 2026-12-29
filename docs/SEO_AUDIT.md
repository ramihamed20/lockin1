# Lock-in 0.1.7 — SEO & Search Visibility Audit

## 1. Live & Repository Verification (`https://lockin.ly`)

| Check | Status | Evidence |
|---|---|---|
| Indexability & Privacy Boundary | **Pass** | Public pages (`/home/`, `/en/home/`, `/about/`, `/pricing/`, `/universities/`, `/study-tools/*`, `/learn/*`) emit `index, follow, max-image-preview:large` ONLY on production host `lockin.ly`; app shell (`/`), APIs, staging, and previews emit `noindex` |
| `robots.txt` | **Pass** | Allowlist-first structure (`Disallow: /` + explicit public `Allow:` rules), `Sitemap:` directive, AI crawler rules & Content Signals |
| `sitemap.xml` | **Pass** | Valid XML sitemap with bilingual `xhtml:link` `hreflang` (`ar`, `en`, `x-default`) and verified `lastmod` dates |
| Canonical URLs & Redirects | **Pass** | Permanent `308`/`301` canonical redirects for non-trailing-slash and `/index.html` duplicates; no redirect chains |
| Structured Data (JSON-LD) | **Pass** | `Organization`, `WebSite`, `WebPage`/`AboutPage`/`FAQPage`/`ProfilePage`, `BreadcrumbList`, `SoftwareApplication`, `Article` (`public_site/views.py`) |
| Bilingual AR/EN Discoverability | **Pass** | Full Arabic default + `/en/` English parity across public pages, help guides, learning hub, and `llms.txt` |
| Existing SEO Workflows | **Active** | `seo-quality-engine.yml`, `seo-release-gate.yml`, `seo-lighthouse-preview.yml`, `public-search-diagnostic.yml` |

## 2. Manual Webmaster Integrations

- **Google Search Console / Bing Webmaster Tools / IndexNow:** Require authenticated account verification keys (`PUBLIC_SITE_GOOGLE_VERIFICATION`, `PUBLIC_SITE_BING_VERIFICATION`) already wired into `public_site/views.py`.
