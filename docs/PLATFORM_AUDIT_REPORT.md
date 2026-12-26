# Lock-in 0.1.7 — Comprehensive Platform Audit Report

**Target Release:** `0.1.7` | **Platform:** `https://lockin.ly` | **Audit Date:** `2026-12-26`

> Prior deep-dive audits remain preserved in [`docs/SECURITY_AUDIT.md`](SECURITY_AUDIT.md) and [`docs/PERFORMANCE_AUDIT.md`](PERFORMANCE_AUDIT.md). This report consolidates the 0.1.7 baseline, verified defects fixed, new automated gates, and remaining manual infrastructure actions.

## 1. Executive Summary

Lock-in already had strong engineering foundations on `0.1.7` — **MDN HTTP Observatory A+ (140/100)**, **TLS 1.3**, **1,110 passing frontend unit tests**, **2,086+ backend pytest cases**, **strict mypy across 825 Python files**, and **zero-warning ESLint + `jsx-a11y`**.

This audit identified and remediated **4 high-impact gaps**:
1. **CI Supply-Chain Security (P0/P1 — Fixed):** `scripts/security/test_delivery.py` was failing due to **27 unpinned GitHub Actions references** across 9 workflows, **9 `actions/checkout` steps missing `persist-credentials: false`**, and **1 workflow with top-level `contents: write`**. All workflows are now SHA-pinned and least-privilege (`test_delivery.py`: 3/3 PASS).
2. **Stale Security Boundary CI Trigger (P1 — Fixed):** `.github/workflows/lockin-security.yml` only ran on `push: branches: ['0.1.6']`. It now runs on `pull_request` and `push` for `0.1.7` and `main` with concurrency control.
3. **Missing RFC 9116 `/.well-known/security.txt` (P2 — Fixed):** Live site returned 404. Now served cleanly by Django `public_site` and proxied through all Nginx configs.
4. **AI Agent Readiness Level 2 -> Full Public Agent Stack (P2 — Implemented):** Upgraded from Level 2 (`Bot-Aware`, 4/18 checks) by implementing Markdown for Agents (`Accept: text/markdown`), RFC 8288 `Link` headers, RFC 9727 `/.well-known/api-catalog`, Search for Agents (`/api/v1/public/search`), Agent Skills index + SHA-256 `SKILL.md`, ARD `/.well-known/ai-catalog.json`, `auth.md`, read-only public MCP server (`/mcp` + `/.well-known/mcp/server-card.json`), and CSP-safe WebMCP (`/public-site/webmcp.js`).

## 2. Internal Testing Stack Coverage

| Capability | Primary Tool in Lock-in | Status |
|---|---|---|
| Backend unit & integration | `pytest` + `pytest-django` + `pytest-xdist` (PostgreSQL 18) | Integrated (2,086+ core + new security/AI suites) |
| Frontend unit & integration | `node:test` (`pnpm test`) | Integrated (1,110 passing) |
| End-to-end & cross-browser | Playwright (`@playwright/test` 1.58.2) | Integrated (`ci.yml` + `quality/config/browser-matrix.json`) |
| Accessibility | `eslint-plugin-jsx-a11y` + Playwright/Lighthouse checks | Integrated (`docs/ACCESSIBILITY_AUDIT.md`) |
| Performance & Bundle | `check-bundle.mjs` + Lighthouse CI (`scripts/seo/lighthouserc.json`) + `quality/scripts/run_quality_gate.py` | Integrated |
| Python static analysis & security | `ruff` (incl. `S` Bandit rules) + `mypy --strict` | Integrated (0 issues) |
| JS/TS static analysis | `eslint --max-warnings 0` + `tsc` | Integrated (0 issues) |
| Dependency audits | `pip-audit --strict` + `pnpm audit --audit-level=high` | Integrated |
| Secret scanning | `.github/workflows/secret-scan.yml` | Integrated |
| API Schema validation | `drf-spectacular` + `quality/scripts/check_openapi_schema.py` ratchet | Integrated |
| Workflow supply-chain | `scripts/security/test_delivery.py` | Integrated & passing |

## 3. External Services Evaluated Honestly

| Service | Automated Status | Result / Limitation |
|---|---|---|
| **MDN HTTP Observatory v2** | Automated (`quality-external.yml`) | **A+ (140/100)**, 12/12 passed |
| **HSTS Preload API** | Automated (`quality-external.yml`) | `unknown` (preload intentionally deferred until all subdomains verified) |
| **`isitagentready.com` API** | Automated (`quality-external.yml`) | Baseline Level 2 (`Bot-Aware`); re-scan after `0.1.7` deploys |
| **DNS / TLS Direct Probe** | Automated (`quality-external.yml`) | IPv4/IPv6 + TLS 1.3 + SPF pass; DMARC/CAA/DNSSEC/MTA-STS/DNS-AID pending manual Cloudflare DNS |
| **Google PageSpeed Insights v5** | Automated when `PAGESPEED_API_KEY` secret is set | HTTP 429 without API key; supported in `quality-external.yml` |
| **W3C Nu HTML Validator** | Upstream maintenance outage during audit | Recorded honestly; local HTML/template tests cover structure |
| **SSL Labs / SecurityHeaders / GTmetrix / WebPageTest / WAVE / PWABuilder** | Manual verification or API key required | No free unauthenticated CI API; documented for periodic manual review without scraping |

## 4. Remaining Risks & Manual Actions (Owner Approval Required)

1. **Cloudflare DNS Hardening:** Add DMARC (`_dmarc.lockin.ly`), CAA (`0 issue "pki.goog"` + Cloudflare CA), DNSSEC, MTA-STS, TLS-RPT, and DNS-AID (`_mcp._tcp.lockin.ly`).
2. **OpenAPI Historical Debt:** `drf-spectacular` has 34 unique warnings and 332 unique errors on legacy `APIView` subclasses. The new ratchet prevents any regression while teams incrementally add `@extend_schema`.
3. **Transitive `pillow==13.0.0` (`CVE-2026-137940`):** Time-bounded exception expires `2027-01-25` (issue `#183`); upgrade when upstream Pillow release ships.
4. **Physical Device QA:** See [`docs/BROWSER_COMPATIBILITY.md`](BROWSER_COMPATIBILITY.md) for physical iPadOS 15.x and iOS Safari verification steps.
