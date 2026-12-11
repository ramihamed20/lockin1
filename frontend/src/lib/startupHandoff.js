const SIGNATURE_HOLD_MS = 3200;
// Keep this slightly longer than the 520ms CSS transition. It is a
// cleanup fallback, not a delay before the ready app becomes interactive.
const INTRO_EXIT_FALLBACK_MS = 640;

export function installStartupHandoff(root) {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const started = Number(intro.dataset.motionStarted);
  const hadInert = root.inert;
  if (Number.isFinite(started)) root.inert = true;

  let waitForSignature = 0;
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
    window.clearTimeout(waitForSignature);
    root.inert = hadInert;
    if (immediate || reducedMotion.matches || document.hidden) {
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
    // Background tabs can suppress transitionend. This only removes the
    // fading overlay and never delays interaction with the ready route.
    exitTimer = window.setTimeout(() => intro.remove(), INTRO_EXIT_FALLBACK_MS);
  }

  function onVisibility() {
    if (document.hidden && root.querySelector(".pwa-app-root")?.firstElementChild) {
      releaseIntro(true);
    }
  }

  function onPageHide() {
    releaseIntro(true);
  }

  function handoff() {
    // A session or route-chunk placeholder is part of the original opening.
    // The PWA install and recovery screens are usable views in their own right.
    const view = root.querySelector(".pwa-app-root")?.firstElementChild;
    const installScreen = root.querySelector(".pwa-launch-screen");
    if (!installScreen && (!view || view.hasAttribute("data-startup-pending"))) return;

    const remaining = started + SIGNATURE_HOLD_MS - window.performance.now();
    if (!reducedMotion.matches && !document.hidden && remaining > 0) {
      if (!waitForSignature) {
        waitForSignature = window.setTimeout(() => {
          waitForSignature = 0;
          handoff();
        }, remaining);
      }
      return;
    }

    releaseIntro(false);
  }

  reducedMotion.addEventListener("change", handoff);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide, { once: true });
  observer.observe(root, { childList: true, subtree: true });
  handoff();
}
