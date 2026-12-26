# Lock-in Unified Quality Gate Report — 0.1.7

- **Generated:** `2026-12-26T12:46:40.903042+00:00`
- **Git SHA:** `39e5245`
- **Overall Score:** **100.0/100**
- **Gate Status:** **PASS**
- **Duration:** `225.2s`

## Category Scores

| Category | Score | Status | Passed | Failed | Warned | Skipped/Unsupported |
|---|---:|---|---:|---:|---:|---:|
| Security | 100.0 | PASS | 5 | 0 | 0 | 0 |
| Testing And Api | 100.0 | PASS | 4 | 0 | 0 | 0 |
| Performance | 100.0 | PASS | 1 | 0 | 0 | 0 |
| Accessibility | 100.0 | PASS | 1 | 0 | 0 | 0 |
| Pwa | 100.0 | PASS | 1 | 0 | 0 | 0 |
| Seo | 100.0 | PASS | 1 | 0 | 0 | 0 |
| Ai Agent Readiness | 100.0 | PASS | 1 | 0 | 0 | 0 |

## Detailed Checks

| ID | Category | Check | Status | Severity | Blocking | Evidence |
|---|---|---|---|---|---|---|
| `sec-workflow-supply-chain` | security | GitHub Actions SHA pinning & least-privilege permissions | PASS | P0 | Yes | OK |
| `sec-admission-policy` | security | Private security admission policy | PASS | P1 | Yes | OK |
| `sec-local-gate` | security | Security local gate checks | PASS | P1 | Yes | OK |
| `be-ruff-lint` | testing_and_api | Backend Ruff lint (including flake8-bandit S rules) | PASS | P2 | Yes | All checks passed! |
| `be-django-check` | testing_and_api | Django system check | PASS | P1 | Yes | System check identified no issues (0 silenced). |
| `api-openapi-ratchet` | testing_and_api | OpenAPI schema regression ratchet (drf-spectacular) | PASS | P1 | Yes | {   "returncode": 0,   "unique_warnings": 0,   "unique_errors": 332,   "baseline_max_warnings": 0,   "baseline_max_errors": 332,   "passed": true } |
| `sec-ai-pytest-regression` | security | Backend security boundaries, public_site & AI Agent Readiness pytest | PASS | P0 | Yes | 42 passed in 169.98s (0:02:49) |
| `fe-eslint-a11y` | accessibility | Frontend ESLint + jsx-a11y (zero warnings) | PASS | P2 | Yes | 0 errors, 0 warnings |
| `fe-typecheck` | testing_and_api | Frontend TypeScript checks | PASS | P1 | Yes | tsc passed |
| `sec-pnpm-audit` | security | Frontend dependency audit (high/critical) | PASS | P0 | Yes | Dependency audit passed at --audit-level=high. |
| `perf-bundle-budget` | performance | Frontend JS/CSS gzip bundle budget | PASS | P2 | No | JS gzip=1,848,034 B (budget 1,900,000 B), CSS gzip=286,046 B (budget 320,000 B) |
| `pwa-manifest-sw` | pwa | PWA Web App Manifest & Service Worker build check | PASS | P2 | No | name='Lock-in Study Workspace', display='standalone', icons=3, maskable=True, sw_exists=True |
| `seo-public-files` | seo | Public SEO & discovery files present (robots.txt, sitemap.xml, llms.txt) | PASS | P2 | Yes | robots.txt=True, sitemap.xml=True, llms.txt=True |
| `ai-agent-readiness-artifacts` | ai_agent_readiness | Canonical AI Agent Readiness stack (Discovery, Search, Skills, MCP, WebMCP) | PASS | P2 | Yes | agent_discovery.py=True, agent_search.py=True, agent_skills.py=True, mcp_server.py=True, webmcp.js=True |
