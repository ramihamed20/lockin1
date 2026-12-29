# Lock-in 0.1.7 — PWA Audit

## 1. Verified Capabilities (`frontend/vite.config.js` & `frontend/dist/`)

| Capability | Status | Evidence |
|---|---|---|
| Web App Manifest (`manifest.webmanifest`) | **Pass** | Served with `application/manifest+json`, `expires -1`, `display: "standalone"` |
| Maskable & Standard Icons | **Pass** | `16/32/180/192/512` PNG + `512` maskable PNGs across themes (`gold`, `light`, `midnight`) in `frontend/public/icons/` |
| Service Worker & Workbox | **Pass** | `vite-plugin-pwa` 1.3.0 + `workbox-window` 7.4.1; `/service-worker.js` served with `expires epoch` & `Service-Worker-Allowed: /` |
| Offline Reading & Access Leases | **Pass** | Cryptographically signed Ed25519 offline leases (`apps/offline/`) with local IndexedDB ink/annotation persistence (verified in 1,110 frontend unit tests) |
| Web Push Notifications | **Pass** | `pywebpush` 2.5.0 backend + browser push opt-in flow (`docs/WEB_PUSH.md`) |
| Standalone Safe-Area & iOS/Android | **Requires physical QA** | Automated manifest/SW gate in `quality/scripts/run_quality_gate.py`; physical iOS/iPadOS/Android install & safe-area checks tracked in [`docs/BROWSER_COMPATIBILITY.md`](BROWSER_COMPATIBILITY.md) |

## 2. Automated Gate Check

`quality/scripts/run_quality_gate.py` validates built `manifest.webmanifest` (`name`, `display: standalone`, maskable icon presence) and `service-worker.js` existence on every full quality gate run.
