export function installStartupHandoff(root) {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  const observer = new window.MutationObserver(() => {
    // The first React commit can be a session or route-chunk fallback. Keep
    // this same DOM surface until real content or the existing error UI commits.
    const view = root.querySelector(".pwa-app-root")?.firstElementChild;
    if (!root.querySelector(".pwa-launch-screen") && (!view || view.hasAttribute("data-startup-pending"))) return;

    observer.disconnect();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches
        || window.performance.now() - Number(intro.dataset.motionStarted ?? 0) < 170) {
      intro.remove();
      return;
    }

    intro.dataset.exit = "";
    intro.addEventListener("transitionend", (event) => {
      if (event.target === intro) intro.remove();
    });
    // Background tabs and style failures can suppress transitionend. The
    // overlay never captures input, including during this cleanup window.
    window.setTimeout(() => intro.remove(), 230);
  });

  observer.observe(root, { childList: true, subtree: true });
}
