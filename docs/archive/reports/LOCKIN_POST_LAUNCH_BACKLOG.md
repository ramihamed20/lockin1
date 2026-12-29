# Lock-in Study Plan & Intelligence — Post-Launch Verification & Engineering Backlog

- **Branch:** `0.1.6` (Baseline `e6634cf`)
- **Preservation Commitment:** All **870 checklist items** (`374` Study Plan `SP-0001`–`SP-0374` + `496` Intelligence `LI-0001`–`LI-0496`) and all **62 verification packages** (`SP-P01`–`SP-P27` + `LI-P01`–`LI-P35`) remain 100% intact and unmerged/unmodified. No disabled feature code is deleted.

---

## 1. Temporarily Disabled Features for Tonight's MVP (Resume Post-Launch)

| Feature / Surface | Disabled Mechanism | Why Deferred Tonight | Checklist / Package IDs |
|---|---|---|---|
| **PersonalBundle Recovery UI (`PersonalBundleView`)** | `personal_bundle_deterministic = OFF` | Unseen MCQ key mismatch (`bundles.py:386`), unfiltered review items (`bundles.py:496`), undefined `.lm-*` CSS classes, 0 clickable jump links (`PersonalBundleView.jsx`). | `LI-0221`, `LI-0222`, `LI-0231`, `LI-0480` (`LI-P21`, `LI-P35`) |
| **Autonomous / Confirmed `PlanPatchProposal` Mutations** | Recommendation-Only MVP (hide patch apply/rollback UI) | `before_specs` rollback field loss (`intelligence_adapter.py:432`) + `SP-0015` auth fix (`QF-01`). | `SP-0232`, `SP-0015`, `LI-0258`–`LI-0262` (`SP-P19`, `LI-P23`) |
| **Proactive Starmo Nudges** | `starmo_proactive = OFF` | Same-day duplicate `intervention_id` nudge gap (`LI-0308`), snooze auto-resurface trap (`LI-0310`), client-trusted `focus_lockin` (`LI-0306`). | `LI-0303`–`LI-0310` (`LI-P26`) |
| **Google AI Gateway & Student GenAI (5 Flags)** | All 5 `google_ai_*` flags `OFF` + `GOOGLE_AI_STUDENT_APPROVED=False` | Legal approval pending; 0 frontend UI callers (`generateAIArtifact`, `explainAIMistake`, `smartSearch`); 0 prod embedding indexers (`index_content_embedding`). | `LI-0287`, `LI-0295`, `LI-0332`, `LI-0343`, `LI-0344`, `LI-0489` (`LI-P28`–`LI-P30`) |
| **Study Plan V3 Cloudflare AI Assistant & 48h Report** | `CohortRolloutRule(ai_enabled=False, assistant_enabled=False)`, `ai_monthly_budget_approved=False` | Over-8h confirm bypass (`assistant_v3.py:192`), hardcoded Starmo `boy` ignoring Starsea (`SP-0237`), 48h tick starvation (`analysis_v3.py:386`), `0 tasks` briefing wording (`SP-0267`). | `SP-0237`, `SP-0239`, `SP-0261`, `SP-0267`, `LI-0274`, `LI-0275` (`SP-P20`, `SP-P21`, `LI-P25`) |
| **Starmo Living 3.0 Extra Motions & `/starmo-lab`** | Staging-only `/starmo-lab`; basic companion in prod | `/starmo-lab` is 100% simulated; `STARMO_LIVING_MOTION_V2` extra Active Study hooks unwired; Focus still has separate Settings → `Smart Guidance` modal (`LI-0284`). | `LI-0284`, `LI-0324`, `LI-0325` (`LI-P25`, `LI-P27`) |
| **Historical Intelligence Backfill** | `history_backfill = OFF` | Run post-launch in controlled off-peak batches once live outbox & anchor coverage are validated. | `LI-0012`–`LI-0017`, `LI-0454` (`LI-P04`) |
| **Dormant Shadow Mode, Focus Start Rescue, Written Exams 2.0, Study Tools** | `shadow_mode=False`, `START_RESCUE_ENABLED=False`, `WRITTEN_EXAMS_ENABLED=False`, `STUDY_TOOLS_ENABLED=false` | Shadow mode has no comparison worker; Written AI has daily limit drift (`300` vs `100`) & 0 admin-grade events; Study Tools gated off in UI. | `SP-0007`, `SP-0209`, `LI-0033`, `LI-0352`, `LI-0382` (`SP-P01`, `SP-P17`, `LI-P06`, `LI-P31`) |
| **Motion 6.0 (`EXPRESSIVE_MOTION`)** | Staging SHA build gate (`vite.config.js:197`) | Preserved intact for staging verification (`SP-P25`, `LI-P35`); production runs stable Motion 5.2. | `SP-0338`–`SP-0344`, `LI-0487` (`SP-P25`, `LI-P35`) |

---

## 2. Post-Launch Engineering & Verification Roadmap (Resume Immediately After Stable Launch)

### Sprint +1 (Days 1–3 Post-Launch): Close High-Impact Known Defects
1. Fix `PersonalBundle` (`bundles.py:386` unseen MCQ key, `bundles.py:496` concept filter, `PersonalBundleView.jsx` CSS + clickable resource jump links) → enable `personal_bundle_deterministic`.
2. Fix `intelligence_adapter.py:432` rollback field loss (`before_specs`) → enable confirmed `PlanPatchProposal` apply/rollback.
3. Unify Starmo/Starsea UX: remove separate Focus Settings → `Smart Guidance` modal (`LI-0284`), fix `StudyPlanV3`/`AssistantDrawer` hardcoded `boy` (`SP-0237`, `LI-0275`), add `/memory` top-level Shell nav link (`LI-0490`), fix `Progress.jsx:139` `useI18n()`.
4. Fix Admin 3.0 `.a3-*` undefined CSS classes across all 4 Intelligence consoles (`LI-0481`) and register remaining 17 Intelligence models in Django Admin (`LI-0419`).
5. Wire missing live event producers: Study Plan V3 `record_v3_progress` (`LI-0042`, `LI-0267`), Review Bank Active Study mistakes (`review/services.py:278`, `LI-0039`, `LI-0390`), `AdminWrittenGradeView`/`AdminExamGradeView` (`LI-0032`, `LI-0034`), and `mark_anchors_for_reverification` (`LI-0088`).

### Sprint +2 (Week 1–2 Post-Launch): Core Algorithm & Operational Hardening
1. Add periodic Knowledge Decay Sweeper job for idle `>30d` concepts (`LI-0157`, `LI-0458`) and `DirtyConceptQueue` dead-letter retry cap (`LI-0465`).
2. Fix `StudentLearningProfile.last_activity_at` (Welcome-Back ramp, `SP-0099`), wire `workload_v3.bayesian_speed_multiplier` (`SP-0080`), fix `runner_v3.py` multi-plan mode coupling (`SP-0201`), fix `assistant_v3.py:192` over-8h confirm bypass (`SP-0239`), fix `analysis_v3.py` 48h tick starvation (`SP-0261`), and fix `notifications/reminders.py` 0-task wording (`SP-0267`).
3. Fix `apps.intelligence` registration in `PROTECTED_APP_ENTITLEMENTS` (`LI-0438`), add `google_ai_gateway`/`google_ai_starmo` to `system_configuration/catalog.py` (`LI-0420`), add `intelligence-scheduler` check to `scripts/staging/validate.py` (`LI-0424`), and reconcile `WRITTEN_AI_SITE_DAILY_LIMIT` (`300` vs `100`, `LI-0352`).

### Sprint +3+ (Ongoing): Resume Full 62-Package Verification Program (`0% → 100%`)
1. Resume **Study Plan** packages starting with owner sign-off on `SP-P01`, then `SP-P02` → `SP-P27`.
2. Resume **Lock-in Intelligence** packages starting with `LI-P01` → `LI-P35`.
3. Evaluate post-launch product roadmap items: Dedicated `SmartSession` (`LI-0373`–`LI-0375`), Mastery Trend History (`LI-0399`), Adaptive Strategy downstream consumption (`LI-0238`), Student Google AI legal sign-off & UI wiring (`LI-0332`, `LI-0489`), and P5 Instructor/Cohort Collective Intelligence (`LI-0401`).
