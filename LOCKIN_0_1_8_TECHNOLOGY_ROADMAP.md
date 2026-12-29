# Lock-in 0.1.8 — Modern Technology Evaluation & Performance Roadmap

Evaluated against Lock-in's verified production stack (`Django 5.2.20`, `PostgreSQL 18.4/18.7`, `React 18.3.1`, `Vite 6.4.6`, `Tailwind CSS 3.4.17`, `pdfjs-dist 6.3.289`, `Nginx`, `Cloudflare R2`).

---

## 1. Decision Matrix

| Technology | Verified Version & Maturity | Compatibility | Expected Benefit | Migration Effort & Maintenance | Risks / Trade-offs | Decision |
|---|---|---|---|---|---|---|
| **PostgreSQL 18 Tuning Candidate** (`compose.production.pg-tuning-candidate.yaml`) | PG `18.4+` Stable (already deployed) | 100% compatible with `postgres:18.4-alpine` | `-74.7%` PK index build time; accurate NVMe planner (`random_page_cost=1.1`, `effective_cache_size=512MB`) | Low (compose overlay) | Slight cold-write overhead on short bursts; needs 24h staging `pg_stat_statements` sign-off | **Pilot on Staging → Adopt** |
| **Django Native `psycopg[pool]`** | Django `5.2` + `psycopg 3.3.4` Stable | Requires `psycopg[pool]` extra + `CONN_MAX_AGE=0` | Eliminates per-request connection setup without PgBouncer container RAM | Low (`settings/base.py`) | Per-worker pools; **must not** be combined with PgBouncer | **Pilot in `0.1.8` Staging** |
| **Cloudflare R2 Direct Multipart Uploads (>10 MiB)** | R2 S3 API GA | Compatible with `STORAGE_BACKEND=s3` (`boto3`) | Removes 256 MB `/tmp` tmpfs pressure; enables resumable mobile uploads with progress/cancel | Medium (init/part/complete API + quarantine promotion + lifecycle rule) | Must preserve `ManagedFile` validation, quotas, and ClamAV quarantine before publication | **Adopt in `0.1.8`** |
| **Nginx `gzip_static on` for `/assets/`** | Standard Nginx core module | Immediate on existing `frontend/Dockerfile` + `default.conf` | Eliminates dynamic origin CPU compression for static JS/CSS; Cloudflare still serves Brotli at edge | Low (pre-gzip in Dockerfile + `gzip_static on` on `/assets/` only) | **Never** apply to `/api/` (BREACH guard) | **Adopt in `0.1.8`** |
| **i18n Feature-Namespace Chunk Splitting** | Custom Vite virtual module (`localeChunks`) | Compatible with `src/lib/i18n.js` single-source invariant | Splits `ar-*.js` (`290.1 KiB`) & `en-*.js` (`217.1 KiB`) into `core` + `admin`/`workspace`/`settings` namespaces (~40% smaller initial locale parse) | Medium (extend `localeChunks()` + route-enter loader + language-switch sync) | Must guarantee zero missing keys and instant language switching | **Adopt in `0.1.8`** |
| **Icon Barrel Splitting (`src/lib/icons.jsx`)** | `lucide-react@0.468.0` | Compatible with all routes | Trims `icons-*.js` (`38.28 kB` raw / `8.31 kB` gzip) by moving non-shell icons to route-local imports | Low–Medium | Requires keeping shell/nav icons in shared map | **Adopt in `0.1.8`** |
| **CSS `content-visibility: auto`** | Baseline 2025/2026 (Chrome, Edge, Firefox, Safari 18+) | Progressive enhancement (`@supports`) | Skips offscreen layout/paint on long lists | Low | Fixed `contain-intrinsic-size` estimate | **Adopted in `0.1.7`** |
| **Speculation Rules API** | Chromium `109+` (MPA only) | Public SSR/knowledge pages only (`/home/`, `/pricing/`, `/universities/`) | Near-instant public page transitions | Low (`<script type="speculationrules">`) | Not applicable to authenticated React SPA | **Pilot on Public Pages (`0.1.8`)** |
| **React Compiler** | `v1.0` Stable (Oct 2025) | React 18 via `react-compiler-runtime` + Babel | Automatic memoization across complex pages | High (Babel transform + full Rules-of-React purity audit) | Build slowdown on Vite 6 until Vite 8/Rolldown | **Defer to `0.1.8+` Experiment** |
| **Vite 8 + Rolldown** | Vite `8.0` / Rolldown `1.0` (2026) | Major bundler upgrade | 2–5× faster frontend CI builds (currently `12.7s`) | High (audit `vite-plugin-pwa`, `manualChunks`, virtual plugins) | Risk of chunk/PWA regressions | **Defer to `0.1.8+` Experiment** |
| **Tailwind CSS v4 (Oxide)** | `v4.0+` Stable | Major CSS toolchain upgrade | Faster CSS builds, smaller utility output | High (Lock-in CSS is primarily hand-authored stylesheets) | Lower ROI than route CSS splitting | **Defer to `0.1.8+` Experiment** |
| **Redis / Celery** | — | Violates Lock-in modular monolith guardrails | — | High operational & RAM burden on 3.8 GiB VPS | Unneeded at current scale; PG18 + request-scoped memoization suffices | **Reject** |
