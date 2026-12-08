# Living Companion V2 — staging integration

The shared CompanionCharacter now selects a lazily loaded Canvas 2D candidate for local dev, builds identified by staging-<40 hex SHA>, and E2E fixture builds. The production renderer remains the original. Existing reader and profile controls, XP, permissions and data are unchanged. No new frontend dependencies, network service or asset downloads.

## Changes
- Cache five cropped original sprite masks, retain nearest-neighbor pixel art, add damped body/head/hand/tail motion and secondary affine motion. 30 draw/s target in reader; profile gestures may use 60 on devices reporting at least 4 logical processors. Not a guaranteed frame rate.
- Eye layers extracted from the approved 1254×1254 source pixels; masks use source colors and actual highlights. If either eye fails calibration, preserve the original face. Pointer/touch response is local to the existing character control. No new mouth, speech audio or viseme claim.
- When the character disappears, the document becomes hidden, or motion is disabled, destroy the renderer and release cropped surfaces. If candidate initialization or animation fails, return to the original renderer, otherwise the original still.
- Preserve original surface suppression during quizzes, PDF tools, and other reader panels. Additional correct/encourage/complete/sleepy motions are defined and tested, but not wired into Active Study events yet. No changes to student recommendation logic.
- Rive and Pixi remain separate experiments. No signed Rive binary or completed mesh rig.

## Validation
The authoring environment decoded both actual PNG files and verified four eye masks (Starmo: 38,012 and 38,057 eye pixels; Starsea: 28,611 and 28,764). Numeric checks and synthetic segmentation checks are included in frontend/tests/living-companion.test.js. Before promotion run:
- frontend unit tests, lint, typecheck, production build, browser E2E (both languages, narrow viewport, character swap, reduced motion, repeated gestures, failure fallback).
- Staging visual review using physical iPhone/iPad and Android; verify eyes, seams, image clarity, visibility and scrolling/inking PDF under load.
- Compare reader CPU/memory/frame time against original; obtain owner approval before changing production gate.

No device/bundle benchmark or full browser QA has been established by the authoring environment. Do not enable the production renderer until those checks pass.
