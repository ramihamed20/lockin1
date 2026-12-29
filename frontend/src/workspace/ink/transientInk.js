/**
 * Ink that is never saved, drawn by the Pointer pen as a glowing line. A stroke
 * stays fully visible while the pen is down and for TRANSIENT_HOLD_MS after the
 * last lift, then fades out over TRANSIENT_FADE_MS. Writing again inside the
 * hold restarts it for everything still on screen, so a word or a sentence
 * vanishes together once the student stops.
 *
 * It never becomes an annotation, an undo step or a sync write. The store is a
 * plain object so the workspace can feed it from pointer events without React
 * renders; TransientInkCanvas subscribes to it and paints.
 */

export const TRANSIENT_INK_KIND = Object.freeze({ POINTER: "pointer" });
export const TRANSIENT_PEN_PROFILES = new Set(Object.values(TRANSIENT_INK_KIND));

/**
 * Pen profiles that were retired, mapped to the pen that replaced them. The
 * glowing Neon pen became Pointer, so a remembered Neon choice opens Pointer.
 */
const RETIRED_PEN_PROFILES = Object.freeze({ neon: TRANSIENT_INK_KIND.POINTER });

/** The current name of a remembered pen profile. */
export function currentPenProfile(profile) {
  return RETIRED_PEN_PROFILES[profile] || profile;
}

/** How long ink stays fully visible after the pen stops. */
export const TRANSIENT_HOLD_MS = 1100;
/** How long the fade-out takes once the hold is over. */
export const TRANSIENT_FADE_MS = 550;

/** The colour each pen starts with before the student picks one. */
export const TRANSIENT_DEFAULT_COLOR = Object.freeze({
  [TRANSIENT_INK_KIND.POINTER]: "#ff2d55"
});

// Bound continuous scribbling, including strokes held alive by subsequent taps.
const MAX_STROKES = 64;
const MAX_POINTS = 2048;
const clamp01 = (value) => Math.min(1, Math.max(0, value));

/** Opacity of a stroke: full until its `fadeAt`, then fading out. */
export function transientAlpha(stroke, now) {
  return stroke.fadeAt === null ? 1 : clamp01(1 - (now - stroke.fadeAt) / TRANSIENT_FADE_MS);
}

/** Whether a stroke has nothing left to show and can be dropped. */
export function transientStrokeExpired(stroke, now) {
  return stroke.fadeAt !== null && now - stroke.fadeAt >= TRANSIENT_FADE_MS;
}

const now = () => (typeof window !== "undefined" && window.performance ? window.performance.now() : Date.now());

export function createTransientInk({ clock = now } = {}) {
  /** @type {Array<{ kind: string, page: any, color: string, width: number, points: Array<{ x: number, y: number, t: number }>, fadeAt: number | null, live: boolean }>} */
  let strokes = [];
  let active = null;
  const listeners = new Set();
  const notify = () => { for (const listener of listeners) listener(); };

  // Ink that has not started fading waits for the pen to stop; ink already
  // fading carries on and is never pulled back to full opacity.
  const holdPending = (time) => {
    for (const stroke of strokes) if (stroke.fadeAt === null || stroke.fadeAt > time) stroke.fadeAt = null;
  };
  const scheduleFade = (time) => {
    for (const stroke of strokes) if (stroke.fadeAt === null || stroke.fadeAt > time) stroke.fadeAt = time + TRANSIENT_HOLD_MS;
  };

  return {
    begin({ kind, page, color, width, point }) {
      const time = clock();
      holdPending(time);
      // `live` marks the one stroke under the pen; held strokes are not live.
      active = { kind, page, color, width, points: [], fadeAt: null, live: true };
      strokes.push(active);
      if (strokes.length > MAX_STROKES) strokes.shift();
      if (point) active.points.push({ x: point.x, y: point.y, t: time });
      notify();
    },
    extend(points) {
      if (!active || !points?.length) return;
      const time = clock();
      for (const point of points) {
        const last = active.points.at(-1);
        if (last && point.x === last.x && point.y === last.y) continue;
        // Thin older samples in place of losing the beginning of a long line.
        if (active.points.length >= MAX_POINTS) {
          active.points = active.points.filter((_, index) => index >= MAX_POINTS / 2 || index % 2 === 0);
        }
        active.points.push({ x: point.x, y: point.y, t: time });
      }
      notify();
    },
    end() {
      if (!active) return;
      active.live = false;
      active = null;
      scheduleFade(clock());
      notify();
    },
    clear() {
      strokes = [];
      active = null;
      notify();
    },
    /** Drops finished strokes and returns what is still visible on `page`. */
    visible(page, time = clock()) {
      strokes = strokes.filter((stroke) => !transientStrokeExpired(stroke, time));
      return strokes.filter((stroke) => stroke.page === page);
    },
    isDrawing() {
      return active !== null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    now: clock
  };
}
