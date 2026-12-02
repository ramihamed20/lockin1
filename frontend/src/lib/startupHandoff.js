const SIGNATURE_HOLD_MS = 3200;

export function installStartupHandoff(root) {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const started = Number(intro.dataset.motionStarted);
  const hadInert = root.inert;
  if (Number.isFinite(started) && !reducedMotion.matches) root.inert = true;

  let waitForSignature = 0;
  const observer = new window.MutationObserver(handoff);

  function handoff() {
    // A session or route-chunk placeholder is part of the original opening.
    // The PWA install and recovery screens are usable views in their own right.
    const view = root.querySelector(".pwa-app-root")?.firstElementChild;
    const installScreen = root.querySelector(".pwa-launch-screen");
    if (!installScreen && (!view || view.hasAttribute("data-startup-pending"))) return;

    const recovery = installScreen || view?.classList.contains("startup-shell");
    const remaining = started + SIGNATURE_HOLD_MS - window.performance.now();
    if (!recovery && !reducedMotion.matches && remaining > 0) {
      if (!waitForSignature) {
        waitForSignature = window.setTimeout(() => {
          waitForSignature = 0;
          handoff();
        }, remaining);
      }
      return;
    }

    observer.disconnect();
    reducedMotion.removeEventListener("change", handoff);
    window.clearTimeout(waitForSignature);
    root.inert = hadInert;
    if (reducedMotion.matches || intro.dataset.motionPreference === "reduced") {
      intro.remove();
      return;
    }

    intro.addEventListener("transitionend", (event) => {
      if (event.target === intro && event.propertyName === "opacity") intro.remove();
    });
    intro.dataset.exit = "";
    // Background tabs can suppress transitionend. This only removes the
    // fading overlay and never delays interaction with the ready route.
    window.setTimeout(() => intro.remove(), 480);
  }

  reducedMotion.addEventListener("change", handoff);
  observer.observe(root, { childList: true, subtree: true });
}
