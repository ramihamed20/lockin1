# Lock-in Learning Hub — UX & Information Architecture Study

## 1. Diagnosis: Why PR #179 Felt Like an Admin Dashboard

PR #179 improved navigation hygiene, but the visual and structural model of the Home screen remained an **Admin / SaaS Analytics Dashboard**:

1. **Stats Before Content**: `StudyStates` (Level, XP bar, Streak, Review count, Completed, Saved) sat near the top of the viewport as KPI tiles, competing visually with the student's actual subjects and sheets.
2. **Heavy Stacked Boxes & Visual Fragmentation**: Large rounded panels with equal visual weight (`ContinueCard`, `StudyStates`, `Quick Tools`, `StudyPlanTodayCard`, `ReviewQueue`, `SubjectProgressCard`, `MyGroupCard`) created vertical fatigue, repeated destinations, and large awkward gaps.
3. **Detached Subjects**: To open a sheet in another subject, the student still had to leave Home and navigate to `/materials` → Subject → Sheet, instead of seeing their Subject Library and jumping directly into sheets.
4. **Detached Intelligence & Mascots**: Starmo/Starsea appeared as a separate banner strip rather than a calm, on-demand study companion woven into Study Plan 3.0 and Due Reviews.
5. **Generic Shell Chrome**: The heavy left sidebar + top bar + card grid mirrored enterprise admin templates rather than modern study environments.

---

## 2. Reference Platform Study (Patterns Adapted, Never Copied)

| Platform | Core UX Strength | What Lock-in Learning Hub Adopts | What We Deliberately Avoid |
|---|---|---|---|
| **Apple Books** | *Reading Now* compact shelf + calm visual *Library* with spine/cover identity and zero dashboard clutter | Compact resume strip at top; tactile, book-like subject cards; generous reading cadence | Passive reading-only flow (medical students need active recall + study plan) |
| **Goodnotes 6** | Instant *Documents & Subject Folders* access; color-coded academic notebooks; iPad-first touch clarity | Color-coded subject covers with direct entry into individual sheets; clean iPad split/grid ergonomics | Pure blank-canvas file browser without structured study guidance |
| **AMBOSS** | Medical authority, high-yield hierarchy, seamless link between *Knowledge Library*, *Study Plan*, and *Qbank* | Academic calm suitable for 4-hour night sessions; Study Plan 3.0 + Due Reviews integrated right beside subjects | Dense clinical reference overload on the first screen |
| **RemNote** | Spaced repetition & due flashcards embedded directly *inside* the document/subject hierarchy | Per-subject due-review indicators (`3 due`) directly on subject cards & sheet rows; unified recall flow | Steep outliner learning curve |
| **Coursera** | Compact *Resume Learning* header ("p.14/18 · 12 min left") paired with a quiet daily/weekly rhythm | Compact, practical Resume Last Sheet bar that never swallows half the screen | Marketing banners and upsell carousels |
| **Quizlet** | 1-tap launch into active study and frictionless *New Student* onboarding | Zero dead-end empty states for new students; 1-tap launch into a sheet, daily review, or first study plan | Loud gamified confetti/XP clutter |

---

## 3. Lock-in Learning Hub — Core Information Architecture

### Hierarchy of Priority (Top to Bottom / Primary to Secondary)
1. **Compact Resume Strip** (Active Student) OR **Guided First-Step Strip** (New Student) — 1-tap back to the exact page (`p.14 / 18`) or first subject.
2. **Subject Library & Direct Sheets (Hero Surface)** — The student's actual medical/dental subjects with direct 1-click access to active/next sheets inside each subject card.
3. **Integrated Study Flow (Study Plan 3.0 + Due Reviews + Learning Intelligence)** — Today's study blocks, due spaced-repetition items, and contextual recall cues live *alongside or inline with* the subjects, not in detached admin widgets.
4. **On-Demand Starmo & Starsea** — Appears only when contextually useful (e.g., detected forgetting risk, exam proximity, or new-student welcome) as a quiet whisper trigger that opens an on-demand guidance drawer.
5. **Secondary Space for XP, Levels, Streaks & Analytics** — Quiet avatar progress ring (`Lv. 12 · 9d`) in the header/sidebar that opens a dedicated Progress & XP sheet or `/progress`, keeping the main study canvas 100% academic and calm.

### Preserved Technical Architecture (Zero New Backend Infrastructure)
Every element in all 3 concepts maps directly to existing Lock-in endpoints and caches:
- **Resume Last Sheet**: `progressApi.recentCatalogStudy` + local `getRecentOpenedCatalogSheets`
- **Subject Library + Direct Sheets**: `useCatalogMaterials` (cached catalog + sheet summaries)
- **Study Plan 3.0 Today**: `/api/v1/study-plan/v3/today`
- **Due Reviews & Recall**: `reviewApi.getBank` + `reviewApi.getQueue`
- **Starmo / Starsea Intelligence**: `intelligenceApi.recommendations` (`lockin:starmo-state-changed`)
- **Secondary XP & Streak**: `motivationApi.xpSummary` + `motivationApi.streakSummary`

---

## 4. Visual System Rethink (Not Just CSS Tweaks)

- **Typography**:
  - **Arabic**: `IBM Plex Sans Arabic` / `Readex Pro` — crisp medical-academic legibility with balanced diacritic breathing room and tabular numerals (`font-variant-numeric: tabular-nums`).
  - **English**: Distinct pairing per concept (`Newsreader` + `Inter` for Editorial Atlas; `Plus Jakarta Sans` + `JetBrains Mono` for Studio Desk; `Outfit` + `Inter` for Guided Flow).
- **4 Ergonomic Themes** (refined contrast & warmth for multi-hour medical study):
  - **Night** (`#0B0E14` deep slate-ink, `#131822` elevated paper, warm gold `#E8B94F` used *sparingly* as an academic highlighter)
  - **Day** (`#F7F7F5` crisp ceramic paper, `#FFFFFF` cards, refined royal indigo `#4F46E5`)
  - **Dawn** (`#F5F3EE` warm botanical linen, `#FCFBF8` cards, calm surgical teal `#0F766E`)
  - **Sunset** (`#F6F1F1` soft rose-parchment, `#FDFBFA` cards, deep plum-berry `#9D2F63`)
- **Custom Clinical Iconography**: Clean 1.6px-stroke geometric medical/dental line icons (tooth enamel, stethoscope/ECG, cell histology, capsule/pharmacology, neural/anatomy, flask/biochemistry) replacing heavy generic dashboard icons.
- **Independent Device Ergonomics**:
  - **Desktop (1440×900)**: Maximized reading canvas with zero wasted voids.
  - **iPad (820×1180)**: Touch-first split/grid with comfortable 44px+ hit targets, no cramped sidebar squeeze.
  - **Phone (390×844)**: Single-column calm flow, sticky/compact resume action, 4-tab floating bottom bar, `0px` horizontal overflow.

---

## 5. The 3 Radically Different Design Concepts

| Concept | Archetype | Desktop Shell | Signature Interaction | Best For |
|---|---|---|---|---|
| **A. Editorial Atlas** (`أطلس المعرفة`) | Apple Books × AMBOSS | Slim 68px icon rail + Asymmetric Reading Desk (70% Subject Library / 30% Today's Study Stream) | Architectural book-spine subject cards with expandable direct Sheet shelves + quiet Starmo whisper | Students who want calm, book-like academic clarity for long late-night study |
| **B. Studio Desk** (`مكتب الدراسة`) | Goodnotes 6 × RemNote | Collapsible Subject Binder (228px) + Sheet-First Subject Studio + Collapsible Recall/Starmo Inspector | Tactile subject folders displaying live sheet rows directly inside; iPad/Phone mini-player Resume Dock | Heavy iPad/tablet & desktop note-takers who jump rapidly across sheets and recall |
| **C. Guided Flow** (`المسار الموجّه`) | Coursera × Quizlet × AMBOSS | Zero-sidebar centered Top-Nav Shell (`max-width: 1180px`) | Unified Resume + Study Plan 3.0 command ribbon above a spacious 3-column Subject & Direct-Sheets Matrix | Students who want the cleanest, airiest modern web app with zero sidebar chrome |
