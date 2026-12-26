# Lock-in 0.1.7 — AI Agent Readiness Audit & Implementation Report

**Release target:** `0.1.7` (feature branch `feat/0.1.7-ai-agent-readiness`)  
**Audit reference:** `https://isitagentready.com/lockin.ly`  
**Date:** December 26, 2026

---

## 1. Executive Summary & Score Progression

### Baseline (Observed December 23, 2026)

| Category | Baseline | Status |
| --- | --- | --- |
| **Overall Score** | **33 / 100** | Level 2 — Bot-Aware |
| Discoverability | 2 / 4 | `robots.txt` & `sitemap.xml` present; missing RFC 8288 `Link` headers and DNS-AID |
| Content Accessibility | 0 / 1 | Missing HTTP `Accept: text/markdown` content negotiation & `Vary: Accept` |
| Bot Access Control | 2 / 2 | Preserved explicit AI search/user allowlists and training-bot `Disallow: /` |
| API, Auth, MCP & Skill Discovery | 0 / 5 | Missing API Catalog, ARD AI Catalog, Agent Skills Index, MCP Server Card/Server, Search for Agents |

### Post-Implementation Status (Ready for Staging Validation)

| Category | Implemented Coverage | Notes |
| --- | --- | --- |
| Discoverability | **3 / 4** in code (**4 / 4** after owner DNS-AID SVCB record) | Added RFC 8288 `Link` headers on `/` and public pages; DNS-AID SVCB record documented below for owner DNS configuration |
| Content Accessibility | **1 / 1** | Full `Accept: text/markdown` content negotiation with `Content-Type: text/markdown; charset=utf-8`, `Vary: Accept`, and YAML front matter; HTML remains browser default |
| Bot Access Control | **2 / 2** | Preserved owner crawler policies + added consistent `Content-Signal: search=yes, ai-input=yes, ai-train=no` (and `search=no, ai-input=no, ai-train=no` for blocked training bots) |
| API, Auth, MCP & Skill Discovery | **4 / 5** (5th check — OAuth 2.1 Authorization Server — intentionally not fabricated) | Implemented RFC 9727 API Catalog, allowlisted public OpenAPI, ARD `ai-catalog.json`, Agent Skills Discovery v0.2.0 (`index.json` + 8 SHA-256 verified `SKILL.md`), SEP-2127 MCP Server Card + Streamable HTTP `/mcp`, Search for Agents `/.well-known/search` (`GET` + RFC 10008 `QUERY` + `Accept-Query`), and honest `/auth.md` |

> **Scanner re-run note:** Live external re-scoring on `isitagentready.com` requires deploying `feat/0.1.7-ai-agent-readiness` to a publicly reachable host without HTTP Basic Auth (staging currently enforces `auth_basic` in `deploy/staging/nginx.conf`, and production deployment is intentionally withheld pending owner approval). All endpoints have been end-to-end verified in Django integration tests and Nginx edge configuration tests.

---

## 2. Implemented Protocols & Specifications

| Protocol / Standard | Endpoint(s) | Media Type / Headers | Spec Version / RFC |
| --- | --- | --- | --- |
| **HTTP Web Linking** | `/`, `/home/`, `/en/home/`, all public pages | `Link: <...>; rel="api-catalog"`, `rel="ai-catalog"`, `rel="service-desc"`, `rel="service-doc"`, `rel="status"`, `rel="describedby"` | RFC 8288 |
| **Markdown for Agents** | `/`, `/home/`, `/en/home/`, all public Django pages | `Content-Type: text/markdown; charset=utf-8`, `Vary: Accept`, YAML front matter | RFC 9110 content negotiation |
| **Search for Agents** | `/.well-known/search` (`GET`, `HEAD`, `QUERY`, `OPTIONS`) | `Content-Type: text/markdown; charset=utf-8`, `Accept-Query: "text/plain", "application/json"`, `Vary: Accept` | RFC 10008 (`QUERY` / `Accept-Query`) + `agent:*` HTML meta tags |
| **Public API Catalog** | `/.well-known/api-catalog` | `application/linkset+json; charset=utf-8`, public CORS | RFC 9727 & RFC 9264 |
| **Public OpenAPI Schema** | `/api/v1/public/openapi.json` | `application/vnd.oai.openapi+json; charset=utf-8` | OpenAPI 3.0.3 (via existing `drf-spectacular`) |
| **Agentic Resource Discovery (ARD)** | `/.well-known/ai-catalog.json`, `/.well-known/ard.json` | `application/ai-catalog+json; charset=utf-8`, public CORS | ARD v0.91 / ADR-0016 |
| **Agent Skills Discovery** | `/.well-known/agent-skills/index.json` + 8 `SKILL.md` files | `application/json`, `text/markdown`, dynamic `sha256:` digests | Agent Skills Discovery RFC v0.2.0 |
| **MCP Server Card** | `/.well-known/mcp/server-card.json`, `/.well-known/mcp.json` | `application/mcp-server-card+json; charset=utf-8`, public CORS | MCP SEP-2127 |
| **MCP Streamable HTTP Server** | `/mcp` (`POST`, `OPTIONS`) | `application/json; charset=utf-8`, `MCP-Protocol-Version: 2025-11-25` | MCP `2025-11-25` Streamable HTTP |
| **Progressive WebMCP** | React SPA (`frontend/src/lib/webmcp.js`) | Feature-detects `document.modelContext` (Chrome 150+) & `navigator.modelContext` (Chrome 146–149) | W3C WebMCP draft |
| **Authentication Transparency** | `/auth.md` | `text/markdown; charset=utf-8` | Honest first-party auth documentation |
| **AI Crawler Policy & Content Signals** | `/robots.txt` | `Content-Signal: search=yes, ai-input=yes, ai-train=no` + explicit bot rules | Content Signals + Robots Exclusion Protocol |

### Design & Infrastructure Evaluations

1. **Cloudflare Native Markdown for Agents vs. Origin Implementation:** Cloudflare's native Markdown for Agents requires a paid Pro/Business/Enterprise plan and converts HTML generically at the edge, which can retain navigation chrome and cannot cleanly inject Lock-in's structured live catalog data (`public_pricing`, `public_cohorts`) or Arabic/English front matter. Implementing origin-side `Accept: text/markdown` negotiation in Django + Nginx `@agent_markdown` routing works on **every Cloudflare plan (including Free)**, preserves HTML as the default browser response, strips navigation clutter, and enforces `Vary: Accept` for safe cache separation.
2. **Search for Agents Backend (Existing Django/PostgreSQL vs. External Search):** Implemented directly on Lock-in's existing Django/PostgreSQL modular monolith with Arabic diacritic/Alef/Teh-Marbuta normalization and strict public-only query scopes — avoiding Elasticsearch, Meilisearch, Redis, or Cloudflare AI Search lock-in while guaranteeing private/draft/paid content can never be indexed.
3. **MCP SDK vs. Zero-Dependency WSGI Streamable HTTP Handler:** Official Python `mcp` / FastMCP servers target ASGI (`starlette`/`anyio`/`pydantic`) and add 20+ transitive dependencies subject to `pip-audit` and separate process orchestration. Lock-in runs Django WSGI under Gunicorn with strict `mypy` and `pip-audit` gates. Implementing a strict, typed JSON-RPC 2.0 Streamable HTTP handler (`backend/apps/public_site/mcp_server.py`) directly inside `apps.public_site` preserves the modular monolith, adds **zero** runtime dependencies, and passes `mypy --strict` and `ruff`.

---

## 3. Public Discovery Endpoints

| Endpoint | Method(s) | Purpose | Cache Policy (Production) |
| --- | --- | --- | --- |
| `/.well-known/api-catalog` | `GET`, `HEAD`, `OPTIONS` | RFC 9727 linkset catalog for Public API, MCP, Search | `public, max-age=3600` |
| `/.well-known/ai-catalog.json` | `GET`, `HEAD`, `OPTIONS` | ARD AI Catalog manifest (`specVersion: "0.91"`) | `public, max-age=3600` |
| `/.well-known/ard.json` | `GET`, `HEAD`, `OPTIONS` | ARD alias per ADR-0016 | `public, max-age=3600` |
| `/.well-known/agent-skills/index.json` | `GET`, `HEAD`, `OPTIONS` | Agent Skills v0.2.0 index with SHA-256 digests | `public, max-age=3600` |
| `/.well-known/agent-skills/<slug>/SKILL.md` | `GET`, `HEAD`, `OPTIONS` | 8 curated Lock-in Agent Skill playbooks | `public, max-age=3600` |
| `/.well-known/mcp/server-card.json` | `GET`, `HEAD`, `OPTIONS` | SEP-2127 MCP Server Card | `public, max-age=3600` |
| `/.well-known/mcp.json` | `GET`, `HEAD`, `OPTIONS` | MCP Server Card compatibility alias | `public, max-age=3600` |
| `/.well-known/search` | `GET`, `HEAD`, `QUERY`, `OPTIONS` | Bilingual Markdown Search for Agents | `public, max-age=300` |
| `/mcp` | `POST`, `OPTIONS` | Public read-only MCP Streamable HTTP endpoint | `private, no-store` |
| `/api/v1/public/openapi.json` | `GET`, `HEAD`, `OPTIONS` | Allowlisted public OpenAPI 3.0.3 schema | `public, max-age=3600` |
| `/auth.md` | `GET`, `HEAD`, `OPTIONS` | Honest authentication & agent access policy | `public, max-age=3600` |
| `/llms.txt`, `/llms-full.txt` | `GET`, `HEAD` | Existing bilingual LLM documentation indexes (preserved) | `public, max-age=0, must-revalidate` |

---

## 4. MCP Tools & Scope Architecture

### Implemented Public Read-Only Tools (`POST /mcp`, no auth required)

All 8 tools carry `annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }` and strict `additionalProperties: false` input validation:

| Tool | Purpose | Data Boundary |
| --- | --- | --- |
| `search_public_content` | Bilingual search over public pages, features, programs, subjects, sheet titles, pricing, FAQs | Public published records only |
| `list_academic_programs` | Active Libyan academic programs & selectable cohorts | `selectable_cohorts()` only |
| `list_subjects` | Active public subjects filterable by `program_code` / `cohort_code` | Active subjects in active cohorts/programs only |
| `list_available_sheets` | Published sheet titles & metadata (ID, title, subject, exam classification, page count) | Never exposes PDF bytes, summaries, drafts, future-dated sheets, or questions |
| `get_public_sheet_metadata` | Public catalog metadata for one published sheet UUID | Rejects drafts/archived/future sheets; no paid content |
| `get_platform_features` | Public indexable features from `feature_registry.json` | Excludes held/unreleased features (`tool-lock-in`, `tool-friends`, `tool-flashcards`, `tool-ai`, `tool-rescue`) |
| `get_subscription_information` | Live non-personalized pricing offers (LYD) and Free Access 1.0 policy | Reuses `public_pricing()`; never advertises disabled legacy trials |
| `search_help_center` | Search published Help Center guides (AR/EN) | `status == "published"` and `publicDocumentable` only |

### Deferred Authenticated MCP Tools (Phase 2 — Requires OAuth 2.1 Authorization Server)

Per security requirements, authenticated student tools (`get_my_study_plan`, `get_my_study_progress`, `get_my_upcoming_reviews`, `get_my_subject_progress`, `get_my_available_exams`, `get_my_active_subscription`, `get_my_recent_study_sessions`) are **intentionally deferred** until Lock-in implements a dedicated OAuth 2.1 Authorization Server with PKCE S256, short-lived JWT/opaque access tokens, rotating refresh tokens, revocation, explicit user consent UI, and RFC 9728 `/.well-known/oauth-protected-resource` metadata. Planned granular scopes: `study_plan:read`, `progress:read`, `review:read`, `exams:read`, `subscription:read`.

---

## 5. Emerging Protocols Evaluation

| Protocol | Purpose | Maturity (Dec 2026) | Relevance to Lock-in | Security Implications | Decision |
| --- | --- | --- | --- | --- | --- |
| **DNS-AID** | DNS `SVCB` records advertising agent/MCP endpoints (`_mcp._https.lockin.ly`) | IETF draft / Cloudflare scanner check | **High** — low-risk DNS discovery for live `/mcp` and `ai-catalog.json` | Requires DNSSEC recommended; no runtime attack surface | **Manual Owner DNS Action** (record template in Section 10) |
| **Auth.md** | Human/agent-readable authentication overview | Emerging convention | **Medium** — prevents agents from guessing fake OAuth endpoints | Low risk (static public policy) | **Implemented** (`/auth.md`) |
| **OAuth 2.1 AS / OIDC / RFC 9728** | Delegated third-party agent auth (`/.well-known/oauth-*`) | Mature RFCs | **Medium (Phase 2)** — needed only for authenticated student MCP tools | High security surface (consent, PKCE S256, token rotation, revocation) | **Deferred** (no fake metadata published) |
| **A2A Agent Card** | Multi-agent task delegation (`/.well-known/agent.json`) | Early adoption | **Low** — Lock-in is an educational platform with read-only tools, not an autonomous peer agent | Unneeded task-execution surface | **Deferred** |
| **Personal Agent Protocol (Poppy)** | Personal AI agent state/data exchange | Early draft | **Low** — no personal agent integration requested | Privacy/consent boundary undefined | **Deferred** |
| **Web Bot Auth** | Cryptographic HTTP Message Signatures for verified crawlers | Emerging (Cloudflare/IETF) | **Low** — public docs are open; private APIs require user sessions | Edge verification belongs at Cloudflare WAF, not origin | **Deferred (Cloudflare edge)** |
| **x402** | HTTP 402 crypto/micropayment pay-per-request | Emerging | **Not Applicable** — Lock-in uses LYD subscriptions & local Libyan payment workflows | Financial/regulatory risk | **Not Applicable** |
| **Machine Payment Protocol (MPP)** | Autonomous machine-to-machine payments | Early draft | **Not Applicable** — no autonomous agent payments | Financial risk; requires owner approval | **Not Applicable** |
| **Universal Commerce Protocol (UCP)** | Autonomous e-commerce checkout/catalog | Emerging | **Not Applicable** — educational platform, not e-commerce storefront | Unnecessary payment surface | **Not Applicable** |
| **Agentic Commerce Protocol (ACP)** | Agentic checkout flows | Emerging | **Not Applicable** — wallet/subscription flows must not be modified | Financial risk; requires owner approval | **Not Applicable** |

---

## 6. Security & Privacy Architecture

- **Authorization & Data Isolation:** Every public discovery endpoint, search query, and MCP tool is strictly account-independent and read-only. Private student data, paid PDF bytes, `LearningObjectVersion.summary`, private question banks, draft editions, future-dated sheets (`available_from > now`), and held features (`feature_registry.json`) are excluded by construction and verified by automated negative tests.
- **No Fake OAuth / Auth Preservation:** `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` return `404`. Existing Google OAuth, Apple OAuth, passkey, and `__Host-` session + CSRF flows are completely untouched.
- **CORS & Cache Separation:** Permissive `Access-Control-Allow-Origin: *` and `Cross-Origin-Resource-Policy: cross-origin` are applied **only** to public discovery metadata and public read-only `/mcp` / `/.well-known/search`. Private `/api/v1/*` endpoints retain `ApiNoStoreMiddleware` (`no-store, no-cache, must-revalidate, private`) and `same-origin` CORP. Public Markdown/HTML negotiation always emits `Vary: Accept`. Non-indexable hosts (`staging.lockin.ly`) emit `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow, noarchive`.
- **Abuse & Injection Controls:**
  - Bounded request payloads (`2 KiB` on `QUERY /.well-known/search`, `32 KiB` on `/mcp`).
  - Strict JSON-RPC 2.0 and `additionalProperties: false` schema validation on `/mcp`.
  - Origin validation on `/mcp` rejecting non-HTTPS external origins (`403`) to mitigate DNS rebinding.
  - Per-IP DB-backed rate limiting (`60 req / 60s`) on both `/.well-known/search` and `/mcp` returning `429` with `Retry-After`.
  - Sanitized structured audit logging on `/mcp` (`mcp_method`, `tool_name`, `request_id` only — never sensitive payloads).
  - WebMCP registers only read-only/navigation tools, scopes student tools strictly to verified signed-in sessions (`verifiedNavigationId === user.id`), unregisters immediately on logout/unmount via `AbortController`, and exposes zero admin/wallet tools.

---

## 7. Performance & Bundle Impact

- **Backend & Infrastructure:** Zero new Python dependencies, zero new database migrations, zero new containers/daemons (no Redis/Celery/WebSockets). Static discovery JSON and OpenAPI schemas are cached in-memory and with `Cache-Control: public, max-age=3600`.
- **Frontend Bundle Size (`pnpm check:bundle`):**
  - WebMCP (`frontend/src/lib/webmcp.js`) is dynamically imported **only** when `document.modelContext` or `navigator.modelContext` is present in the browser.
  - **Total entry JS:** `319.0 KiB` raw (budget `320.0 KiB`), `104.6 KiB` gzip (budget `115.0 KiB`) — **PASS**.
  - **Total entry CSS:** `258.1 KiB` raw (budget `260.0 KiB`), `45.8 KiB` gzip (budget `55.0 KiB`) — **PASS**.
  - **Workbox PWA Precache:** `239 entries`, `2.70 MiB` (budget `2.75 MiB`) — **PASS**.

---

## 8. Files Changed

### Backend
- `backend/apps/public_site/agent_headers.py` (new) — RFC 8288 `Link` headers, `Accept: text/markdown` parser, `Vary: Accept`, public discovery CORS, YAML front matter.
- `backend/apps/public_site/agent_discovery.py` (new) — `/.well-known/api-catalog`, `/api/v1/public/openapi.json` (DRF Spectacular), `/.well-known/ai-catalog.json`, `/.well-known/ard.json`, `/auth.md`.
- `backend/apps/public_site/agent_search.py` (new) — `/.well-known/search` (`GET` & RFC 10008 `QUERY` + `Accept-Query`), Arabic/English public search.
- `backend/apps/public_site/agent_skills.py` (new) — `/.well-known/agent-skills/index.json` (v0.2.0) + `SKILL.md` serving with live SHA-256 digests.
- `backend/apps/public_site/agent_skills/*/SKILL.md` (8 new files) — Official Lock-in Agent Skills.
- `backend/apps/public_site/mcp_server.py` (new) — SEP-2127 MCP Server Card + Streamable HTTP `/mcp` server with 8 read-only tools.
- `backend/apps/public_site/views.py` — Added Markdown negotiation, `Vary: Accept`, RFC 8288 `Link` headers, and `agent:*` template context.
- `backend/apps/public_site/knowledge_exports.py` — Added YAML front matter, `Vary: Accept`, and discovery `Link` headers.
- `backend/apps/public_site/templates/public_site/page.html` — Added `agent:*` meta tags and `api-catalog` / `ai-catalog` `<link>` tags.
- `backend/apps/public_site/urls.py` & `backend/platform_core/api/urls.py` — Registered all new discovery, search, skills, MCP, and public OpenAPI routes.
- `backend/apps/public_site/tests/test_agent_readiness.py` (new) — Comprehensive integration, protocol, and security tests.

### Frontend & Edge
- `frontend/src/lib/webmcp.js` (new) — Progressive W3C WebMCP (`document.modelContext` + `navigator.modelContext` fallback).
- `frontend/src/App.jsx` — Lazy, feature-detected WebMCP hook scoped to verified auth state.
- `frontend/tests/webmcp.test.js` (new) — WebMCP unit tests.
- `frontend/index.html` — Added `agent:*` meta tags and `api-catalog` / `ai-catalog` `<link>` tags.
- `frontend/scripts/build-public-knowledge.mjs` — Added `Content-Signal` + `.well-known` allow rules to `robots.txt` and `agent:*` meta tags to generated HTML pages.
- `frontend/content/public-knowledge.json` & regenerated `frontend/public/` (`robots.txt`, generated HTML pages).
- `frontend/nginx/default.conf`, `deploy/container-host/nginx.conf.template`, `deploy/staging/nginx.conf` — Added RFC 8288 `$lockin_link` on `/` / `/home/` / `/en/home/`, `@agent_markdown` negotiation routing, and allowlisted proxy blocks for `/.well-known/*`, `/mcp`, and `/auth.md`.
- `docs/AI_AGENT_READINESS_REPORT.md` (new) — This report.

---

## 9. Validation & Test Results

| Check | Command | Result |
| --- | --- | --- |
| Backend Lint | `.venv/bin/ruff check apps/public_site platform_core/api/urls.py` | **PASS** (0 issues) |
| Backend Typecheck | `.venv/bin/mypy apps/public_site platform_core/api/urls.py` | **PASS** (strict, 0 errors across 15 files) |
| Django System Check | `LOCKIN_TEST_USE_SQLITE=1 .venv/bin/python manage.py check --settings=config.settings.test` | **PASS** (0 issues) |
| Backend Pytest | `LOCKIN_TEST_USE_SQLITE=1 .venv/bin/pytest apps/public_site/tests/test_agent_readiness.py apps/public_site/tests/test_public_site.py --no-cov` | **PASS** (28 passed, 0 failed) |
| Public Knowledge Check | `node scripts/build-public-knowledge.mjs --check` | **PASS** (132 canonical pages; 52 published answers; 8 withheld drafts) |
| Frontend Unit & Edge Tests | `node --test tests/webmcp.test.js tests/public-search.test.js tests/production-edge.test.js` | **PASS** (17 passed, 0 failed) |
| Frontend Lint | `pnpm lint` (`eslint --max-warnings 0`) | **PASS** (0 errors, 0 warnings) |
| Frontend Typecheck | `pnpm typecheck` (`tsc` phase0 + worker) | **PASS** (0 errors) |
| Frontend Production Build | `pnpm build` (Vite + Workbox PWA) | **PASS** |
| Frontend Bundle Budget | `pnpm check:bundle` | **PASS** (within all JS, CSS, and Workbox precache budgets) |

---

## 10. Remaining Manual Owner Configuration (Cloudflare & DNS)

No production DNS or Cloudflare settings were mutated automatically. When ready to promote `0.1.7` to production, the owner may optionally apply:

1. **DNS for AI Discovery (DNS-AID) `SVCB` Record** (in Cloudflare DNS for `lockin.ly`):
   - Type: `SVCB`
   - Name: `_mcp._https.lockin.ly` (or `_agents.lockin.ly`)
   - Priority: `1`
   - Target: `lockin.ly.`
   - Value / Params: `alpn="h2,h3"` (pointing clients to `https://lockin.ly/.well-known/mcp/server-card.json` and `https://lockin.ly/mcp`)
2. **Cloudflare Cache Rules:**
   - Ensure Cloudflare does **not** override or strip `Vary: Accept` on HTML/Markdown routes (on Cloudflare Free, HTML is not cached by default unless a "Cache Everything" rule is enabled; if Cache Everything is ever enabled, bypass cache when `Accept` contains `text/markdown`).
   - Do **not** enable Cloudflare's generic HTML-to-Markdown edge rewrite on top of Lock-in's origin negotiation unless you intend to replace the custom bilingual YAML front matter.
3. **Staging Scanner Validation:**
   - Deploy `feat/0.1.7-ai-agent-readiness` to staging and test with `curl` against `https://staging.lockin.ly` using staging credentials, then run `https://isitagentready.com/lockin.ly` after owner-approved production release.

---

## 11. Deployment & Rollback Instructions

### Staging Deployment
1. Review and merge `feat/0.1.7-ai-agent-readiness` into `0.1.7` via Pull Request.
2. Deploy the `0.1.7` staging image via the existing staging workflow (no database migrations or new env vars are required).
3. Smoke-test on staging:
   - `curl -sI -H "Accept: text/markdown" https://staging.lockin.ly/`
   - `curl -s https://staging.lockin.ly/.well-known/api-catalog | jq .`
   - `curl -s https://staging.lockin.ly/.well-known/ai-catalog.json | jq .`
   - `curl -s https://staging.lockin.ly/.well-known/agent-skills/index.json | jq .`
   - `curl -s https://staging.lockin.ly/.well-known/mcp/server-card.json | jq .`
   - `curl -s "https://staging.lockin.ly/.well-known/search?q=Active+Study"`
   - `curl -s -X POST https://staging.lockin.ly/mcp -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | jq .`

### Rollback
- Because this implementation introduces **zero database migrations**, **zero schema changes**, and **zero new dependencies**, rollback is a clean `git revert` of the feature commit(s) and redeploying the previous `0.1.7` image. Existing SEO (`robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt`), authentication, subscriptions, and PWA flows remain fully backward-compatible.
