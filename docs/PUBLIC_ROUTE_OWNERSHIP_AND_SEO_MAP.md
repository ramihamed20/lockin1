# Lock-in Public Route Ownership, Auth Inventory & SEO Map (A00 / A12 / C01 / D03)

Date: 2026-11-28  
Base SHA: `ca4bf951404c19fd32b6e2df127198d8af1865da`

## 1. Auth, Proxy & Privacy Boundary Inventory (A00 / A03 / A06)

- **Origin & Host Policy**: Canonical production origin is `https://lockin.ly` (`settings.PUBLIC_APP_URL`, `backend/config/settings/production.py`). Host-only secure `__Host-` session and CSRF cookies (`SameSite=Lax`) stay unchanged.
- **Auth & Account Endpoints (`/api/v1/...`)**:
  - `backend/apps/accounts/urls.py`: `auth/csrf`, `auth/register`, `auth/cohorts`, `auth/oauth/providers`, `auth/oauth/<provider>/start`, `auth/oauth/google/callback`, `auth/oauth/apple/callback`, `auth/verify-email`, `auth/resend-verification`, `auth/password-reset`, `auth/password-reset/confirm`, `auth/login`, `auth/logout`, `auth/logout-all`, `auth/session`, `account/profile`, `account/email`, `account/email/confirm`, `account/deletion`, `account/deletion/confirm`, `account/sessions`.
  - `backend/apps/provider_integrations/urls.py`: `/api/v1/billing/webhooks/<provider>`.
  - `backend/platform_core/api/urls.py`: `/api/v1/operations/admin/public-site/...` (capability `content.manage`, preview returns `noindex` + `Cache-Control: private, no-store`).
- **Legacy Root App-Entry Compatibility (`frontend/public/public-site/entry.js`)**:
  - External script compliant with strict CSP (`script-src 'self'`, zero `unsafe-inline`).
  - Preserves `#/...` hash routes, `?oauth=...` callback queries, and installed `display-mode: standalone` PWA launches by forwarding to `/index.html` while keeping normal anonymous visitors on SSR `/`.
- **Staging Protection (`deploy/staging/nginx.conf`)**:
  - `robots.txt` returns `User-agent: *\nDisallow: /\n`, `/sitemap.xml` returns `404`, and `X-Robots-Tag: noindex, nofollow, noarchive` applies across all routes.
- **Cloudflare Cutover Prerequisites (Owner Action Required — Not Mutated in Repo)**:
  - Before enabling single-hop `www.lockin.ly` / `http://` → `https://lockin.ly` canonical redirects or disabling Cloudflare Managed `robots.txt`, verify OAuth Google/Apple redirect URIs, webhook endpoints, and Cloudflare AI Crawl Control rules so verified search bots (`Googlebot`, `Bingbot`, `OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`) are not challenged on public `GET`/`HEAD` while training bots remain restricted.

## 2. Canonical URL Ownership & Sitemap Map (A12 / B02)

| Group | Canonical AR | Canonical EN | Owner | Indexable | Notes |
|---|---|---|---|---|---|
| Home | `/` | `/en/` | Django `public_site` | Yes | SSR root + `entry.js` |
| Interactive Card | `/card/` | `/en/card/` | Static Nginx + SW | Yes | Approved #127 design; `?src=card` CTA; canonical/hreflang/OG/JSON-LD |
| Platform & Trust | `/about/`, `/contact/`, `/faq/`, `/updates/` | `/en/about/`, `/en/contact/`, `/en/faq/`, `/en/updates/` | Django `public_site` | Yes | `/about/#official-facts` visible dated facts |
| Availability | `/universities/`, `/medicine/`, `/dentistry/` | `/en/universities/`, `/en/medicine/`, `/en/dentistry/` | Django `public_site` | Yes | Live cohorts on `/universities/` |
| Pricing | `/pricing/` | `/en/pricing/` | Django `public_site` | Yes | Live published LYD catalog + safe DB fallback |
| Features & Journey | `/features/`, `/how-it-works/`, `/study-tools/` | `/en/features/`, `/en/how-it-works/`, `/en/study-tools/` | Django `public_site` | Yes | Hub pages |
| Published Tool Guides (12) | `/study-tools/{active,customize,pomodoro,questions,review,xp,reader,split,translation,companion,plan,challenges}/` | `/en/study-tools/{...}/` | Django `public_site` | Yes | Audited V2 copy + A10 registry verified |
| Held Tool Routes (5) | `/study-tools/{lock-in,friends,flashcards,ai,rescue}/` | `/en/study-tools/{...}/` | Gated 404 | **No (404 + noindex)** | Enforced in code, sitemap, nav, robots, editor |
| Legacy Feature Guides (4) | `/features/{notes,active-study,review,questions}/` | `/en/features/{notes,active-study,review,questions}/` | Static `build-public-knowledge` | Yes | Distinct help-linked feature summaries; self-canonical |
| Help Center & Topics & Guides | `/help/`, `/help/topics/*`, `/help/<slug>/` | `/en/help/...` | Static `build-public-knowledge` | Yes | 52 published Q&A guides per language; 8 withheld drafts |
| Private / App Shell | `/index.html`, `/api/*`, `/admin/*`, `/operations/*` | — | App / API | **No** | `noindex`, disallowed in `robots.txt`, never compressed on `/api/` |

## 3. Bilingual Keyword-to-URL Intent Map (C01)

| Intent Tier | Core AR Queries | Core EN Queries | Canonical Owner |
|---|---|---|---|
| P0 Brand & Market | منصة Lock-in، موقع lockin.ly، لوك إن، منصة تعليمية في ليبيا | Lock-in study platform, lockin.ly Libya, online study workspace Libya | `/`, `/en/`, `/about/`, `/en/about/` |
| P0 Showcase & Registration | التسجيل في منصة Lock-in، عرض Lock-in التفاعلي | Lock-in showcase, get started Lock-in | `/card/`, `/en/card/`, `/how-it-works/`, `/en/how-it-works/` |
| P0 Pricing & Paths | أسعار اشتراك Lock-in ليبيا، الجامعات والدفعات المدعومة | Lock-in pricing Libya, supported universities and batches | `/pricing/`, `/en/pricing/`, `/universities/`, `/en/universities/` |
| P1 Availability Tracks | منصة الطب البشري طرابلس، شيتات طب الأسنان طرابلس بنغازي الزاوية | medicine study platform University of Tripoli, dentistry sheets Tripoli Benghazi Zawiya | `/medicine/`, `/en/medicine/`, `/dentistry/`, `/en/dentistry/` |
| P1 Core Study Tools | الدراسة النشطة، قارئ PDF للكتابة بالقلم، بومودورو مع اختبارات، مراجعة الأخطاء، الاستذكار الأسبوعي، جدول مذاكرة أسبوعي، ترجمة الشيتات | active study PDF reader, Pomodoro timer inside PDF, mistake bank and weekly recall, split screen PDF reader, study plan, sheet translation | `/study-tools/<slug>/`, `/en/study-tools/<slug>/` |
| P1 Support & Troubleshooting | أسئلة شائعة عن Lock-in، مساعدة استخدام القارئ والمراجعة | Lock-in FAQ, Lock-in help guides | `/faq/`, `/en/faq/`, `/help/`, `/en/help/` |

## 4. Rollback Runbook (D03)

1. Pin pre-release image digests and commit SHA before any deployment.
2. No database schema migrations were introduced in this change (`0` new migrations).
3. If a production issue occurs on public routing, Card, or auth:
   - Roll back containers to the pinned prior immutable image digests.
   - Restore prior Cloudflare robots/cache rules without opening `/api/`, `/admin/`, `/operations/`, or `/index.html`.
   - Purge only affected public URLs (`/`, `/en/`, `/card/`, `/en/card/`, `/robots.txt`, `/sitemap.xml`, `/llms.txt`) — never run a global user storage clear or wipe IndexedDB.
   - Because `service-worker.js` serves `/card/` and `/en/card/` NetworkFirst with precache fallback and versioned `?v=<hash>` assets, rolling back immediately restores consistent HTML + CSS/JS without leaving users on broken mixed-version assets.
