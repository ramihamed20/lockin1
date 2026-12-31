// Keep this slightly longer than the 640ms CSS crossfade. It is a
// cleanup fallback, not a delay before the ready app becomes interactive.
const INTRO_EXIT_FALLBACK_MS = 800;

export function installStartupHandoff(root) {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const hadInert = root.inert;
  if (intro.dataset.motion === "play") root.inert = true;

  let exitTimer = 0;
  let done = false;
  const observer = new window.MutationObserver(handoff);

  function releaseIntro(immediate) {
    if (done) return;
    done = true;
    observer.disconnect();
    reducedMotion.removeEventListener("change", handoff);
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    root.inert = hadInert;
    if (immediate) {
      window.clearTimeout(exitTimer);
      intro.remove();
      return;
    }
    intro.addEventListener("transitionend", (event) => {
      if (event.target === intro && event.propertyName === "opacity") {
        window.clearTimeout(exitTimer);
        intro.remove();
      }
    });
    intro.dataset.exit = "";
    intro.setAttribute("aria-hidden", "true");
    // Background tabs can suppress transitionend. This only removes the
    // fading overlay and never delays interaction with the ready route.
    exitTimer = window.setTimeout(() => intro.remove(), INTRO_EXIT_FALLBACK_MS);
  }

  function usableView() {
    const view = root.querySelector(".pwa-app-root")?.firstElementChild;
    return root.querySelector(".pwa-launch-screen, [data-root-recovery]") ||
      (view && !view.hasAttribute("data-startup-pending") ? view : null);
  }

  function onVisibility() {
    if (document.hidden && usableView()) {
      releaseIntro(true);
    }
  }

  function onPageHide() {
    if (usableView()) releaseIntro(true);
  }

  function handoff() {
    // A session or route-chunk placeholder is part of the original opening.
    // The PWA install and recovery screens are usable views in their own right.
    if (!usableView()) return;

    // Finish the original signature before starting its crossfade, even
    // when the route has already rendered behind it. Reduced motion and
    // background tabs bypass the animation rather than holding the route.
    const immediate = reducedMotion.matches || document.hidden || intro.dataset.recovery === "visible";
    if (!immediate && intro.dataset.motion === "play") return;
    releaseIntro(immediate);
  }

  reducedMotion.addEventListener("change", handoff);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide, { once: true });
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-startup-pending"] });
  observer.observe(intro, { attributes: true, attributeFilter: ["data-motion"] });
  handoff();
}
