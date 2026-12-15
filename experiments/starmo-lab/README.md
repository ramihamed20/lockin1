# Starmo Animation Lab · 0.1.6

Local experimental lab intended for branch 0.1.6. No production route, API, credentials, service worker, main-app dependency or student-data changes.

## Fast preview — no package install

From the repository root:
```sh
git fetch origin
git switch 0.1.6
git pull --ff-only origin 0.1.6
node experiments/starmo-lab/serve-offline.mjs
```
Open http://127.0.0.1:5051/. Only explicit source assets are served over loopback. Original Canvas and Living Canvas V2 use the actual boy/girl PNGs. Test ten states, mouse/touch head response, breathing, secondary movement, 30/60 cap, reduced motion, isolated 10-second A/D benchmarks, JSON report. No network or npm dependency.

## Full lab (A/B/C)

Stop the offline server first. In experiments/starmo-lab:
```sh
npm install --workspaces=false
npm run dev
```
Open http://127.0.0.1:5051/. A is the existing renderer, B is real Rive runtime with a local file picker or auto-detected local export, C is the PixiJS 8 mesh prototype. The fourth engine D is available at /offline.html or via the zero-dependency server above. Direct dependency versions are pinned; a lockfile and browser build still require a successful installation. No external CDN fallback is intended.

## Rive authoring and export

The generator uses the same approved PNGs, five masks/pivots, and existing animation timeline. It crops transparent sprites using Pillow and writes actual RML projects with named idle/invite/speaking/thinking/saved/settle timelines at 60fps, sampled every 10 frames. It retains image colors, approximates the original affine transform, and does not repaint the face. This is an editable raster rig prototype, **not** a complete mesh/face rig. Export names are explicitly enabled for CLI 1.10+. A file is not claimed to be valid until the Rive compiler accepts it.

On a network-enabled machine, install Pillow in an isolated Python environment if necessary (set PYTHON to its executable). Install Rive CLI per https://rive.app/docs/cli/getting-started; check `rive doctor`.

```sh
cd experiments/starmo-lab
npm run rive:prepare
npm run rive:verify
```
This writes rive-source/boy and rive-source/girl, runs the compiler, inspects each project and saves a preview PNG. Fix any schema errors, inspect the artwork and all timelines visually. Official example for Image/ImageAsset: https://github.com/rive-app/rive-wasm/blob/master/js/test/assets/low_alpha_image/scene.rml .

Only after the owner explicitly approves signing in/export (and any applicable Rive terms):
```sh
rive login
npm run rive:export
```
Exports locally to public/rigs/boy.riv and girl.riv for the full lab. No web publishing is used. No account or billing changes are made by the scripts. Generated files are ignored by default: after verification, review and intentionally commit the editable source and actual signed assets if desired. No fake Rive assets included.

## Test gates

```sh
node --test experiments/starmo-lab/motion-core.test.mjs
```
From the repository root. Covers both characters, original rig keyframes, all ten states, interrupted/invalid timing, bounded pointer response and deterministic motion.

- Run the full npm build in the lab; test Chrome, WebKit and physical iPhone/iPad/Android. Compare pixels to original, seams, clipping, state transitions, visibility, pause, reduced motion, asset-load failures. Test exported Rive files and missing animation names.
- Benchmark each engine in isolation, record actual draw rate, long tasks, CPU, memory, GPU, battery and dropped frames. UI reports draw calls, not presented frames, and CPU submission is not GPU timing. Compare in the real PDF reader before any integration.
- No facial rig added: head follows pointer in D; pupils, eyelids and mouth still require approved separately masked source features. D uses cached raster crops and affine secondary motion, not a deformable skeletal mesh. C is a mesh prototype.
- Owner visual approval and staging-only validation required before choosing an engine. Do not merge into main or deploy. Merging the isolated lab into 0.1.6 does not activate a renderer in the product.

## Current validation

Source-level finite-number check: 24,000 part-transform samples passed using existing motion data for both characters. JavaScript source syntax checks were performed on selected new modules. Dependency installation, browser rendering, npm build, Pillow asset generation, Rive compile/export and physical-device benchmarks remain unverified due to unavailable network/tooling in the authoring environment. No completed .riv binaries or production readiness claim. Rive CLI official setup confirms account-free local preview and account-required signed export: https://rive.app/docs/cli/getting-started .
