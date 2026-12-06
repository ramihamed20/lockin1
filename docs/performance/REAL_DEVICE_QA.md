# Lock-in — Real-Device Quality Assurance Matrix & Manual Staging Checklist

> **Honest Status:** Automated browser tests passed on **Google Chrome** and **Playwright WebKit 26.0 (`webkit-2248`)** on Linux, but **physical mobile hardware** (iPhone, iPad, physical Android phone) is not attached to this cloud VM. All physical-device rows below are explicitly marked **`NOT RUN`** and accompanied by the exact step-by-step manual QA checklist for Staging (`https://staging.lockin.ly`).

---

## 1. Device Validation Status

| Device / Runtime | Automated Lab / E2E | Physical Hardware | Status |
| --- | --- | --- | :---: |
| **Desktop Chrome** (`/usr/bin/google-chrome`) | Unit (`1,009/1,009`), Chrome E2E (`5/5`), Multi-size Smart Sheet bench (`2/10/30 MiB`), 5-cycle leak check, `50/100 MiB` fallback | Not attached | **PASS (Automated Chrome)** / **NOT RUN (Physical)** |
| **WebKit 26.0 (`webkit-2248`)** | WebKit E2E (`2/2 PASS` in `18.8s`), WebKit Smart Sheet bench (`2 MiB`: `0` warm PDF reqs, `4.26×` speedup) | Not attached | **PASS (Playwright WebKit)** / **NOT RUN (Physical Safari)** |
| **iPhone Safari** | — | Not attached | **NOT RUN** |
| **iPhone PWA Standalone Mode** | — | Not attached | **NOT RUN** |
| **iPadOS Safari (Touch / Pinch / Split Screen)** | — | Not attached | **NOT RUN** |
| **Low-End Android Chrome (2–3 GiB RAM, Slow 3G/4G)** | Pixel 5 4× CPU / 1.6 Mbps emulated (`PASS`) | Not attached | **NOT RUN (Physical)** |
| **Safari Private Browsing** | Unit-tested `storage_unavailable` fallback (`PASS`) | Not attached | **NOT RUN (Physical)** |

---

## 2. Exact Manual QA Checklist for Staging (`https://staging.lockin.ly`)

Execute each item on iPhone Safari, iPhone PWA Standalone, iPadOS, and Low-End Android Chrome using synthetic Staging test accounts:

1. **First Sheet Download (Cold Open):**
   - [ ] Tap an uncached sheet card/edition. Confirm you stay on the sheet page (no blank workspace).
   - [ ] Confirm slim `3.5px` progress bar appears directly below the clicked card with real increasing `%` (Arabic RTL and English LTR).
   - [ ] Confirm reader opens automatically when download + SHA-256 verification + save complete, and page 1 renders cleanly.
   - [ ] Confirm subtle `جاهز محليًا` / `Ready locally` badge appears when returning to the sheet list.
2. **Cached Reopening & Restarts:**
   - [ ] Reopen the same sheet: confirm no download bar flickers, opens `< 1s` desktop / `< 2s` mobile, restores last page/zoom/annotations, and shows **0** `/api/v1/files/*/view` requests in DevTools.
   - [ ] Close and relaunch the browser (and PWA standalone app), then reopen the cached sheet: confirm cached open still works without re-downloading.
3. **Cancel, Switch-Sheet, Interrupted Download & Reconnect:**
   - [ ] Tap an uncached sheet on slow network, tap **Cancel**: confirm you stay on the list and the sheet never auto-opens.
   - [ ] Tap Sheet A, then immediately tap Sheet B: confirm Sheet A is cancelled and only Sheet B opens.
   - [ ] Toggle Airplane Mode mid-download, then reconnect and tap **Retry**: confirm download resumes cleanly (`206` with `If-Range`) without restarting from 0%.
4. **Storage Management & Private Browsing:**
   - [ ] Open **Settings → Offline / Storage**: confirm cached sheet size & budget display accurately, delete one sheet, then tap **"Clear cached sheets only"** — verify annotations, notes, highlights, and study progress remain intact!
   - [ ] Open Staging in **Safari Private Browsing** (or low-storage device): confirm clean `storage_unavailable` message + **"Open without saving"** opens the PDF via direct streaming without crashing.
5. **Security & Entitlements:**
   - [ ] Expire/revoke test account subscription in Staging Admin -> tap a previously cached paid sheet -> confirm **`403` / `access_denied`** (cached PDF is NOT opened).
   - [ ] Log out of Account A and log into Account B -> confirm Account A's cached sheets are purged and inaccessible to Account B.
   - [ ] Disconnect network while signed in with valid offline lease -> confirm cached sheet opens offline; confirm expired lease blocks offline open.
6. **Large Scanned PDFs, Split Screen & Reader Tools:**
   - [ ] Open a large scanned PDF (`30–50+ MiB`): confirm constrained devices safely offer streaming fallback instead of crashing.
   - [ ] Open **Split Screen** with two sheets: confirm active pane loads first without starving UI.
   - [ ] Test pinch-to-zoom, pen, highlighter, notes, and annotation persistence across reopen.
