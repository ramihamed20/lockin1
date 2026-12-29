# Lock-in 0.1.7 — Browser & Device Compatibility Matrix

Machine-readable matrix: [`quality/config/browser-matrix.json`](../quality/config/browser-matrix.json)

## 1. Automated Playwright Test Matrix

| Profile | Engine | Viewport | Direction / Locale | Theme | Touch / Network |
|---|---|---|---|---|---|
| `desktop-ltr-light` | Chromium | 1440×900 | LTR (`en-US`) | Light | Pointer / Normal |
| `desktop-rtl-dark` | Firefox | 1440×900 | RTL (`ar-LY`) | Dark | Pointer / Normal |
| `iphone-portrait-rtl` | WebKit | 390×844 | RTL (`ar-LY`) | Light | Touch / Mobile |
| `ipad-portrait-rtl` | WebKit | 820×1180 | RTL (`ar-LY`) | Light | Touch / Tablet |
| `ipad-landscape-ltr` | WebKit | 1180×820 | LTR (`en-US`) | Dark | Touch / Tablet |
| `android-mobile-slow-3g` | Chromium | 360×800 | RTL (`ar-LY`) | Light | Touch / Slow 3G |
| `pwa-standalone-offline` | Chromium | 390×844 | RTL (`ar-LY`) | Standalone | Offline mode |

## 2. Older iPad & iPadOS 15.x Compatibility Notes

- Playwright WebKit emulation validates layout, RTL geometry, touch targets, and script compatibility, **but does not prove compatibility with physical iPadOS 15.x hardware or Safari memory ceilings**.
- Known iPadOS 15.x areas requiring dedicated attention:
  - `pdfjs-dist` worker ES module loading (`.mjs` MIME type handled in Nginx) and canvas memory limits on multi-page PDFs.
  - Pinch-to-zoom, Apple Pencil pointer events, and split-view divider dragging.
  - Standalone PWA `viewport-fit=cover` safe-area insets.

## 3. Required Physical-Device Pre-Release Checklist

1. **Physical iPad (iPadOS 15.x Safari):** Open a multi-page PDF in Focus Workspace, test zoom/pan/pen/highlighter/eraser, verify no blank canvas or worker crash, test RTL/LTR switch.
2. **Physical iPhone (iOS 16+ Safari):** Add to Home Screen, verify standalone launch, safe-area padding, keyboard focus inside forms/quizzes, and Web Push opt-in.
3. **Mid-range Android Chrome:** Verify PWA install prompt, offline lease reading with Airplane Mode enabled, and reconnection sync.
