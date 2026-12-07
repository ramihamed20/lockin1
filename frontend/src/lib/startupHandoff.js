export function installStartupHandoff(root) {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const hadInert = root.inert;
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
    // Mark exiting immediately so CSS sets pointer-events: none and never
    // blocks the ready screen while the brand signature fades out.
    intro.dataset.exit = "";
    exitTimer = window.setTimeout(() => intro.remove(), 440);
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
    // Hand off as soon as the application is ready; never enforce a decorative
    // minimum wait that blocks interaction with the loaded screen.
    releaseIntro(false);
  }

  reducedMotion.addEventListener("change", handoff);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", onPageHide, { once: true });
  observer.observe(root, { childList: true, subtree: true });
  handoff();
}
