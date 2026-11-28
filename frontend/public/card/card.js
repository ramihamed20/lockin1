(() => {
  const scenes = [...document.querySelectorAll("main > .scene")];
  const tour = document.querySelector(".tour");
  const locale = document.querySelector(".locale");
  const previous = tour.querySelector("[data-previous]");
  const next = tour.querySelector("[data-next]");
  const position = tour.querySelector("[data-position]");
  const total = tour.querySelector("[data-total]");
  const play = tour.querySelector("#play");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const localeURL = new URL(locale.href);
  const interval = 5000;
  let current = -1;
  let playback = null;
  let frame = null;

  function updateScene() {
    frame = null;
    const readingLine = Math.min(window.innerHeight * 0.44, 340);
    const visible = scenes.findIndex((scene) => scene.getBoundingClientRect().bottom > readingLine);
    const index = visible < 0 ? scenes.length - 1 : visible;
    if (index === current) return;

    scenes[current]?.removeAttribute("data-current");
    current = index;
    scenes[index].setAttribute("data-current", "");
    position.textContent = String(index + 1);
    previous.disabled = index === 0;
    next.disabled = index === scenes.length - 1;
    localeURL.hash = index === 0 ? "" : scenes[index].id;
    locale.href = localeURL.href;
  }

  function schedule() {
    if (frame === null) frame = requestAnimationFrame(updateScene);
  }

  function showScene(index) {
    scenes[index].scrollIntoView({ block: "start", behavior: reducedMotion.matches ? "instant" : "smooth" });
  }

  function stop() {
    if (playback === null) return;
    clearTimeout(playback);
    playback = null;
    play.textContent = play.dataset.play;
  }

  function step(index) {
    if (index === scenes.length - 1) {
      stop();
      return;
    }
    playback = setTimeout(() => {
      showScene(index + 1);
      step(index + 1);
    }, interval);
  }

  play.addEventListener("click", () => {
    if (playback !== null) {
      stop();
      return;
    }
    const start = current === scenes.length - 1 ? 0 : current;
    showScene(start);
    play.textContent = play.dataset.stop;
    step(start);
  });

  previous.addEventListener("click", () => {
    stop();
    if (current > 0) showScene(current - 1);
  });

  next.addEventListener("click", () => {
    stop();
    if (current < scenes.length - 1) showScene(current + 1);
  });

  document.addEventListener("toggle", (event) => {
    if (event.target.matches?.(".feature-more")) { stop(); schedule(); }
  }, true);
  addEventListener("scroll", schedule, { passive: true });
  addEventListener("resize", schedule);
  addEventListener("wheel", stop, { passive: true });
  addEventListener("pointerdown", (event) => {
    if (!tour.contains(event.target)) stop();
  }, { passive: true });
  addEventListener("keydown", (event) => {
    if (event.key === " " && tour.contains(event.target)) return;
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Escape", " "].includes(event.key)) stop();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  reducedMotion.addEventListener("change", stop);

  total.textContent = String(scenes.length);
  updateScene();
  tour.hidden = false;
  document.documentElement.dataset.tour = "";
})();
