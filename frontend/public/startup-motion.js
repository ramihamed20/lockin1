(() => {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  // Use the last resolved theme while the app restores its settings.
  try {
    const motion = localStorage.getItem("lockin.motion.preference.v1");
    if (motion === "light" || motion === "reduced") intro.dataset.motionPreference = motion;
    const theme = localStorage.getItem("lock-in.theme");
    if (["day", "dawn", "sunset"].includes(theme)) intro.dataset.theme = "light";
    if (theme === "night") intro.dataset.theme = "dark";
  } catch { /* System appearance works when storage is unavailable. */ }

  const still = () => { intro.dataset.motion = "still"; };
  const connection = navigator.connection;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || intro.dataset.motionPreference || navigator.onLine === false
      || connection?.saveData || ["slow-2g", "2g"].includes(connection?.effectiveType)) {
    still();
    return;
  }

  if (!getComputedStyle(intro).getPropertyValue("--signature-rate").trim()) {
    still();
    return;
  }

  intro.querySelector(".signature-reflection")?.addEventListener("animationend", still, { once: true });
  intro.dataset.motionStarted = String(performance.now());
  intro.dataset.motion = "play";
})();
