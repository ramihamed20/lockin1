# Lock-in Store 2.0 — Personalization Ecosystem

**Document:** Full Execution Plan v1.0  
**Date:** 2026-12-07  
**Repository:** `ramihamed20/lockin1`  
**Implementation branch (mandatory):** `0.1.6` directly — not a separate feature branch (resolve and record exact HEAD before implementation)  
**Target:** complete integrated release, Staging only until explicit owner approval  
**Status:** proposed engineering plan; no implementation or production approval implied

---

## 0. Implementation mandate / تعليمات لوكيل البرمجة

نفّذ نظام المتجر والتخصيص بالكامل على أساس الكود الحالي، وليس مجرد نموذج واجهة أو MVP تجريبي. اقرأ هذا المستند كاملاً، ثم افحص المستودع بنفسك وقيّم الخطة نقديًا قبل التنفيذ. صحّح أي فرضيات خاطئة أو اقتراحات غير متوافقة مع أحدث الكود، وحسّن الحل مع توثيق الأدلة والقرارات. لا تعتبر أسماء الملفات أو النماذج أو المكتبات المقترحة عقودًا نهائية قبل التحقق.

- Read root and nested `AGENTS.md`, existing architecture/design decisions, security guidance, and relevant repository skills before edits.
- Fetch the latest `origin/0.1.6`, record base SHA, and inspect the working tree. Implement, commit, and push the completed work directly to `0.1.6`. Do not create or use a separate feature branch. Preserve unrelated changes and concurrent work; never force-push, reset, or overwrite remote history. If the remote advances, reconcile safely and rerun affected tests before pushing. If branch protections prevent direct updates, report the blocker instead of bypassing protections or choosing another branch without owner approval.
- Audit current features and dependencies, including ongoing motion and financial changes; reuse approved infrastructure, not parallel implementations.
- Produce a preflight report: file map, historical storefront analysis, dependency/license review, design system compatibility, financial contract, risk register, migration plan, and changes to this plan. Findings must be backed by files, commit references or measured evidence.
- Complete every release-blocking workstream in this document. Staged engineering milestones are not permission to ship incomplete functionality to students.
- No production deployment, production financial testing, merge to `main`, or real balance mutation without explicit owner approval. Do not expose secrets, private student information or production data.
- Use local fixtures and Staging test accounts. Respect the repository's current Staging Images Workflow / GHCR deployment conventions; do not introduce a parallel deployment pipeline or enable broad CI workflows without approval.
- If a genuinely unsafe or unresolved financial, legal, licensing, or deployment decision prevents release, implement the safe parts, retain the relevant feature gate, and report the blocker. Never invent a working payment, entitlement, animation asset, or test result.

## 1. Scope & release principles

The Store sells digital cosmetic products only. No physical products, academic advantages, grades, XP boosts, question access, or pay-to-win mechanics. Existing free personalization remains free. A purchase gives an account-bound, durable cosmetic entitlement; subscription expiration alone does not remove it. The proposed refund/revocation policy must be reviewed before launch.

Build a unified system spanning:

1. Storefront, product details, collections and bundles.
2. Universal theme engine with complete semantic tokens and visual assets.
3. Profile cosmetics, avatars, decorative frames, banners, nameplates, safe name colors, mascot cosmetics, app icon options, focus scenes, timer skins, notebook covers, pen skins, loading and transition packs, achievement effects, optional ambient audio.
4. Live previews, inventory, equipment and device synchronization.
5. Wallet-backed checkout, immutable accounting evidence and purchase history.
6. Admin 3.0 Store Management and Theme Studio, asset pipeline and release lifecycle.
7. Full accessibility, performance, security, localization, offline and regression validation.

Design product decisions proposed for owner confirmation before paid launch: direct LYD wallet payments rather than a second paid currency; no spending academic XP; separate rewards ledger only if explicitly approved; no recurring cosmetic fees; no chance-based purchases or artificial scarcity. Use genuine scheduled releases when needed. All prices are placeholders until approved. Store may be visible to authenticated students regardless of subscription, subject to existing account access policy.

## 2. Evidence from prior repository review

The following was observed during the earlier GitHub read-only review. Recheck against pinned HEAD because `0.1.6` can change.

| Area | Observed baseline | Required action |
|---|---|---|
| Store | `frontend/src/pages/Store.jsx` renders `EmptyState` and resets shell balance/cart | Replace placeholder with real storefront under a safe gate |
| Routing | `frontend/src/App.jsx` has `/store`, `commerceEnabled={false}`, `storeCommerceEnabled={false}` | Use real capabilities instead of hardcoded demo commerce |
| Historical store | [Store.jsx at 1c73a226](https://github.com/ramihamed20/lockin1/blob/1c73a226d6179e15ea18541771421a35c28b0081/frontend/src/pages/Store.jsx) | Recover useful visual concepts, not fake checkout |
| Navigation | `frontend/src/lib/constants.js`, `components/layout/index.jsx` | Keep existing Store entry and responsive shell |
| Tokens | `frontend/src/styles/tokens.css`, `styles/system.css`, `styles/v2.css` | Extend semantic design system, avoid legacy CSS expansion |
| Theme state | `App.jsx`, `lib/utils.js`, `lib/constants.js`, `pages/Settings.jsx` | Remove four-theme-only assumptions safely |
| Backend settings | `backend/apps/accounts/models.py`, `serializers.py` | Preserve existing preferences; integrate entitlement-validated cosmetics |
| Images | `components/shared/ResponsiveThemePreview.jsx` derives `character-theme` filenames | Replace implicit filename assumptions with explicit asset registry/fallback |
| Profile | `pages/Profile.jsx`, `components/shared/UserAvatar.jsx` | Reuse common avatar rendering for equipped cosmetics |
| Financial | `backend/apps/wallet2/models.py`, `views.py`, `checkout.py`; `pages/WalletPilot.jsx` | Current purchase path is subscription-specific; review ledger and feature gates |
| Tests | `frontend/e2e/helpers/storefront.js`, `store-badge-contrast.spec.js` | Re-enable or update dormant tests when real UI ships |
| Design | [docs/DESIGN.md](https://github.com/ramihamed20/lockin1/blob/0.1.6/docs/DESIGN.md) | Follow current Lock-in V2 and subsequent approved refinements |

Historical store categories: All, Themes, Bundles, Add-ons, Skins, Limited, Accessories. Historical packs: Sunshine, Forest, Halloween, Summer, Sakura, Galaxy, Winter. It had mock cart, local daily reward of 25 LOCK, hardcoded prices, and no authoritative ownership or checkout. Do not resurrect the mock financial behavior. One old hero asset was verified during earlier review; not all legacy assets were verified. Inspect and validate every reused asset and license.

## 3. Design system & visual direction

Retain Lock-in identity: native-app discipline, calm study surfaces, readable typography, restrained accent use, coherent mascot style, light/dark support, Arabic RTL. Use `--surface`, `--surface-2`, `--surface-3`, `--bg`, `--text`, `--accent`, `--on-accent`, `--accent-text`, semantic status/focus tokens, shared components and existing motion tokens. Night baseline observed: background `#080a10`, surface `#15171d`, accent `#f1c04f`. Existing four themes: Night, Day, Dawn, Sunset.

- One clear primary action on each screen; avoid nested cards and gratuitous decoration. Store artwork may be richer than study screens, while learning surfaces remain calm.
- Use responsive product tiles with real previews, descriptive names, price, owned/equipped state and clear actions. Preview assets must reflect the actual product.
- Use existing shell, locale provider, common buttons/dialogs/skeletons, focus handling and responsive navigation.
- Mobile: category strip with accessible keyboard/touch selection, product grid adapted to available width, details/checkout as appropriate full screen or sheet, safe-area support. Tablet/desktop: use space for larger previews and details without changing navigation contracts.
- Avoid a forced cart if direct purchase is simpler; support a cart only for meaningful multi-item purchasing. Bundle purchase must be explicitly atomic; never silently charge for already-owned items.
- Preserve dark reader chrome and PDF/annotation semantics. No cosmetic changes to question correctness, warnings, assessment timers, academic records, or document bytes.

## 4. Research, libraries and dependency decisions

These are candidate references, not mandatory packages. Verify the current upstream release, maintenance, exact SPDX license, asset rights, React 18/Vite/Node/pnpm compatibility, CSP, offline behavior, accessibility, iOS/WebKit, bundle sizes and runtime costs. Record evidence and exact versions in `DEPENDENCY_REVIEW.md`. Prefer existing capabilities; use a new package only where it adds measurable value. Pin and lock accepted dependencies. Do not install multiple competing renderers for the same effect without demonstrated need.

| Reference | Intended use | Proposed decision |
|---|---|---|
| [Discord Shop](https://support.discord.com/hc/en-us/articles/17162747936663-Shop-FAQ) | Decorations, profile effects and previews | UX inspiration only |
| [Steam Points Shop](https://store.steampowered.com/points/shop) | Account-bound collections and inventory | UX inspiration only |
| [TweakCN](https://github.com/jnsahaj/tweakcn) | Live theme studio and token workflow | Study architecture; implement our own |
| [Radix Colors](https://github.com/radix-ui/colors) | Accessible color scales | Candidate for authoring tools |
| [Culori](https://github.com/Evercoder/culori) | OKLCH, color conversion and validation | Candidate; preferably authoring/validation path |
| [React Colorful](https://github.com/omgovich/react-colorful) | Accessible color editing | Candidate for lazy-loaded Admin Studio |
| [DaisyUI](https://github.com/saadeghi/daisyui) | Multi-theme architecture | Reference only; no UI framework replacement |
| [Catppuccin](https://github.com/catppuccin/catppuccin), [Rosé Pine](https://github.com/rose-pine/rose-pine-theme) | Palette inspiration | Review terms; design original products |
| [Style Dictionary](https://github.com/style-dictionary/style-dictionary) | Token tooling | Optional if build-time workflow benefits |
| [Motion](https://github.com/motiondivision/motion) | Layout, panels and interactions | Reuse installed dependency; evaluate lazy-loading |
| [AutoAnimate](https://github.com/formkit/auto-animate) | List reorder and insertion | Reuse; avoid double animation with Motion |
| [View Transition API](https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API) | Theme changes | Progressive enhancement, safe CSS fallback |
| [dotLottie](https://github.com/LottieFiles/dotlottie-web) | Animated frames and effects | Optional lazy runtime if assets require it |
| [Rive](https://github.com/rive-app/rive-react) | Interactive character state machines | Optional lazy runtime; benchmark WASM and asset workflow |
| [tsParticles](https://github.com/tsparticles/tsparticles) | Particle scenes | Optional slim bundle; prefer simple CSS/SVG when sufficient |
| [Canvas Confetti](https://github.com/catdad/canvas-confetti) | One-shot unlock effects | Optional; avoid duplicate celebration engine |
| [DiceBear](https://github.com/dicebear/dicebear) | Avatar generation | Optional; verify each style's distinct license |
| [Lucide](https://github.com/lucide-icons/lucide) | Icons | Reuse installed dependency |
| [Penpot](https://github.com/penpot/penpot) | Original graphic authoring | Optional design workflow, not app runtime |
| [axe-core](https://github.com/dequelabs/axe-core) | Automated accessibility checks | Test-only candidate; supplement manual tests |

Prior `package.json` review confirmed React 18, Motion, AutoAnimate, Lucide, Playwright, Vite and Tailwind tooling. Check actual lockfile/version compatibility. No copying Discord/Steam protected artwork or third-party paid assets. Runtime license does not grant rights to animation files, fonts or artwork. Maintain per-asset provenance, author, license, source and commercial-use permission.

## 5. Target architecture

```mermaid
flowchart TD
  UI[Storefront and Live Preview] --> API[Cosmetics API]
  ST[Settings and Inventory] --> API
  AD[Admin 3.0 Theme Studio] --> API
  API --> CAT[Versioned catalog and assets]
  API --> INV[Entitlements and equipped slots]
  API --> BUY[Authoritative checkout service]
  BUY --> WAL[Existing wallet and accounting journal]
  INV --> ENG[Theme and cosmetics resolver]
  CAT --> ENG
  ENG --> APP[Shell / Dashboard / Profile / Focus / Study]
```

Use existing API client, authentication/authorization, error shapes, managed asset pipeline, database conventions, i18n, audit and financial services. Proposed Django domain `cosmetics` and route namespace are subject to repository conventions. Use stable IDs, typed schemas, bounded queries and versioned payloads; avoid duplicating generic product/catalog infrastructure where reuse is safe. Avoid global mutable CSS and untrusted executable configuration.

### 5.1 Data contracts (conceptual)

| Entity | Responsibility / constraints |
|---|---|
| `CosmeticProduct` | Stable SKU, category, localized names/descriptions, publish state, availability, current revision, entitlement type |
| `CosmeticRelease` | Immutable published revision, validated config schema version, release/retirement timestamps, audit author |
| `ThemeDefinition` | Semantic token map, base light/dark mode, permitted component/asset refs, fallbacks |
| `CosmeticAsset` | Asset kind, managed file, checksum, dimensions/duration, variants, safety/license metadata |
| `CosmeticCollection` / items | Curated sets and versioned bundle membership |
| `UserInventory` / entitlement | Account + stable product, unique ownership, grant source, lifecycle, immutable grant evidence |
| `EquippedCosmetic` | One selected item per compatible slot/account, ownership required, revision for sync |
| `StoreOrder` | Account, idempotency key, quoted total in millimes, currency, status, immutable accounting ref |
| `StoreOrderItem` | Product/revision, price snapshot, grant reference; normalized bundle allocation if required for refund |
| `CosmeticGrant` | Purchase, administrative gift or authorized reward; reason, actor, idempotency, audit trail |

Choose actual model names after audit. Use unique/check constraints, foreign keys, indexes and transaction boundaries. Product retirement hides purchase but preserves owned rendering. Published revision changes must preserve compatible entitlements, and critical rollback must use versioned fallbacks. Distinguish disable-sale, emergency asset disable, entitlement revocation and refund; never delete financial evidence. Plan account deletion handling consistent with existing retention policy.

### 5.2 API contracts (proposed)

| Method | Example path | Purpose |
|---|---|---|
| GET | `/api/v1/cosmetics/catalog` | Paginated published catalog, locale, categories, ownership state |
| GET | `/api/v1/cosmetics/products/{id}` | Details, preview, available price/offer |
| POST | `/api/v1/cosmetics/checkout/quote` | Server-calculated total, owned exclusions, expiration and eligibility |
| POST | `/api/v1/cosmetics/checkout` | Idempotent purchase using quote identifier |
| GET | `/api/v1/cosmetics/orders/{id}` | Owned order details and status/recovery |
| GET | `/api/v1/cosmetics/orders` | Purchase history |
| GET | `/api/v1/cosmetics/inventory` | Durable owned collection and availability |
| GET | `/api/v1/cosmetics/equipped` | Canonical active configuration/revision |
| PATCH | `/api/v1/cosmetics/equipped` | Validate ownership and slot compatibility; revision conflict handling |
| Admin | Existing admin namespace + cosmetics | Draft/edit/validate/preview/publish/retire/grant/audit |

Adapt to actual API naming conventions. Authenticated account-scoped data must be private/no-store. Public immutable decorative assets may be cached according to the current asset/security policy; private data must never enter shared caches. No trusting client prices, ownership, role, availability or purchase result.

## 6. Universal Theme Engine

- Introduce a registry/resolver for free built-in themes and server-published owned themes. Stable theme ID independent of file names. Do not use only the old backend 8-character enum for arbitrary premium IDs; migrate additively or maintain a separate canonical equipped slot while keeping legacy built-in preference compatibility.
- Define typed, versioned, whitelisted theme configuration: complete semantic colors (including text, muted text, borders, disabled/focus/status, data visualization), mode, permitted radius/spacing overrides, supported decorations, explicit asset IDs, optional motion profile. Bound any layout-affecting choices; do not change font scaling or tap targets unpredictably.
- Resolve derived tokens and validate gamut/contrast. Preserve accessible fallbacks, native form/color scheme and PWA meta colors. Validate both editor and server-publish boundaries. No raw CSS, JS, arbitrary URLs, CSS `url()`, external imports or selectors supplied by product authors.
- Keep free `dawn/day/sunset/night`, automatic time-based theme, character choice and current icon settings working. Decide and document auto-theme vs equipped premium precedence: proposed explicit premium selection disables automatic theme; re-enabling auto restores built-in scheduling without erasing ownership or prior manual selection.
- Separate `committed/equipped` state, `preview` state and transient route state. Preview never persists, changes account preferences, alters data, or unlocks protected resources.
- Support CSS-scoped preview containers with real shared components and safe demo fixtures. If a whole-shell temporary preview is implemented, restore on cancel, route change, error, logout and account switch. Never remount reader or lose active study state for theme changes.
- Fix all assumptions that premium theme names imply existing mascot image filenames. Use explicit mapping and neutral fallback. Check `data-theme` selectors, icons, charts, banners, login, splash, focus glass, dialogs, skeletons and error states.
- Store selected canonical theme per account/server; local safe cache may improve initial paint, must be account-scoped and must reconcile on session restoration. No credentials or financial actions in offline cache.

## 7. Cosmetics Engine & equipment

Define an extensible slot/type registry (theme, avatar, avatar frame, profile banner, nameplate, name color, app icon, mascot outfit/accessory, timer skin, notebook cover, pen skin, focus scene, achievement effect, loading style, transition style, ambient audio). For each type define schema, supported surfaces, render component, fallback, ownership checks, conflict rules, asset budgets and accessible behavior.

- Shared `UserAvatar` or compatible wrapper must render frames consistently wherever authorized: profile, social/leaderboard surfaces, group lists, account UI. No impersonation of staff, verification, rank or system status. Public profile payload exposes only approved equipped presentation metadata.
- Equip/unequip independently; optional apply-collection action shows exact changes and compatible owned items. Existing defaults always available. Unknown/unavailable cosmetic resolves to safe neutral/default without crashing.
- Mascot and tool skins are presentation only. Pen skins must not change saved stroke content or input responsiveness. Notebook covers must not alter annotation/export data. Reader stage, PDF canvas LTR and focus/annotation state remain unchanged.
- App icon support must reflect browser/OS limits: favicon and in-app preview can change; installed iOS/Android PWA home-screen icon may not update dynamically. Do not promise native icon switching or weaken service worker/manifest safety.
- Animation and audio use explicit activation and preferences, reduced-motion and mute options. No autoplay audio. Pause effects when hidden, offscreen, inactive, or when a reading/exam performance policy requires it. No global animation loops across every avatar in a long list.
- Static fallback for all animated products; profile decorations should not obstruct actual avatar, labels, text or controls.

## 8. Storefront, previews & inventory UX

### Storefront

- Featured collection with authentic previews, category filters, sorting, localized search and empty/error/loading states. Stable scroll on back navigation; keyboard-accessible category controls; no duplicated heading or inaccessible carousel.
- Product card: actual visual preview, title, price in LYD, status (available/owned/equipped/retired), CTA. Do not use fake ratings, stock counters or fictitious purchase claims.
- Product detail: image/animation preview, compatible surfaces, included items, ownership rules, price, preview and purchase action. Show limitations (PWA icon or motion preferences) when relevant.
- Purchase flow: quote → review exact total and wallet balance → confirm → server result → receipt and optional equip action. Insufficient balance routes to existing wallet top-up, not a fake payment form. A failure or timeout must allow safe status recovery.
- Inventory / مقتنياتي: filter owned items by type, show equipped state, apply/remove, access retired owned products, purchase history. Settings links to inventory rather than duplicating ownership state.
- Do not use modal stacking that loses focus or leaks preview state. Support escape, back, keyboard, RTL, reduced-motion and deep-link recovery.

### Live preview

Preview theme and cosmetic combinations using actual shared UI components in isolated demo contexts: Dashboard, Materials, Profile, Questions, Settings, Lock-in Mode and representative Focus chrome. Use dummy data; previews must not fetch private unrelated records or write real study progress. Test real components separately so preview remains faithful as the app evolves. Use device-size switcher in Admin Studio; allow user preview without purchase, no persistence and no entitlement grant. Full live animation only for selected visible item, static thumbnails for catalog.

## 9. Financial integration — highest risk workstream

Do not repurpose subscription checkout blindly. Earlier review showed `wallet2` supports integer millimes and journal entries, while student `purchase` currently targets subscription plans and is guarded by environment/feature flags. Inspect actual services, restrictions, reconciliation, payment/refund policy and database immutability migrations before implementing.

- Reuse the existing wallet, accounting/ledger abstraction, account restriction and audit policies. No second paid `LOCK` balance, no balance-only update, no floating-point currency. LYD = 1000 millimes; display using existing formatting helpers.
- Authoritative quote uses active catalog price and immutable revision, checks availability, eligibility, ownership, duplicate bundle items, offer expiry and restrictions. Server recalculates under lock as needed. Price changes/expired quotes require explicit reconfirmation.
- Checkout must have an account-scoped unique idempotency key and request fingerprint. Identical retries return same committed outcome. Reusing a key with a different payload must fail safely. Recover from ambiguous network failure by querying operation/order state, not charging again.
- Inside one appropriate PostgreSQL transaction, lock wallet/account and entitlement rows in a documented consistent order, verify wallet eligibility, available balance and existing ownership, post debit through canonical finance service, create order/items and entitlements, and commit. Prevent duplicate grants/charges even across distinct idempotency keys. If any step fails, no debit or grant remains. Publish external notifications only after commit.
- For mixed bundles, choose and document a transparent policy (proposed: only charge for missing entitlements if a server-side valid allocation exists; otherwise reject and show revised quote). No implicit partial delivery or charge.
- Reconcile all store orders against immutable journal references and entitlements. Add dedicated cosmetic transaction label/type so wallet history does not call it a subscription. Use existing accounting rules for liability/revenue postings; do not invent journal accounts without checking finance architecture.
- Refunds/reversals follow approved policy and current finance controls. Use compensating records, not mutation of history. Do not silently remove unrelated bundle or purchased entitlements. Document refund allocation, revocation and safe unequip behavior before launch.
- Retain existing environment flags and student wallet restrictions. Separate store visibility, preview, grant and purchase capability as necessary. Fail closed for monetary operations; do not turn on Production via shared defaults.
- Optional reward currency is a separate future product decision. No direct spend or mutation of academic XP; admin promotional grants can use auditable zero-price grant path if authorized.

## 10. Admin 3.0 — Store Management & Theme Studio

Integrate into existing admin permission/capability model and navigation. No parallel admin/auth system.

- Dashboard: published/draft/retired counts, sales/order reconciliation, refunds, failure signals, most owned products. Aggregate data respecting access and retention.
- Product editor: localized title/description, SKU, type/slot, availability, pricing, assets, collections, preview. Draft and versioned publish with validation. Confirm destructive actions and distinguish hide-sale from revoke-owned.
- Theme Studio: color picker, OKLCH/color scale tools if useful, semantic token editor, light/dark base, constrained radii/motion controls, live component previews, reset, safe JSON import/export, schema validation and contrast reports. No arbitrary code injection. Show exact affected components and asset fallbacks.
- Asset library: upload approved originals, enforce MIME/magic bytes, max size/dimensions/duration, reject unsafe SVG/HTML/scripts/external references, sanitize/convert where appropriate, verify rights and checksum. AVIF/WebP thumbnails, static posters, bounded animation formats, immutable variant URLs. Respect existing file access controls, scanning decisions and CSP.
- Bundle editor: explicit membership, conflict validation, price and already-owned behavior, preview, version history.
- Order/entitlement management: search and filters, order detail, accounting references, audit trail, authorized grants and safe revocations/refunds. No manual direct balance mutation. Separate finance, designer, publisher, and read-only capabilities according to existing role policy.
- Provide rollback of published configuration to a compatible validated revision without deleting ownership; emergency disable unsafe assets. Audit actor, reason and before/after data. Protect against concurrent editor updates.

## 11. Launch collection — proposed target of 99 products / bundles

Counts below are proposed content targets, not approved prices or entitlement policy. All assets must be original or demonstrably licensed for commercial sale. No placeholder or generated duplicate products merely to satisfy a count. Provide a manifest with SKU, name, category, revision, asset files, license/provenance, preview coverage, test results and price status. Confirm final catalog and pricing with owner before enabling sales.

| Category | Target | Examples |
|---|---:|---|
| Premium themes | 12 | Obsidian, Royal Gold, Galaxy, Forest, Ocean, Sakura, Nordic, Ivory, Cyber, Lavender, Crimson, Arctic |
| Profile frames | 20 | Royal, Galaxy, Ice, Nature, Crimson, Silver, Rose, Neon; static and animated variants |
| Profile banners | 15 | Golden Silk, Rainy Study, Forest Retreat, Galaxy and original variants |
| Animated effects | 10 | Unlock, achievement, loading/transition and profile effects |
| Avatars | 12 | Original Lock-in characters and expressions |
| App icons | 8 | Original brand variants within actual PWA support |
| Focus scenes | 10 | Calm visual settings, optional separately controlled ambient audio |
| Timer skins | 6 | Accessible styles preserving timer semantics |
| Complete bundles | 6 | Curated matching themes, frames, avatars, scenes and supported extras |
| **Total** | **99** | Bundle SKUs count separately from contained products |

Additional supported types (nameplates, safe name colors, mascot accessories, covers, pen skins, navigation and audio packs) need full capability contracts, real sample assets and tests; clarify whether they add to the 99-product launch catalog or are included as existing category/collection members. Do not silently drop them. Historical seasonal themes may return as genuinely original releases after evaluation; they need not duplicate the 12 launch themes.

### Proposed visual palette seeds (not full token maps)

| Theme | Background | Surface | Accent | Text |
|---|---|---|---|---|
| Obsidian | `#08090B` | `#191B20` | `#C8CBD3` | `#F4F4F5` |
| Royal Gold | `#15120D` | `#282218` | `#E6BD64` | `#FFF4D9` |
| Galaxy | `#110E24` | `#282044` | `#B6A0FF` | `#F1EBFF` |
| Forest | `#11251D` | `#203B30` | `#86CAA4` | `#E5F4EA` |
| Ocean | `#0B1C2D` | `#18354B` | `#75C7E9` | `#E5F5FF` |
| Sakura | `#F8EBF0` | `#FFFFFF` | `#A34E75` | `#513344` |
| Nordic | `#242D39` | `#354353` | `#91C8DA` | `#E9EFF5` |
| Ivory | `#F3EDE1` | `#FFFDF5` | `#8D673E` | `#42372B` |
| Cyber | `#0D1420` | `#17283B` | `#4DE6D1` | `#E3FFFA` |
| Lavender | `#EEEBF7` | `#FCFAFF` | `#7654B4` | `#3B3153` |
| Crimson | `#200F16` | `#3D202B` | `#F08498` | `#FFE7EC` |
| Arctic | `#E7F1F7` | `#FFFFFF` | `#32678D` | `#233C4F` |

These are creative seeds, not verified accessible palettes. Build full semantic token sets, verify all real component states and adjust colors as needed. Distinguish premium Royal Gold from free Night by original design beyond a recolor.

## 12. Motion, performance & accessibility

Use the current shared motion system; inspect ongoing motion changes before extending. Full premium movement means polished, intentional interactions—not uncontrolled animation. Use Motion for shared layout and sheet transitions, existing AutoAnimate where appropriate, CSS/SVG for simple effects, and optional renderers only where they provide a real benefit. Respect reduced-motion, mute and user preferences. No global forcing of motion; accessibility and performance are mandatory.

| Metric / gate | Target and verification |
|---|---|
| Frame pacing | Target 60 FPS on capable devices during representative interactions; record traces, frame drops and device details |
| INP | Target ≤200 ms at field p75 where data available; lab interaction proxies reported separately |
| CLS | Target ≤0.1; reserve media and skeleton dimensions |
| LCP | Target ≤2.5 s where feasible; compare to identical baseline setup; report regressions |
| Entry bundle | Do not import Admin Studio/animation runtimes into normal study entry; measure compressed/uncompressed deltas using existing bundle checker |
| Media | Lazy thumbnails, bounded dimensions, AVIF/WebP, static posters, no preloading every animation |
| Runtime | Suspend offscreen/hidden effects, release observers/canvas/WASM/video resources, no leaked loops/listeners |
| PDF/Focus | No meaningful regression in page open, render, zoom, pen latency, memory, scroll anchoring or annotation accuracy |
| Accessibility | WCAG 2.2 AA target: ordinary text contrast ≥4.5:1; large text ≥3:1; applicable non-text contrast ≥3:1; visible focus, keyboard, ARIA, reduced motion, touch targets |

Set quantitative budgets after measuring actual baseline and representative low-memory mobile hardware. Report p50/p95, test methodology and repeated runs. No fabricated FPS or field Core Web Vitals from one desktop test. Check iOS Safari/PWA memory, GPU load, battery impact where hardware is available, and document untested devices explicitly.

## 13. Migration, rollout and rollback

1. Take additive migration approach; inventory initially empty except existing free preferences and explicit approved grants. Do not grant paid entitlements based on old mock cart/local balance.
2. Preserve free theme IDs, legacy API compatibility, existing accounts, UI state, current wallet ledger, subscription/entitlement contracts, and all in-flight reader/assessment state.
3. Seed idempotent Staging catalog with approved fixture prices and test assets; avoid leaking sample users, balances or admin secrets into Production.
4. Gate store browsing, premium equip and paid checkout separately where needed. Fail closed for purchases and honor server capability. Stage deployment through approved existing workflow.
5. Validate migrations on clean and upgraded PostgreSQL, rollback strategy and backfill counts. No destructive rollback of financial records or entitlements; disable new sales, retain ownership and safe fallback renderers. Keep compatibility across version skew and PWA cache updates.
6. Perform local and Staging smoke, visual QA, reconciliation and owner review. Production only following explicit authorization and final catalog/price/refund/license approval.

## 14. Execution milestones — one complete release

| Phase | Deliverables | Exit gate |
|---|---|---|
| P0 — Audit & architecture | Pinned SHA, repo inspection, dependency/license review, UX/finance contracts, risks, revised plan | Evidence-backed design and migration choices; no unresolved unsafe decisions disguised as approval |
| P1 — Store foundation | Existing shell route, categories, responsive storefront, product detail, real API loading/error states | No fake purchase/balance; RTL and navigation pass |
| P2 — Theme engine | Registry, validated tokens, migration/fallback, auto-theme and asset resolver | Existing free themes unchanged in behavior; new themes work across representative screens |
| P3 — Cosmetics engine | Slot schemas, renderers, assets, safe animation and study tool integrations | Ownership-independent preview and neutral fallbacks for all supported types |
| P4 — Inventory & sync | Ownership model, equipment API, settings integration, account isolation, device sync | Persistence, race and logout tests pass |
| P5 — Commerce | Quotes, atomic checkout, idempotency, accounting, receipts, history, refund handling | PostgreSQL concurrency/reconciliation tests pass; no real money test |
| P6 — Live preview | Real shared components, theme/asset preview, safe restoration | No persisted unowned state, no reader remount or academic mutation |
| P7 — Admin Studio | Product/asset/bundle editor, validation, publishing, roles, grants/audit | Permission, invalid inputs, rollback and upload safety pass |
| P8 — Launch collection | 12 full themes, 99 proposed products/bundles, original/licensed artwork, manifest | Every listed item actually works; owner approves scope/prices before sale |
| P9 — Motion & performance | Lazy loading, motion polish, runtime pause, baseline comparisons | No material regressions; explain all budget deltas |
| P10 — Staging validation | Full cross-feature test evidence, visual review, migration and financial reconciliation | Release candidate report; no Production without owner approval |

Phases may be reordered internally for dependency correctness. No phase is a separate user-facing release. If a particular product class requires new capabilities not safely implementable, report the blocker and keep it unavailable rather than claim completion.

## 15. Verification matrix (minimum)

### Backend / PostgreSQL

- Catalog visibility, localized response, pagination, product revision, retire/publish, schema and asset validation, permission boundaries and account isolation.
- Wallet: insufficient funds, frozen/restricted account, expired quote, repricing, repeated idempotency, altered payload, two parallel purchases of same SKU, two devices, duplicate bundle grants, multi-item atomic failure, database rollback, ambiguous timeout recovery, exact millimes, debit/journal/order/entitlement reconciliation, compensating refunds.
- Entitlement: free defaults, owned/unowned activation, retired products, incompatible slot, account switch, administrative grant audit, revision conflicts and restoration after login.
- Security: CSRF/auth, IDOR, role escalation, rate limiting, hostile asset/config payload, unsafe SVG/HTML, malicious URLs, cache separation, no production enablement.
- Migration: existing account preferences and wallet records survive; clean install/upgrades; no missing migrations; constraints actually tested against PostgreSQL, not SQLite alone.

### Frontend / integration

- Catalog search/filter/sort, product details, back navigation and scroll restoration, loading/empty/error/retry states, no double charge on double click, interrupted connection, receipt recovery, insufficient balance, purchase/owned/equipped UI.
- Preview restore on close/back/error/logout/account switch, no settings write or entitlement creation, auto-theme interactions, real component consistency, no data contamination.
- Multi-device activation and stale revision, offline permitted rendering of previously confirmed owned assets, no offline checkout or queued monetary actions, cache segregation and safe reconnect.
- 4 built-in + 12 premium themes (and all actually shipped variants) across Dashboard, Materials, Questions/attempts, Review, Progress, Profile, Settings, Store, Wallet, subscription, Lock-in Mode, Focus Workspace, Paper Workspace, dialogs, navigation, auth/splash as applicable. Avoid leaking student cosmetics into privileged admin surfaces unless explicitly designed.
- Test Arabic RTL and English, keyboard, focus restoration, screen reader labeling, text scaling, reduced-motion, mute, no horizontal overflow, color contrast, status semantic colors.
- Viewports: 320/390/430px, short phone landscape, iPad portrait 768–834px, landscape 1024–1194px, desktop 1280 and wider. Chromium, Firefox, WebKit plus real iOS/Android/PWA devices when available. Label simulator/browser emulation vs physical device.
- Restore dormant store badge/keyboard tests with real selectors and expand to all supported themes. Visual snapshots with deterministic assets and separate motion interaction tests.
- Regression: reader zoom/anchor/stylus/annotation sync/export, Active Study, questions and written questions, flashcards, Study Plan, free access, subscriptions, wallet transfers/top-ups, rankings, offline mode, admin permissions, existing route transitions.

### Commands and evidence

Use actual repository commands verified from current `package.json` and backend configuration. Earlier known frontend commands include `pnpm --dir frontend lint`, `typecheck`, `test`, `build`, `check:bundle`, and `test:e2e` / `test:e2e:production`. Run relevant Django system checks, `makemigrations --check --dry-run`, targeted PostgreSQL tests and financial reconciliation checks using the repository's supported environment. Do not alter unrelated CI policy to run them. Record exit codes, test counts, skips/reasons, exact SHA, environment, screenshots/traces and baseline comparisons. Never count skipped tests as passed coverage.

## 16. Definition of done & required handoff

All required code is integrated directly in `0.1.6`, migrations are safe, real catalog/entitlements/checkout are implemented, all supported cosmetics have real renderers and fallbacks, previews do not persist, Admin Studio works, asset rights are documented, and financial tests verify atomicity and reconciliation. All four free themes remain free. Accessibility/performance targets are measured, regressions investigated, and Staging is validated. Owner decisions and remaining risks are stated explicitly. Do not claim complete if any release-blocking item remains.

Create the following Markdown reports in the repository's appropriate documentation directory:

- `STORE_2_PREFLIGHT.md`: pinned baseline, historical audit, architecture decisions and revised plan.
- `STORE_2_DEPENDENCY_REVIEW.md`: sources, versions, licenses, rejected alternatives and measured costs.
- `STORE_2_DESIGN_AND_CATALOG.md`: product manifest, token schemas, original artwork provenance and visual decisions.
- `STORE_2_FINANCIAL_CONTRACT.md`: accounting, purchase, entitlement, idempotency, refund and reconciliation contracts.
- `STORE_2_TEST_AND_PERFORMANCE_REPORT.md`: commands, actual results, browser/device evidence and baseline comparison.
- `STORE_2_FINAL_HANDOFF.md`: files changed, migration/feature flags, Staging deployment, exact commit SHAs on `0.1.6`, blockers, rollback, checklist and owner approval requests.

### Independent self-review before completion

After implementing, review your own changes as a separate reviewer. Search for duplicate state/engines, unowned equipment paths, money mutations outside canonical services, stale hardcoded theme allowlists, missing fallback images, CSS leakage, stale caches, security and permission bypasses, repeated loops, accessibility failures, RTL defects, regressions and undocumented dependencies. Re-run targeted tests after corrections. Compare final output with this plan item by item and mark `PASS / FAIL / BLOCKED / NOT APPLICABLE` with evidence. Do not merely repeat the implementation summary; fix findings that are in scope.

### Owner decisions before commercial release

Final SKU counts and pricing, free vs paid product policy, reward system (if any), bundles/owned-item treatment, refund and revocation rules, commercial rights to all assets, PWA icon limitations, financial deployment gates, and explicit approval to merge into `main` or deploy Production. Proposed defaults in this document guide development and Staging fixtures only.

---

## 17. Source and verification limits

This plan consolidates earlier design and read-only GitHub reviews, plus previously identified public library/project references. It is not a fresh runtime audit or benchmark. Repository links in section 2 identify the prior evidence; public links in section 4 are starting points for implementation-time verification. Current HEAD, dependency versions, asset licenses, all renderer compatibility, payment restrictions, real-device results and final commercial policy still require verification. No repository files were changed in creating this plan, no packages were installed, and no Production actions were performed.
