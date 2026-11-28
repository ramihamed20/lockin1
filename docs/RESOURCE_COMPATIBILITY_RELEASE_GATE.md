# Resource and compatibility release gate
One draft PR, one final release. Do not deploy or merge until all evidence is reviewed.
## Phase 1 — current branch
- Optional PWA cache failures must not hide successful network responses.
- Report total emitted JS/CSS, precache candidates and largest files; actual network transfer remains unmeasured.
- Cancel stale thumbnail jobs, explicitly release evicted thumbnail canvases, and serialize failed PDF transport teardown before fallback.
- Run CI and browser regression checks for these changes.
## Phase 2 — host baseline
Run `sh scripts/production/resource-baseline.sh` on the authorized VPS account. Collect idle and normal peak snapshots. Record CPU, available RAM, swap activity, PSI, OOM/restarts, disk/inodes and Docker usage separately for production and staging. Never prune volumes or backups automatically.
## Phase 3 — frontend and network
Measure cold/warm navigation, actual Workbox manifest and network bytes, opening a large representative PDF, paging, zoom, annotations, offline downloads, split views (2–4 documents), questions and exam submission. Inspect PDF range support and repeated requests. Compare on equivalent datasets, builds and throttled profiles. Preserve offline guarantees and private-file authorization; do not remove offline functionality to lower bytes. Measure browser memory and canvas allocation where supported. Test Safari/WebKit and Chromium, including real iPhone/iPad/Android where available; report simulator limitations.
## Phase 4 — API and database
Measure p50/p95/p99, payload bytes, query counts and connection use for real workflows. Inspect slow queries, N+1, indexes, lock waits and worker contention. Use sanitized staging data. Add regression tests to each fix. Do not cache private API responses across users; preserve exam integrity and entitlement checks.
## Phase 5 — load and endurance
Use the existing bench harness on a production-equivalent isolated machine with separate load generator. Include PDF streaming, study sessions, mixed questions and simultaneous answer submissions, with realistic think time. Increase from a small smoke level to 50/100/200/500 active users only while prior levels remain healthy. Never stress staging on the production VPS. Record p95/p99, throughput, errors, memory, CPU, disk/IO and DB connections; stop on resource exhaustion or unacceptable latency/error rates. Do not claim capacity without measured evidence.
## Phase 6 — release
Compare baseline and candidate on same workloads. All mandatory CI must pass; validate offline updates, private access, exam answer persistence, responsive layout and browser behavior. Require rollback plan, backups and verified restore procedure before any release. Keep PR draft until evidence is complete. Deploy to staging only with approval, then one unified production release after review.
