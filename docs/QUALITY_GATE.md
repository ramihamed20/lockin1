# Lock-in Quality Gate

The **Lock-in Quality Gate** is the permanent, automated validation and reporting architecture for `https://lockin.ly` (release `0.1.7+`). It integrates with Lock-in's existing CI, security, SEO, and performance workflows without duplicating heavy suites or inflating GitHub Actions costs.

## Architecture

```text
quality/
  config/
    gate-policy.json            # Blocking gates, warning budgets, scoring weights, ratchets
    browser-matrix.json         # Cross-browser, viewport, RTL/LTR, touch & offline matrix
  baselines/
    baseline-0.1.7.json         # Measured initial baseline (structured JSON)
    baseline-0.1.7.md           # Measured initial baseline (Markdown)
  schemas/
    quality-report.schema.json  # JSON Schema for unified reports
  scripts/
    run_quality_gate.py         # Unified gate runner (JSON + Markdown + HTML dashboard)
    check_openapi_schema.py     # drf-spectacular regression ratchet
    check_external_audits.py    # Safe read-only external audit collector
    generate_dashboard.py       # Private self-contained static HTML dashboard generator
  reports/
    latest-report.json          # Latest unified machine-readable report
    latest-report.md            # Latest human-readable report
    dashboard.html              # Private static HTML dashboard (uploaded as CI artifact)
```

## Enforcement Policy (`quality/config/gate-policy.json`)

### Release-Blocking Failures (`gate_status: fail`)
- Build failures (`vite build`, `manage.py check`, `makemigrations --check`)
- Lint or strict typecheck failures (`ruff`, `mypy --strict`, `eslint --max-warnings 0`, `tsc`)
- Unit, integration, or security boundary test failures (`pytest`, `node:test`, `scripts/security/*`)
- Workflow supply-chain violations (unpinned GitHub Actions, missing `persist-credentials: false`, overly broad top-level permissions)
- High/Critical dependency vulnerabilities (`pnpm audit --audit-level=high`, `pip-audit --strict` with time-bounded documented exceptions only)
- New OpenAPI `drf-spectacular` schema warnings or errors exceeding the approved baseline ratchet (`34` unique warnings, `332` unique errors)

### Advisory Warnings (`gate_status: warn`)
- Frontend JS/CSS gzip bundle budget warnings (`1.90 MB` JS gzip / `320 KB` CSS gzip)
- Optional web capabilities, experimental AI agent protocols, and minor SEO/a11y enhancements
- External scanner unavailability (rate limits or upstream outages — recorded explicitly as `unavailable`, never faked as `pass`)

## Modular GitHub Actions Workflows

| Workflow | Trigger | Purpose |
|---|---|---|
| `ci.yml` (`production-quality-gate`) | PR, `push: main`, manual | Full sharded PostgreSQL pytest (2,086+ tests), mypy, ruff, frontend build/test, Playwright, container & edge smoke |
| `lockin-security.yml` | PR (`main`, `0.1.7`), push (`main`, `0.1.7`), manual | Isolated PostgreSQL security boundary suite & route policy |
| `quality-fast.yml` | Path-filtered PR (`main`, `0.1.7`), manual | Fast (<3 min) workflow supply-chain check, OpenAPI ratchet, lint/a11y, pnpm audit, unified report + HTML dashboard artifact |
| `quality-full.yml` | Nightly (`02:30 UTC`) + manual | Full PostgreSQL security/AI regression gate, bundle/PWA checks, unified dashboard |
| `quality-external.yml` | Weekly (`Mon 03:00 UTC`) + manual | Low-frequency read-only external audit (DNS, TLS, MDN Observatory, HSTS Preload, `isitagentready.com`, optional PageSpeed Insights) |
| `secret-scan.yml` | PR, push | Secret scanning across commits |
| `seo-quality-engine.yml` / `seo-release-gate.yml` | PR / release | Editorial copy, SEO metadata, and Lighthouse preview |

## Local Usage

```bash
# Run the unified quality gate locally (requires local PostgreSQL 18 or pass --skip-pytest)
LOCKIN_PYTHON=/path/to/venv/bin/python python3 quality/scripts/run_quality_gate.py

# Run read-only external audit checks
python3 quality/scripts/check_external_audits.py quality/reports/external-audit.json
```
