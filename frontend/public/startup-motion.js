(() => {
  const intro = document.getElementById("startup-intro");
  if (!intro) return;

  // Use the last resolved theme while the app restores its settings.
  try {
    const theme = localStorage.getItem("lock-in.theme");
    if (["day", "dawn", "sunset"].includes(theme)) intro.dataset.theme = "light";
    if (theme === "night") intro.dataset.theme = "dark";
  } catch { /* System appearance works when storage is unavailable. */ }

  const still = () => { intro.dataset.motion = "still"; };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    still();
    return;
  }
  intro.querySelector(".signature-reflection")?.addEventListener("animationend", still, { once: true });
  intro.dataset.motionStarted = String(performance.now());
  intro.dataset.motion = "play";
})();
