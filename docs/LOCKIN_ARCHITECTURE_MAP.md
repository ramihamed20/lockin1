# Lock-in 0.1.7 — Complete System Architecture Map

- **Branch:** `0.1.7`
- **Architecture Style:** Modular Monolith (Django 5.2 + DRF 3.18 + PostgreSQL 18.4 + React/Vite/PWA SPA + Nginx Edge + Cloudflare R2 Object Storage)
- **Explicit Guardrails Preserved:** No Redis, Celery, WebSockets, or microservices introduced without demonstrated scaling thresholds.

---

## 1. High-Level Topology & Request Flow

```mermaid
flowchart LR
    U["Student / Operator Browser (Desktop, iOS/iPadOS, Android PWA)"] --> CF["Cloudflare Edge (TLS 1.3, DNS, DDoS)"]
    CF --> NGX["Nginx Edge (frontend/nginx/default.conf, 256m)"]
    NGX -->|"Static /assets/* (immutable)"| DIST["Vite SPA dist/ + Workbox SW"]
    NGX -->|"/api/* (buffered JSON, keepalive)"| GUN["Gunicorn gthread (3w x 8t = 24 threads, 1536m)"]
    NGX -->|"/api/v1/files/* (unbuffered, 300s)"| GUN
    GUN --> PG["PostgreSQL 18.4 (1g, CONN_MAX_AGE=60)"]
    GUN --> CACHE["Local 4 GiB LRU Object Cache (SHA-256 verified)"]
    CACHE -->|"Cache miss / background fill"| R2["Cloudflare R2 Private S3 Bucket"]
    GUN -->|"Sync AI calls (P0 risk)"| GAI["Google AI Free Tier / CF Workers AI"]
    SCHED["operations-scheduler (1 single-threaded container, 512m)"] --> PG
    SCHED -->|"Async written exams, SMTP, WebPush"| EXT["SMTP / FCM / APNs / CF Workers AI"]
    SCAN["file-scan-worker (profile: file-scanning)"] --> CLAM["ClamAV (zINSTREAM, 4g)"]
```

---

## 2. Backend Modular Monolith (45 Django Apps by Domain)

| Domain Layer | Django Apps (`backend/apps/`) | Ownership & Key Models / Services |
|---|---|---|
| **Identity & Access** | `accounts`, `admin_control`, `administration`, `audit`, `system_configuration` | `User`, `AccountSession`, `OAuthFlow`, `QrLoginChallenge`, `PasskeyCredential`, `AccountSecurityEvent`, `AccountEmailDelivery`, immutable `AuditRecord`, capability-gated RBAC (`HasOperationalCapability`) |
| **Education & Content** | `education`, `content`, `knowledge`, `files`, `discovery`, `telegram_content` | `CatalogSubject`, `CatalogDocument`, `LearningObject`, `LearningObjectVersion`, `PracticeSet`/`PracticeSlide`, `CanonicalConcept`, `ContentAnchor`, `ManagedFile` (R2 + ClamAV + `object_cache`) |
| **Learning & Assessment** | `questions`, `assessments`, `review`, `study_plans`, `focus`, `class_schedule`, `progress`, `offline` | `Question`/`QuestionVersion`, `WrittenQuestion`/`WrittenAttempt`/`WrittenExamSession`, `Attempt`, `ReviewItem`/`MistakeEvent`/`WeeklyRecallSession`, Study Plan v3 (`scheduler_v3.py`, `workload_v3.py`, `mastery_v3.py`), `FocusSession`/Lock-in Teams, Ed25519 Offline Leases |
| **Intelligence & AI** | `intelligence`, `public_site` | `LearningEvent`, `LearningOutboxEvent`, `LearnerConceptState`, `RecoveryBundle`, `DecisionEngine`, `AIModelRegistry`, `AIQuotaLedger`, `AIResponseCache`, `AIGatewayAuditLog`, Public MCP Server (`/mcp`, 8 read-only tools) |
| **Commerce & Finance** | `product_catalog`, `subscriptions`, `entitlements`, `payments`, `wallet2`, `invoices`, `refunds`, `commerce_integrations`, `provider_integrations`, `cosmetics` | `PlanVersion`, `Subscription`, `EntitlementGrant`, `FreeAccessPolicy`, `Wallet` (millimes ledger), `TransferTopup` (Libyana ECDSA gateway), `ManualPayment` (Telegram operator actions), `Refund`, `Invoice` |
| **Engagement & Ops** | `xp`, `streaks`, `achievements`, `rankings`, `biweekly`, `motivation_integrations`, `community`, `feedback`, `moderation`, `notifications`, `analytics`, `reporting`, `operational_actions`, `operations_integrations` | `XpTransaction`, `StreakState`/`StreakActivity`, `LeaderboardSnapshot`, `BiweeklySnapshot`, `Notification`/`WebPushSubscription`, `AnalyticsFact`/`DailyMetric`, `ScheduledJobState` (`run_operations_scheduler.py`) |

---

## 3. Frontend Architecture (`frontend/src/`)

- **Entry & Shell Boundary (`main.jsx` -> `App.jsx` -> lazy `AuthenticatedApp.jsx`):**
  - Public/unauthenticated routes load only `App.jsx` + public CSS (`179.6 KiB` entry CSS, `278.7 KiB` entry JS, `1.29 MiB` Workbox precache).
  - Authenticated shell (`AuthenticatedApp.jsx`) lazy-loads 45+ routes, `NavigationDataProvider`, `SubscriptionSessionContext`, and authenticated `@layer system` stylesheets.
- **API & Data Layer (`src/api/client.js`, `src/hooks/useAsyncData.js`):**
  - Cookie-session auth with automatic CSRF header injection & 403 CSRF retry, `combineSignals` timeout/cancellation, and offline read timeout shortening.
  - **Gap identified:** `useAsyncData` ignores `deps` when `cacheKey` is set; ~30+ page loaders ignore the `signal` argument; `Search.jsx` lacks debouncing and cancellation.
- **Focus / PDF / Active Study Workspace (`src/workspace/catalog/`, `src/pages/CatalogFocusWorkspace.jsx`):**
  - `WorkspaceKeepAlive.jsx` retains up to 4 panes (capped at 2 on constrained legacy Apple devices via `isConstrainedAppleDevice()`).
  - `ContinuousA4Pdf.jsx` uses PDF.js with `{ disableAutoFetch: true, disableStream: false, rangeChunkSize: 262144 }`, double-buffered canvases, GPU canvas zeroing on unmount/hide, and `LiveAnnotationCanvas` / `TransientInkCanvas`.
  - `catalogServerSync.js` performs three-way revision reconciliation against `/api/v1/catalog/workspaces/` and `/api/v1/focus/annotations/`.
  - **Architectural Debt:** `CatalogFocusWorkspace.jsx` is a 7,348-line mega-component with 242 hooks; `ContinuousA4Pdf` is not `React.memo`-wrapped, so toolbar/draft state edits re-render the entire PDF stage.
- **Offline & PWA (`src/service-worker.js`, `src/offline/`):**
  - Workbox SW caches immutable hashed assets and explicitly bypasses `/api/` and `Range` requests.
  - Per-user IndexedDB (`lock-in-offline-v1-<userId>`) stores profile, signed Ed25519 lease, manifest, question bundles, and pending mutation queue (`queue.js`); per-user Cache Storage (`lock-in-private-offline-v1-<userId>`) stores downloaded PDF `Response`s.

---

## 4. End-to-End Critical Data Flows

### 4.1 Paid PDF Open & Range Streaming
`Student clicks sheet` -> `ContinuousA4Pdf` opens PDF.js with `rangeChunkSize: 262144` -> `Nginx /api/v1/files/<id>/view (proxy_buffering off)` -> `Gunicorn gthread` -> `ManagedFileDeliveryView.get()` checks session + `can_access_managed_file()` + `content.premium`/Free Access + `scan_status` (5–8 DB queries per Range request) -> `connection.close()` -> `object_cache.py` serves local SHA-256-verified slice (or ranged S3 `GET` + async fill) -> `StreamingHttpResponse` (`206 Partial Content`, `Cache-Control: private, no-store`).
- **Bottleneck:** Gunicorn thread remains pinned for the entire client transfer (`300s` timeout). **Proposed evolution:** Nginx `X-Accel-Redirect` to `object_cache` on hit + short-lived signed R2 URL on miss.

### 4.2 Written Practice vs Written Exam AI Grading
- **Written Exam (Strong):** Student submits -> `local_grade()` deterministic triage -> `WrittenExamSession` queued -> `operations-scheduler` (`written_exams` job, `BATCH_SIZE=3`) calls Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`) with `UNSAFE_TO_FORWARD` filter + exact substring evidence validation + daily neuron budget (`9000` neurons/day).
- **Single-Question Written Practice (Flawed — P0):** `WrittenAnswerView.post` (`written_views.py:519`) runs `classify()` synchronously inside the HTTP worker (up to 57s block; if Gunicorn kills worker, `WrittenAttempt` stays permanently stuck in `status="processing"`). **Proposed evolution:** Move to async lease/reaper queue identical to `WrittenExamSession`.

### 4.3 Financial Top-Up & Subscription Purchase (`wallet2`)
`Libyana SMS/Gateway` -> ECDSA P-256 signature + 5-min replay window + `pg_advisory_xact_lock` -> `TransferTopup` (millimes) -> `Wallet` ledger entry + `assert_wallet_reconciled()` -> `wallet2/checkout.py` locks `SubscriptionAccount -> Subscription -> Wallet` -> atomic debit + `Subscription` activation + `EntitlementGrant` sync.

---

## 5. Current vs Proposed Architecture Summary

| Subsystem | Current 0.1.7 State | Proposed Target Evolution | Trigger / Gate |
|---|---|---|---|
| **Private File Delivery** | Django `StreamingHttpResponse` pins Gunicorn threads | Nginx `X-Accel-Redirect` (cache hit) + short-lived signed R2 URL (miss) | Before >300 concurrent users |
| **Background Scheduler** | 1 serial `operations-scheduler` container for 18 jobs | 2 containers (`--only` fast-lane vs batch-lane) + async campaign outbox | Immediate (0 new infra) |
| **DB Connection Pooling** | Direct `CONN_MAX_AGE=60` per Gunicorn thread | PgBouncer (transaction pooling) + `CONN_MAX_AGE=0` | Before 2nd backend replica or `max_connections=40` |
| **Shared App Cache** | Unconfigured (`LocMemCache` per Gunicorn worker) | PostgreSQL `DatabaseCache` for config/cooldowns; Redis only at >1,000 CCU | Immediate (`DatabaseCache`) / >1k CCU (Redis) |
| **Spaced Repetition** | 4 disconnected engines + `HIDDEN` black hole | Unified FSRS-5 `(S, D)` state + active/due `HIDDEN` resurfacing | Owner product approval |
| **Observability** | Stdout JSON without tracebacks; no slow SQL logs | Redacted tracebacks in JSON logs + async error reporter + PG `log_min_duration_statement=500` + `pg_stat_statements` | Immediate (staging -> prod) |
