(() => {
  const intro = document.getElementById("startup-intro");
  const recovery = document.querySelector("[data-recovery-page]");
  let locale = document.documentElement.lang || navigator.language || "en";
  try { locale = localStorage.getItem("lock-in.locale") || locale; } catch { /* Storage may be unavailable. */ }
  const ar = locale.startsWith("ar");
  const updateRecovery = (failed = false) => {
    if (!recovery) return;
    recovery.lang = ar ? "ar" : "en";
    recovery.dir = ar ? "rtl" : "ltr";
    const boot = recovery.hasAttribute("data-recovery-boot");
    const title = recovery.querySelector("[data-recovery-title]");
    const description = recovery.querySelector("[data-recovery-description]");
    const retry = recovery.querySelector("[data-recovery-retry]");
    const slow = boot && !failed;
    title.textContent = slow
      ? (ar ? "لا يزال Lock-in قيد الفتح" : "Still opening Lock-in")
      : (ar ? (boot ? "تعذر فتح Lock-in" : "Lock-in غير متاح مؤقتاً") : (boot ? "Could not open Lock-in" : "Lock-in is temporarily unavailable"));
    description.textContent = slow
      ? (ar ? "يستغرق التحميل وقتاً أطول من المعتاد. يمكنك الانتظار أو إعادة التحميل." : "Loading is taking longer than usual. You can wait or reload.")
      : (ar ? "تحقق من اتصالك بالإنترنت وحاول مجدداً بعد قليل." : "Check your connection and try again shortly.");
    retry.textContent = slow ? (ar ? "إعادة التحميل" : "Reload") : (ar ? "حاول مجدداً" : "Try again");
  };
  updateRecovery();
  if (recovery?.hasAttribute("data-recovery-boot")) {
    recovery.querySelector("[data-recovery-retry]").addEventListener("click", event => {
      event.preventDefault();
      // Only a deliberate action reloads. Never delete local data or caches.
      window.location.reload();
    });
  }
  if (!intro) return;

  // An entry script or its module graph can fail before React ever starts.
  // The CSS-only watchdog offers a neutral wait/reload action when no
  // definitive failure is known, including when this script never loads.
  // Explicit state avoids relying on animated visibility inheritance in
  // WebKit; CSS is still the fallback if this script cannot run at all.
  setTimeout(() => {
    if (intro.isConnected && !intro.hasAttribute("data-exit") && intro.dataset.recovery !== "visible") {
      intro.dataset.recovery = "waiting";
    }
  }, 20_000);
  const showRecovery = () => {
    if (!intro.isConnected || intro.hasAttribute("data-exit")) return;
    updateRecovery(true);
    intro.dataset.recovery = "visible";
    intro.dataset.motion = "still";
    intro.removeAttribute("role");
    intro.removeAttribute("aria-label");
  };
  window.addEventListener("error", event => {
    const target = event.target;
    if (target instanceof HTMLScriptElement && target.type === "module") showRecovery();
  }, true);

  // Use the last resolved theme while the app restores its settings.
  try {
    const theme = localStorage.getItem("lock-in.theme");
    if (["day", "dawn", "sunset"].includes(theme)) intro.dataset.theme = "light";
    if (theme === "night") intro.dataset.theme = "dark";
  } catch { /* System appearance works when storage is unavailable. */ }

  let fallback;
  const still = () => {
    clearTimeout(fallback);
    intro.dataset.motion = "still";
  };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    still();
    return;
  }
  intro.querySelector(".signature-reflection")?.addEventListener("animationend", still, { once: true });
  intro.dataset.motionStarted = String(performance.now());
  intro.dataset.motion = "play";
  // The final reflection ends at 2700ms. Recover if its animationend
  // is suppressed by the browser or a motion preference changes.
  fallback = setTimeout(still, 3000);
})();
