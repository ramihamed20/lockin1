# Lock-in signature motion

The app uses **Signature Reveal**. The L is revealed around its bend, the arch follows, and the cap and bookmark are exposed by separate clipping shapes. The tassel settles around its attachment point. A single clipped reflection crosses the emblem as the Lock-in lettering appears. The complete preview uses a 3.60-second timeline, including the hold at the end.

The production opening plays on each full document load. React can restore the session and render its first route underneath the opening. The 3.20-second logo sequence and the first usable route must both be ready before the handoff. A 400 ms dissolve reveals the live route while the lockup lifts slightly. Slow loads hold on the complete mark. Recovery and installation UI can appear as soon as they commit. Reduced motion, data saving, and offline starts use the still mark and skip the minimum hold. Vite inlines the original transparent artwork and Workbox precaches the startup CSS and script.

## Independent review

From `frontend`, build a portable page and open the resulting HTML in a browser:

```sh
node scripts/build-brand-motion-preview.mjs /tmp/Lock-in-Motion-Preview.html
```

The page includes model selection, a replay button, dark and light themes, normal and half-speed playback, and desktop and phone layouts. The build embeds its resources for offline review. The comparison scores are design judgments.

| Model | Standard runtime | Choreography |
| --- | ---: | --- |
| Signature Reveal | 3.60 s | Connected stroke reveals, a hinged tassel, warm reflection, and sequential lettering |
| Golden Formation | 3.45 s | The gold details appear first, then the cap and monogram form in reverse order |
| Cinematic Assembly | 3.85 s | Each part opens around a distinct pivot before the shared metallic reflection |
| Precision Mask Reveal | 3.25 s | Staggered hard-edged masks cut across the silhouette |
| Luxury Minimal Reveal | 3.05 s | A stationary silhouette materializes with a short, controlled reflection |

## Research and implementation choices

| Source | Review and relevance |
| --- | --- |
| [GSAP](https://github.com/greensock/GSAP) | The timeline, stagger and DrawSVG concepts informed the overlapping beats. GSAP uses its own no-charge [standard license](https://gsap.com/standard-license/). A runtime timeline engine would add work to this fixed pre-React sequence. |
| [Anime.js](https://github.com/juliangarnier/anime) | MIT. The path drawing utilities informed per-part normalized path lengths. Those values are native SVG attributes in the shipped sequence. |
| [Motion](https://github.com/motiondivision/motion) | MIT. Reviewed its native-animation approach and kept the opening independent of React and the app's existing Motion dependency. |
| [Vivus](https://github.com/maxwellito/vivus) | MIT. Its staggered dash-offset drawing informed the L and arch. Lock-in animates two centerlines in masks over filled artwork. |
| [Vivus Instant](https://github.com/maxwellito/vivus-instant) | The public demo informed the portable SVG/CSS review format. The project license could not be verified from its readme, so the demo source was used as a reference only. |
| [Lottie Web](https://github.com/airbnb/lottie-web) | MIT. Reviewed its SVG and canvas renderers. A JSON asset and player would add unnecessary request and rendering work here. |
| [rafgraph/rafgraph](https://github.com/rafgraph/rafgraph) and [nickzuber/meteor](https://github.com/nickzuber/meteor) | The supplied repository URLs returned 404 through the GitHub API, so no implementation or license could be verified. |
| [Lazy Line Painter](https://github.com/merri-ment/lazy-line-painter) | MIT. Compared its path timing and drawing controls with the simpler native SVG path-length approach. |
| [Fancy SVG Letter Animation](https://github.com/codrops/FancyLetterAnimation) | The example informed overlapping letter timing. Its Codrops terms restrict redistribution of the demo as-is. |
| [SVG CSS Logo Animation](https://github.com/vydimitrov/svg-css-logo-animation) | MIT. Demonstrates a logo reveal using CSS and separate vector parts. |
| [Rough Notation](https://github.com/rough-stuff/rough-notation) | MIT. Reviewed its path reveal approach. Its hand-drawn treatment is outside Lock-in's precise geometry. |
| [MDN SVG clipping](https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/clipPath) and [web.dev animation performance](https://web.dev/articles/animations-overview) | Clipping confines the reflection to the emblem. The handoff uses opacity on the backdrop and opacity and transform on the lockup. SVG mask painting is limited to the small logo surface. |

The shipped markup and choreography are authored for Lock-in with SVG and CSS. The independent recording uses the Web Animations API to seek the same CSS timeline frame by frame. No animation package, player, video, or additional font is loaded on startup.

## Targeted checks

```sh
node --test --test-name-pattern='single static startup|motion lockup|runtime fetch listener skips' tests/pwa-icons.test.js
pnpm exec playwright test e2e/auth.spec.js --grep 'static signature|animated signature|session failure|offline start'
```

The auth spec requires the repository's normal E2E build.
