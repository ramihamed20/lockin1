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
  const connection = navigator.connection;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced || document.hidden || navigator.onLine === false
      || connection?.saveData || ["slow-2g", "2g"].includes(connection?.effectiveType)) {
    still();
    return;
  }

  try {
    const key = "lock-in.signature-seen";
    if (sessionStorage.getItem(key)) {
      still();
      return;
    }
    // A late script should leave the already visible artwork in place.
    const lockup = intro.querySelector(".signature-lockup");
    if (!lockup || Number(getComputedStyle(lockup).opacity) >= 1) {
      still();
      return;
    }
    sessionStorage.setItem(key, "1");
  } catch {
    // Without writable session storage, use the static mark on each visit.
    still();
    return;
  }

  intro.querySelector(".signature-reflection")?.addEventListener("animationend", still, { once: true });
  intro.dataset.motionStarted = String(performance.now());
  intro.dataset.motion = "play";
})();
