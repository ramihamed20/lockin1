/* global __APP_VERSION__, __E2E_CATALOG_MATERIALS__ */
import { useEffect, useRef, useState } from "react";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { createOriginalCompanionPlayer } from "../../lib/originalCompanion.js";
import { shouldUseLivingCompanion } from "../../lib/livingCompanionPolicy.js";

export const companionCharacters = {
  boy: { still: new URL("../../assets/study-companion/boy.webp", import.meta.url).href },
  girl: { still: new URL("../../assets/study-companion/girl.webp", import.meta.url).href }
};

// V2 is limited to local development, explicit staging builds and E2E fixtures.
// An ordinary release keeps the existing renderer until device QA is approved.
const previewLiving = shouldUseLivingCompanion({
  dev: import.meta.env.DEV,
  release: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
  fixture: typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && Boolean(__E2E_CATALOG_MATERIALS__)
});

function refinedFps() {
  return navigator.hardwareConcurrency >= 4 && (Reflect.get(navigator, "deviceMemory") ?? 4) >= 4 ? 60 : 30;
}

/** Original artwork with a fail-closed, lazily loaded staging motion engine. */
export function CompanionCharacter({ character = "boy", state = "idle", sequenceKey = "", motion = true, baseline = false }) {
  const refined = EXPRESSIVE_MOTION && !baseline;
  const asset = companionCharacters[character] || companionCharacters.boy;
  const [loaded, setLoaded] = useState({ url: "", image: /** @type {HTMLImageElement | null} */ (null) });
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [inView, setInView] = useState(true);
  const [ready, setReady] = useState("");
  const [engine, setEngine] = useState("still");
  const hostRef = useRef(/** @type {HTMLSpanElement | null} */ (null));
  const canvasRef = useRef(/** @type {HTMLCanvasElement | null} */ (null));
  const playerRef = useRef(/** @type {({setState:(state:string)=>unknown,destroy:()=>void,point?:(x:number,y:number)=>void,setFps?:(fps:number)=>void,setRunning?:(running:boolean)=>void}) | null} */ (null));
  const latest = useRef(state);
  const eligible = motion && (refined || visible && inView) && loaded.url === asset.still && Boolean(loaded.image);
  const animated = eligible && ready === asset.still;
  const playback = useRef(visible && inView);
  useEffect(() => {
    playback.current = visible && inView;
    if (refined) playerRef.current?.setRunning?.(playback.current);
  }, [visible, inView, refined]);

  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    const node = hostRef.current;
    if (!node || typeof window.IntersectionObserver !== "function") return undefined;
    const observer = new window.IntersectionObserver((entries) => {
      const entry = entries[0];
      if (entry) setInView(entry.isIntersecting);
    }, { rootMargin: "48px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!motion) return undefined;
    let cancelled = false;
    const image = new window.Image();
    image.onload = () => { if (!cancelled) setLoaded({ url: asset.still, image }); };
    image.src = asset.still;
    return () => { cancelled = true; image.onload = null; };
  }, [asset.still, motion]);

  useEffect(() => {
    latest.current = state;
    playerRef.current?.setState(state);
    // Keep the reader economical: only the profile preview can use 60fps.
    const onProfile = Boolean(hostRef.current?.closest(".profile-companion-stage"));
    playerRef.current?.setFps?.(refined ? refinedFps() : onProfile && state !== "idle" && navigator.hardwareConcurrency >= 4 ? 60 : 30);
  }, [state, sequenceKey, refined]);

  useEffect(() => {
    setReady(""); setEngine("still");
    const canvas = canvasRef.current, image = loaded.image;
    if (!eligible || !canvas || !image) return undefined;
    let cancelled = false;
    const host = hostRef.current;
    const parent = host?.parentElement;
    const onProfile = Boolean(host?.closest(".profile-companion-stage"));
    function point(event) {
      if (event.pointerType === "touch" && event.type === "pointermove") return;
      const rect = host?.getBoundingClientRect();
      if (rect?.width && rect.height) playerRef.current?.point?.((event.clientX - rect.left) / rect.width * 2 - 1, (event.clientY - rect.top) / rect.height * 2 - 1);
    }
    const reset = () => playerRef.current?.point?.(0,0);
    parent?.addEventListener("pointermove", point, { passive:true });
    parent?.addEventListener("pointerdown", point, { passive:true });
    parent?.addEventListener("pointerleave", reset);
    parent?.addEventListener("pointercancel", reset);
    function fallback() {
      if (cancelled) return;
      playerRef.current?.destroy(); playerRef.current = null;
      setReady(""); setEngine("still");
      try {
        const original = createOriginalCompanionPlayer(canvas, image, character);
        if (!original) return;
        playerRef.current = original;
        original.setState(latest.current);
        setEngine("original"); setReady(asset.still);
      } catch { /* Original still remains visible. */ }
    }
    async function start() {
      if (!previewLiving && !refined) { fallback(); return; }
      try {
        const { createLivingPlayer } = await import("../../lib/livingCompanion.js");
        const mechanics = refined ? await import("../../lib/refinedCompanionMotion.js") : null;
        if (cancelled) return;
        const player = createLivingPlayer(canvas, image, character, {
          fps: refined ? refinedFps() : onProfile && latest.current !== "idle" && navigator.hardwareConcurrency >= 4 ? 60 : 30,
          motion: mechanics?.createRefinedMotion(character, true),
          onError:fallback
        });
        if (cancelled) { player.destroy(); return; }
        playerRef.current = player;
        player.setState(latest.current); player.setRunning(!refined || playback.current);
        setEngine("living"); setReady(asset.still);
      } catch { fallback(); }
    }
    void start();
    return () => {
      cancelled = true;
      parent?.removeEventListener("pointermove", point);
      parent?.removeEventListener("pointerdown", point);
      parent?.removeEventListener("pointerleave", reset);
      parent?.removeEventListener("pointercancel", reset);
      playerRef.current?.destroy(); playerRef.current = null;
    };
  }, [eligible, character, loaded, asset.still, refined]);

  return <span ref={hostRef} className={"study-companion-character" + (animated ? " is-animated is-rigged" : "")} data-state={animated ? state : "idle"} data-engine={animated ? engine : "still"} aria-hidden="true">
    <img className="study-companion-still" src={asset.still} alt="" draggable={false} />
    {eligible && <canvas ref={canvasRef} className="study-companion-rig" width={refined ? 400 : 512} height={refined ? 400 : 512} style={{ visibility: animated ? "visible" : "hidden" }} />}
  </span>;
}
