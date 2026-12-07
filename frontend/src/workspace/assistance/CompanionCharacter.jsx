import { useEffect, useRef, useState } from "react";
import { createOriginalCompanionPlayer } from "../../lib/originalCompanion.js";

export const companionCharacters = {
  boy: { still: new URL("../../assets/study-companion/boy.png", import.meta.url).href },
  girl: { still: new URL("../../assets/study-companion/girl.png", import.meta.url).href }
};

/** One articulated puppet; original artwork, arms, head and tail share a blended timeline. */
export function CompanionCharacter({ character = "boy", state = "idle", sequenceKey = "", motion = true }) {
  const asset = companionCharacters[character] || companionCharacters.boy;
  const [loaded, setLoaded] = useState({ url: "", image: null });
  const [visible, setVisible] = useState(() => document.visibilityState !== "hidden");
  const [inView, setInView] = useState(true);
  const hostRef = useRef(null), canvasRef = useRef(null), playerRef = useRef(null);
  const animated = motion && visible && inView && loaded.url === asset.still;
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
    if (!animated || !canvasRef.current) return undefined;
    const canvas = canvasRef.current;
    const player = createOriginalCompanionPlayer(canvas, loaded.image, character);
    playerRef.current = player;
    return () => { player?.destroy(); playerRef.current = null; };
  }, [animated, character, loaded]);
  useEffect(() => { playerRef.current?.setState(state); }, [state, sequenceKey, animated, character, loaded]);
  return <span ref={hostRef} className={"study-companion-character" + (animated ? " is-animated is-rigged" : "")} data-state={animated ? state : "idle"} aria-hidden="true">
    <img className="study-companion-still" src={asset.still} alt="" draggable={false} />
    {animated && <canvas ref={canvasRef} className="study-companion-rig" width="512" height="512" />}
  </span>;
}
