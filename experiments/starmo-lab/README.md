# Starmo Animation Lab (0.1.6)

**Experimental, local-only.** No production route, backend changes, student API, feature flag, service worker, or dependency changes to the Lock-in frontend. Do not merge/deploy as a replacement companion. This branch is for design review and benchmarking only.

## Start

From a clean checkout of this branch, with Node 24 (as required by Lock-in) and npm:

```sh
git switch preview/starmo-animation-lab-20261208
cd experiments/starmo-lab
npm install --workspaces=false
npm run dev
```

Open http://127.0.0.1:5051/ locally. Keep this separate from the main app. The experiment has its own pinned direct dependencies. Generate and commit a dedicated lockfile only after a successful installation and review. The dev server binds to loopback deliberately. Do not expose it through the production tunnel.

## What is actually implemented

- A: existing `createOriginalCompanionPlayer` and unchanged source PNG, including its existing expression and motion tables.
- C: PixiJS 8 WebGL mesh prototype. Uses the same original PNG, five masks, pivot points and expression timelines. An 8×8 subdivision per part provides gentle bending for hands and tail; extra breathing and sway are layered on top. It is **not** a complete skeletal or facial rig. No recoloring or replacement artwork. A fixed 512×512 surface and selectable 30/60 draw cap. WebGL initialization failure shows the original still.
- B: real Rive canvas runtime and local .riv picker. No Starmo .riv artifact is provided yet. The column remains explicitly unavailable until a file is loaded, and reports missing animations instead of impersonating Rive with another engine. The selected file is not uploaded. The Rive WASM is intended to be loaded from the installed package locally.
- Both characters; shared idle/invite/speaking/thinking/saved/settle controls; pause; document visibility and reduced-motion handling; draw-count measurement and Pixi CPU submission timing.

## Rive authoring gate

Official setup: https://rive.app/agents and https://rive.app/docs/cli/getting-started

Use the Rive CLI/editor on a network-enabled workstation. Installation and export may require the official tool and a Rive account. Do not commit credentials or change billing without owner approval.

1. Import the approved boy.png and girl.png from frontend/src/assets/study-companion/. Use original-motion.js as a reference for layer masks and pivots, retaining original proportions and colors.
2. Create separate Starmo and Starsea artboards or files. Use the original raster parts and mesh weights, not a replacement vector drawing. Refine seam overlaps by visual inspection; isolate pupils/eyelids and mouth only after reviewing the source art.
3. Add named animations: idle, invite, speaking, thinking, saved, settle. Export an actual .riv for each character. Validate loading and named playback in the B column. The current adapter intentionally tests named timeline playback, not state-machine data binding; add that adapter after the rig is validated.
4. Keep editable source (RML/REV plus required assets) and exported .riv in a reviewed follow-up commit. Check Rive export watermark/splash and applicable terms before deciding on production usage.

## Acceptance checklist (not yet executed)

- [ ] npm install, npm run build; inspect all generated assets; no remote runtime fetches or student API calls.
- [ ] Chrome desktop and Android, Safari/WebKit and physical iPad/iPhone; load each character; verify exact face, proportions, original colors, no clipping or seam gaps.
- [ ] All six states, repeated rapidly; switch character and pause during every state; no orphan RAF or WebGL contexts; background and resume.
- [ ] Reduced motion starts paused; user may explicitly opt in. Check keyboard controls and responsive narrow view.
- [ ] Rive valid/invalid files, missing names, unload and rapid replacement; confirm same art and no external asset dependency.
- [ ] Measure A/C/B individually after warmup, not just simultaneous display. Record device, browser, battery state, renderer, artboard scale and actual draw rate. 30/60 labels are target caps, not guaranteed display refresh rates.
- [ ] Profile CPU, memory, GPU, startup payload, long tasks, and dropped frames. Pixi CPU submission timing is **not GPU rendering time**. Current UI does not measure actual memory or GPU use, and original metrics count clearRect calls rather than presented frames.
- [ ] Test the chosen renderer on a separate integration branch with the actual PDF workspace, including pen, zoom, page transitions and Active Study. Target no meaningful regression from baseline; compare p95 input delay, long tasks and draw-rate under load on low-memory devices. Keep still fallback.
- [ ] Owner approves appearance and benchmark evidence before any integration or staging release. No production authorization implied.

## Current validation status

Source was inspected and the main module was syntax-parsed with imports excluded. npm installation, actual browser build, Rive asset generation, visual QA and runtime benchmarks were not performed in the authoring environment: network access to external downloads was unavailable. Treat as unverified experiment, not a completed animation engine.

References: https://pixijs.com/8.x/guides/components/scene-objects/mesh ; https://rive.app/docs/runtimes/web/rive-parameters .
