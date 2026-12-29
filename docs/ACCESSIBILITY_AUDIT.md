# Lock-in 0.1.7 — Accessibility & Web Standards Audit (WCAG 2.2 AA)

## 1. Automated Verification

| Check | Result | Scope |
|---|---|---|
| `eslint-plugin-jsx-a11y` (`pnpm lint --max-warnings 0`) | **PASS (0 errors, 0 warnings)** | All frontend JSX/TSX components |
| Semantic HTML, landmarks, skip/nav labels (`public_site/page.html`) | **PASS** | Bilingual `ar` (`dir="rtl"`) and `en` (`dir="ltr"`), proper `<main>`, `<nav aria-label>`, `<footer`> |
| Recent Touch Target & RTL Fixes on `0.1.7` | **Verified** | 44×44px minimum touch target on topbar language chip (`3ea8533`), RTL notification arrow (`c77a62d`) |
| W3C Nu HTML Validator (`validator.w3.org/nu/`) | **Unavailable externally** | Upstream maintenance outage (2026-12-22 incident); local template tests cover HTML validity |

## 2. Ongoing WCAG 2.2 AA Checklist

- **Enforced on every PR (`quality-fast.yml`):** Zero-warning `eslint-plugin-jsx-a11y`.
- **Enforced in E2E & Lighthouse (`ci.yml`, `seo-lighthouse-preview.yml`):** Contrast ratios, accessible names, keyboard navigation, focus visibility, dialog focus traps, reduced motion (`prefers-reduced-motion`), and RTL/LTR symmetry.
- **Manual Periodic Review:** Screen reader walkthroughs (VoiceOver on iOS/macOS, NVDA on Windows) in both Arabic and English for Focus Workspace and Active Study quizzes.
