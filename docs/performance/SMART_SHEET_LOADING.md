# Lock-in — Smart Sheet Loading & Secure Local Cache Specification (3.0)

## 1. Purpose & User Experience

When a student clicks a sheet (from Materials, Subject Sheets, Edition Chooser, Dashboard Continue/Recent, or direct URL), Lock-in prepares the PDF cleanly before opening the reader:

- **Uncached sheet (cold open):**
  - The student remains on the sheet list/card (never navigated into a blank reader screen).
  - A slim (`3.5px`), theme-aware, RTL/LTR-native progress bar (`SmartSheetProgressBar`) renders directly beneath the clicked card/edition with `role="progressbar"`, `aria-valuemin="0"`, `aria-valuemax="100"`, live status text, real downloaded bytes/percentage, and a **Cancel** control.
  - Real byte progress updates smoothly every `140 ms` (120–180 ms window). When `Content-Length` is missing/0 or `Content-Encoding` is compressed (non-`identity`), the bar switches automatically to **indeterminate** mode (`aria-valuenow` omitted) — progress is **never** faked with timers.
  - Once verified and atomically saved, the reader opens automatically and hands off staged `Uint8Array` bytes directly to PDF.js (`coldPdfRequestCount === 1`, zero duplicate download).
- **Cached sheet (warm reopen):**
  - Verifies authorization & version checksum first, then stages verified local bytes and opens immediately without showing a download progress bar (`warmPdfRequestCount === 0`, `warmPdfWireKiB === 0`).
- **Direct URL / Bookmark / Reload entry:**
  - Handled by `frontend/src/workspace/catalog/SmartPreparedPdf.jsx` wrapping `<ContinuousA4Pdf />` inside `CatalogFocusWorkspace.jsx`.
  - On warm cache hit, skips the preparation card completely. On cold direct URL, renders a compact centered preparation card with the same `SmartSheetProgressBar` + Cancel/Retry/Open-without-saving controls.
- **Double-click & Sheet-switch race safety:**
  - Rapid duplicate clicks on the same sheet coalesce onto a single active promise (`activeTasks`).
  - Clicking Sheet B while Sheet A is downloading cancels Sheet A and advances `activeForegroundIntentId`, guaranteeing a cancelled or superseded sheet can **never** auto-open.

---

## 2. Explicit Finite State Machine

Implemented in `frontend/src/offline/smartSheetLoader.js` (`SMART_SHEET_STATES`):

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> checking_access: User clicks sheet
    checking_access --> access_denied: 401/403 or locked or expired offline lease
    checking_access --> cached: Verified local cache hit (matching checksum)
    checking_access --> downloading: Cache miss or version mismatch
    checking_access --> ready: Online-only policy or text-only sheet
    cached --> ready: Stage Uint8Array & auto-open
    downloading --> paused: Tab/network pause
    downloading --> interrupted: Stall timeout / connection drop (resume buffer kept)
    downloading --> cancelled: User clicked Cancel or switched sheet
    downloading --> verifying: Transfer complete
    verifying --> failed: Missing %PDF- signature or SHA-256 mismatch
    verifying --> saving: Valid PDF verified
    saving --> storage_unavailable: QuotaExceeded / Private mode / Cache API unavailable
    saving --> ready: Atomic Cache + IDB commit complete
    storage_unavailable --> ready: User chooses "Open without saving" (stream fallback)
    interrupted --> downloading: Retry (Range + If-Range resume)
    failed --> checking_access: Retry
    cancelled --> idle
```

| State | Progress Bar | Controls Shown | Reader Opens? |
| --- | --- | --- | --- |
| `idle` | Hidden | None | — |
| `checking_access` | Indeterminate | Cancel | No |
| `downloading` | Real `%` (or indeterminate if unknown length/compressed) | Cancel | No |
| `verifying` | 100% / pulse | Cancel | No |
| `saving` | 100% / pulse | Cancel | No |
| `cached` → `ready` | Skipped on warm hit | None | **Yes (instant)** |
| `paused` / `interrupted` | Preserved bytes | Retry, Cancel | No |
| `cancelled` | Cleared | None | **Never** |
| `access_denied` | Error status | Dismiss | **Never** |
| `storage_unavailable` | Warning status | **Open without saving**, Retry | Only if user opts into stream fallback |
| `failed` | Error status | Retry, Open without saving | No |

---

## 3. HTTP Transfer, Resume & Version Invalidation Contract

### Backend (`backend/apps/files/views.py`)
- `ManagedFileView` emits a strong versioned `ETag` (`"{file.id}:{sha256[:16]}"`) on every delivered file while strictly preserving `Cache-Control: private, no-store` on protected PDFs (verified in `backend/apps/files/tests/test_delivery_cache.py`).
- Enforces RFC 9110 `If-Range`:
  - Matching `If-Range` + valid `Range: bytes=start-` → returns `HTTP 206 Partial Content` with exact `Content-Range`.
  - Mismatched `If-Range` (e.g., admin replaced the PDF) → ignores `Range` and returns `HTTP 200 OK` with the complete new file from byte 0.

### Frontend (`frontend/src/offline/smartSheetLoader.js`)
- Uses `fetch(pdfUrl, { credentials: "include", cache: "no-store", priority: "high", headers, signal })`.
- Pauses background offline downloads for the same URL via `prioritizePdfRead(pdfUrl)`.
- On transient failure after partial download (capped at `SMART_SHEET_RESUME_MAX_BYTES = 64 MiB` in memory and fenced to the current login session), retries with `Range: bytes=<received>-` and `If-Range: <etag>`.
- If the server returns `200 OK` (version changed or non-range fallback), resets the buffer cleanly to byte 0 and validates the full new response.
- If the server returns `206` with an invalid or mismatched `Content-Range` start offset, aborts the corrupt partial and restarts cleanly from byte 0.

---

## 4. Storage Architecture, Quota & Eviction (`frontend/src/offline/smartSheetCache.js`)

- **Account-Scoped Isolation:**
  - Binary PDFs stored in private per-user Cache Storage (`lock-in-private-offline-v1-${userId}`) using origin-qualified synthetic keys (`/__lockin_offline__/smart-sheet/${encodeURIComponent(itemId)}/${encodeURIComponent(versionKey)}`), aligned 100% with `frontend/src/offline/downloads.js` (`offlineDownloadStats`, `belongsToItem`, `removeOfflineItem`, `clearOfflineDownloads`).
  - Metadata records stored in the account's own IndexedDB (`download:smart:*`) with `item_id`, `kind: "smart_sheet"`, `download_url`, `checksum` (version suffix), `sha256` (real hex digest), `etag`, `size_bytes`, `last_accessed_at`, and `access_allowed`.
- **Dynamic Storage Budget:**
  - Ceiling: `min(200 MiB, 20% of navigator.storage.estimate().quota)` while enforcing at least **`50 MiB` free headroom**.
  - When `navigator.storage.estimate()` is unavailable (e.g., older Safari/WebKit), falls back conservatively to `64 MiB` ceiling.
- **LRU Eviction & Active Sheet Pinning:**
  - Evicts only oldest `smart_sheet` records by `last_accessed_at` — **never** evicts explicit user offline downloads, annotations, notes, bookmarks, or study progress.
  - Open sheets (including every mounted Split Screen pane) are pinned via `pinActiveSheet(userId, id)` so the currently open sheet can never be evicted while being read.
- **Atomic Integrity & Verification:**
  - Verifies `%PDF-` header signature and full SHA-256 digest (`crypto.subtle.digest("SHA-256", bytes)`) when `expectedChecksum` is present.
  - Writes Cache Storage entry first, then IndexedDB metadata via `mutateOfflineCache` lock; rolls back the Cache entry if metadata persistence fails.
- **Settings Management (`frontend/src/offline/OfflineSettings.jsx`):**
  - Displays cached sheet count, used size vs. budget, per-sheet removal, and **"Clear cached sheets only"** (`clearSmartSheetCacheOnly`) which frees PDF storage without deleting annotations, notes, progress, or explicit offline packages.

---

## 5. Security, Privacy & CSP Compliance

| Invariant | Implementation & Verification |
| --- | --- |
| **Authorization before download & before warm open** | Online opens always verify `/api/v1/catalog/documents/...` first; `401`/`403`/locked marks cached access revoked (`setStoredPdfAccess(..., false)`) and enters `access_denied`. Offline opens require a valid signed offline lease (`offlineAccessStatus`). |
| **Online-only policy respect** | When `onlineOnly` / `online_only` is true, Smart Sheet Loading never writes the PDF to local cache and streams cleanly online. |
| **Logout & Account-Switch Isolation** | `invalidateOfflineSession()` triggers `onOfflineSessionInvalidated` → aborts all in-flight transfers, clears in-memory resume buffers, clears staged bytes, and `forgetOfflineUser()` purges the account's private Cache Storage + IDB metadata. |
| **No Service Worker precaching of protected PDFs** | Workbox precache strictly excludes `/api/v1/files/*`; protected responses keep `Cache-Control: private, no-store`. |
| **CSP `connect-src 'self'` compliance** | Staged and cached PDFs are passed to PDF.js as `Uint8Array` (`{ data: bytes }`), never `blob:` URLs. |
| **Safari / Private Browsing Fallback** | When Cache API / IDB throws `QuotaExceededError` or is unavailable, transitions cleanly to `storage_unavailable` with an explicit **"Open without saving"** streaming fallback. |

---

## 6. Split Screen Queueing

When Split Screen opens multiple panes simultaneously:
- `SmartPreparedPdf` routes inactive panes through `enqueueSplitSheetLoad(options, { priority: 2 })` while the active pane gets immediate priority (`priority: 1`).
- Concurrency is capped by `AdaptivePerformance` (`1` on `constrained`/`balanced`, `2` on `capable`), preventing competing multi-megabyte transfers from starving the active study pane on slow mobile networks.
