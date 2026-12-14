# Lock-in Store 1.0 — Lock Coin, Themes, Appearance & Curriculum Discovery

Branch: `0.1.6` (staging-ready; **not merged to `main` and not enabled in Production**).

---

## 1. Feature Flags & Production Rollout Guardrails

All four capabilities are independently gated via Django settings and auditable `system_configuration` entries. All four default to **`False` (OFF)** in `config/settings/base.py` (Production) and **`True` (ON)** in `config/settings/staging.py` and `config/settings/test.py`:

| Setting (`env`) | `system_configuration` Key | Production Default | Staging Default | Behavior When OFF |
|---|---|---:|---:|---|
| `STORE_V1_ENABLED` | `feature.store_v1_enabled` | `False` | `True` | Store purchase catalog hidden; owned themes and Lock Coin balances remain intact |
| `LOCK_COIN_REWARDS_ENABLED` | `feature.lock_coin_rewards_enabled` | `False` | `True` | No new Lock Coin rewards are minted; existing balances/ledgers remain intact |
| `PAID_THEMES_ENABLED` | `feature.paid_themes_enabled` | `False` | `True` | Purchasing returns `403`; **existing owned themes remain owned and equippable** |
| `CURRICULUM_DISCOVERY_ENABLED` | `feature.curriculum_discovery_enabled` | `False` | `True` | Fails closed: `options` returns `{"results": [], "selected": None}` and curriculum content returns `404` |

### Domain Isolation Guarantees
- **Financial Wallet (`wallet2`) & Subscriptions (`product_catalog`/`subscriptions`/`payments`)**: Completely untouched. Lock Coin has its own models (`LockCoinPolicy`, `LockCoinAccount`, `LockCoinLedgerEntry`, `ThemePurchase`), cannot be withdrawn, transferred, purchased with money, or used for financial discounts.
- **XP (`apps/xp`)**: Untouched. Lock Coin earning never modifies `XpBalance` or `XpTransaction`.
- **Cohort & Entitlement Enforcement**: Curriculum Discovery only controls visibility of authorized same-specialty `LearnFromOthersRoute` curricula; it never mutates `User.cohort`, never bypasses `COHORT_CONTENT_ENFORCEMENT`, never auto-adds items to Study Plan, and never mixes primary exam/progress stats.

---

## 2. Lock Coin Earning Policy (v1 — Versioned & Audited)

Canonical timezone: **`Africa/Tripoli`** (server-authoritative; client timezone cannot manipulate daily/weekly boundaries).

| Activity (`source`) | Lock Coin | Limits & Anti-Abuse |
|---|---:|---|
| `daily_login` — Daily sign-in / first verified session | **10** | 1×/day per account; deduplicated by `daily_login:<study_date>` |
| `reading_task` — Verified reading / Active Study task | **15** | Shared task daily cap: **45/day**; unverified auto reading tracking disabled (`auto_reading_rewards_enabled=False`) |
| `practice_task` — Verified questions / written / review task | **15** | Shared task daily cap: **45/day** |
| `off_plan_practice` — Qualified off-plan question session / exam | **15** | Shared off-plan daily cap: **30/day**; `evidence_key` unique constraint prevents double-counting with tasks |
| `off_plan_review` — Qualified due off-plan review set | **10** | Shared off-plan daily cap: **30/day**; no duplicate for same review |
| `daily_goal` — Verified daily study goal | **10** | 1×/day; rest days never penalized |
| `weekly_5day` — 5 distinct study days in an ISO week | **50** | 1×/week **in addition to** the 80/day daily cap; respects rest days (not a consecutive streak) |

- **Global daily cap**: **80 Lock Coin/day** across daily sources (`daily_login`, `reading_task`, `practice_task`, `off_plan_practice`, `off_plan_review`, `daily_goal`), plus **50 Lock Coin** weekly bonus.
- **Excluded accounts**: Staff, superuser, administrator role, inactive, and `.invalid` test accounts earn 0.
- **No retroactive minting**: Events earlier than `policy.effective_from` are ignored.
- **Store 1.0 launch price**: **750 Lock Coin** for each of the **15** WCAG-verified themes (`midnight`, `obsidian`, `aurora`, `ocean`, `arctic`, `sandstone`, `olive`, `forest`, `lavender`, `amethyst`, `rose-quartz`, `ember`, `slate`, `pearl`, `eclipse`). Built-in free themes (`night`, `day`, `dawn`, `sunset`) remain free.

---

## 3. API Contract Reference

All endpoints require same-origin Session + CSRF authentication.

### Store 1.0 & Lock Coin (`/api/v1/store/...`)
- `GET /api/v1/store/summary`: Lock Coin balance, lifetime earned/spent, daily/weekly cap progress, `owned_theme_codes`, `active_theme`, and active feature flags.
- `GET /api/v1/store/ledger?page=<n>`: Paginated immutable `LockCoinLedgerEntry` history (`amount`, `balance_after`, `entry_type`, `source`, `event_id`, `policy_version`, `study_date`, `study_week`, `created_at`).
- `GET /api/v1/store/rules`: Live server-configured `LockCoinPolicy` rules, caps, timezone, and version for the "How to earn Lock Coin?" UI.
- `GET /api/v1/store/themes`: All 15 Store 1.0 purchasable themes (with `palette`, `color_scheme`, `price_coins`, `owned`, `active`, `can_afford`, `state`) + 4 built-in free themes.
- `POST /api/v1/store/themes/<uuid:product_id>/purchase`: Body `{"idempotency_key": "..."}`. Atomic, row-locked (`select_for_update`), idempotent. Returns `201` (or `200` on exact idempotent retry), `404` if missing, `403` if flag closed, `409` if insufficient coins or already owned. **Does not auto-apply** (`auto_applied: false`).
- `POST /api/v1/store/themes/apply`: Body `{"theme_code": "<code|default>", "auto_theme": false}`. Persists choice on server; works for owned themes even if `PAID_THEMES_ENABLED=False`. Returns `403` for unowned Store themes.
- `GET / POST /api/v1/store/admin/policy`: Superuser-only versioned policy viewer & updater (requires `reason` >= 8 chars; writes `record_audit`).

### Curriculum Discovery (`/api/v1/catalog/learn-from-others/...`)
- `GET /api/v1/catalog/learn-from-others/options`: Returns `{"enabled", "results", "selected", "selected_ids"}` (or `{"results": [], "selected": None}` when empty/disabled). Each option includes `program_name_ar`, `program_name_en`, `cohort_code`, `year_label_ar`, `year_label_en`, `question_sources`, `sheets`, `selected`.
- `PUT /api/v1/catalog/learn-from-others/options`: Accepts multi-select `{"enabled": true, "destination_ids": ["..."]}` as well as legacy `{"destination_id": "..." | null}`. Validates every destination against `available_routes(user)`.

---

## 4. Staging Activation & Demo Account (`card.demo@lockin.local`)

1. Apply migrations on Staging PostgreSQL:
   ```bash
   python manage.py migrate
   ```
2. Seed the isolated staging demo account (never runs in Production, never hardcodes or prints passwords):
   ```bash
   STAGING_DEMO_PASSWORD="<set-in-staging-env>" python manage.py seed_store_staging_demo
   ```
   This idempotently creates/updates `card.demo@lockin.local` with:
   - Coherent multi-week study reward ledger totaling **2,750 Lock Coin** earned
   - 2 purchased Store 1.0 themes (`midnight`, `sandstone`) at 750 each (**1,500 spent**)
   - Exact ledger-derived balance: **1,250 Lock Coin**
3. Sign in on Staging as `card.demo@lockin.local` to capture/verify Store browsing, live preview, theme purchase (`1,250 -> 500`), Appearance theme switching, and Settings -> Personalization («تخصيص»).
