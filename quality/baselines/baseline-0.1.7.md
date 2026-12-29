# Lock-in 0.1.7 — Initial Baseline Audit

Captured: `2026-12-26T01:53:00Z` | Base Commit: `6d96310` (`0.1.7`)

## 1. Repository & Dependencies

| Metric | Baseline Value |
|---|---|
| Working tree size (excluding `.git`) | 89 MB |
| Git pack size | 50.75 MiB |
| Backend Django apps | 44 |
| GitHub Actions workflows | 18 |
| Backend direct dependencies | 16 runtime + 9 dev |
| Frontend direct dependencies | 10 runtime + 16 dev (37 prod audited) |

## 2. Frontend Bundle Size (`frontend/dist/`)

| Asset Group | Files | Raw Size | Gzip Size | Largest Asset |
|---|---:|---:|---:|---|
| JavaScript (`.js`, `.mjs`) | 241 | 5,760,069 B (5.49 MiB) | 1,788,527 B (1.71 MiB) | `assets/pdf.worker.min-DxxsGxwF.mjs` (1.26 MiB) |
| CSS (`.css`) | 61 | 1,502,354 B (1.43 MiB) | 289,625 B (283 KiB) | `assets/index-5LfqywRt.css` (258 KiB) |
| Total `dist/` | — | 13,846,462 B (13.21 MiB) | — | — |

## 3. Existing Tests & Static Analysis

| Check | Result | Evidence |
|---|---|---|
| Frontend `pnpm test` (`node:test`) | PASS | 1,110 passed, 0 failed (14.17s) |
| Frontend `eslint --max-warnings 0` | PASS | 0 errors, 0 warnings |
| Frontend `tsc` (`phase0` + `worker`) | PASS | 0 errors |
| Backend `pytest` core collected | 2,086 tests | `apps/public_site/tests/`: 20/20 passed on PostgreSQL 18 |
| Backend `ruff check` & `format` | PASS | 0 issues |
| Backend `mypy --strict` | PASS | 0 issues across 825 source files |
| `pip-audit` | PASS (scoped) | Documented exception `CVE-2026-137940` (`pillow==13.0.0`, expires `2027-01-25`, issue #183) |
| `pnpm audit --audit-level=high` | PASS | 0 high/critical vulnerabilities |
| `scripts/security/test_admission.py` | PASS | 7/7 passed |
| `scripts/security/test_local_gate.py` | PASS | 4/4 passed |
| `scripts/security/test_delivery.py` | **FAIL** | 27 unpinned GitHub Actions refs, 9 missing `persist-credentials: false`, 1 top-level `contents: write` |
| `.github/workflows/lockin-security.yml` | **DEFECT** | Trigger pinned to stale branch `0.1.6` instead of `0.1.7` / `pull_request` |

## 4. Backend OpenAPI Schema (`drf-spectacular`)

- Unique Warnings: **34** (enum & `operationId` collisions)
- Unique Errors: **332** (1,515 total — `APIView` subclasses without explicit `serializer_class` / `@extend_schema`)

## 5. Local PostgreSQL 18 API Latency & DB Queries

| Route | HTTP | Duration (ms) | SQL Queries |
|---|---:|---:|---:|
| `/home/` (cold) | 200 | 1,102.65 | 3 |
| `/en/home/` (warm) | 200 | 6.54 | 2 |
| `/pricing/` | 200 | 35.15 | 6 |
| `/universities/` | 200 | 12.97 | 3 |
| `/llms.txt` | 200 | 39.34 | 2 |
| `/llms-full.txt` | 200 | 38.29 | 2 |
| `/api/v1/health/live` | 200 | 0.88 | 0 |
| `/api/v1/health/ready` | 200 | 1.76 | 1 |
| `/api/v1/auth/session` (anon) | 403 | 3.77 | 0 |

## 6. Live External Standards, Security & AI Agent Readiness (`https://lockin.ly`)

| Service / Standard | Baseline Result | Notes |
|---|---|---|
| **MDN HTTP Observatory v2** | **A+ (140/100)** | 12/12 tests passed, 0 failed |
| **TLS** | **TLS 1.3** (`TLS_AES_256_GCM_SHA384`) | Google Trust Services WE1, expires `2027-01-28`, SANs `lockin.ly`, `*.lockin.ly` |
| **IPv4 / IPv6** | **Pass** | Both A & AAAA records active via Cloudflare |
| **HSTS** | `max-age=31536000` | Not preloaded (`hstspreload.org`: `unknown`; `includeSubDomains` intentionally deferred) |
| **SPF** | **Pass** | `v=spf1 include:_spf.mx.cloudflare.net ~all` |
| **DMARC / CAA / DNSSEC / MTA-STS / TLS-RPT** | **Missing** | Requires manual Cloudflare DNS configuration |
| **RFC 9116 `/.well-known/security.txt`** | **404 (Missing)** | Remediated in this PR |
| **`isitagentready.com`** | **Level 2 (`Bot-Aware`)** | 4 pass (`robotsTxt`, `sitemap`, `robotsTxtAiRules`, `contentSignals`), 14 fail |
| **Google PageSpeed Insights API** | **Unavailable (HTTP 429)** | Unauthenticated shared quota exceeded; requires `PAGESPEED_API_KEY` |
| **W3C Nu HTML Validator** | **Unavailable** | Upstream maintenance outage reported by `validator.w3.org` |

## 7. Existing GitHub Actions Execution Time

- `production-quality-gate` (`ci.yml`): **10m 22s** (622s, passing run `#51855573738`)
- `secret-scan.yml`: **37s**
- `public-search-diagnostic.yml`: **29s**
