import { useEffect, useRef, useState } from "react";
import { CompanionCharacter, companionCharacters } from "../../workspace/assistance/CompanionCharacter.jsx";
import { createMotion } from "../../lib/livingCompanionMotion.js";

function createRefinedMotion(character, expressive) {
  const motion = createMotion(character);
  let responseTime = 0;
  let response = 0;
  return {
    get time() { return motion.time; },
    point: motion.point,
    setState(state) {
      if (state === "invite") responseTime = 0.86;
      return motion.setState(state);
    },
    step(dt) {
      const pose = motion.step(dt);
      const clock = motion.time;
      responseTime = Math.max(0, responseTime - dt);
      const blend = Math.sin(Math.PI * responseTime / 0.86);
      response += (blend - response) * (1 - Math.exp(-dt * 10));
      const breath = Math.sin(clock * 1.45);
      const amplitude = expressive ? 1.4 : 1;
      pose.sy *= 1 + breath * 0.015;
      pose.y -= breath * 1.15 + response * 4 * amplitude;
      pose.head += response * 4 * amplitude + Math.sin(clock * 0.51) * 1.35;
      pose.armR -= response * 9 * amplitude;
      pose.armL += response * 5;
      pose.tail += Math.sin(clock * 1.78 - 0.8) * 2.8 * amplitude;
      pose.tailBend += response * 8 + Math.sin(clock * 1.5 - 0.7) * 3;
      pose.handBend += response * 5;
      return pose;
    }
  };
}

function RefinedCharacter({ character, expressive, reaction, running }) {
  const host = useRef(null);
  const canvas = useRef(null);
  const player = useRef(null);
  const pointerBounds = useRef(null);
  const latestReaction = useRef(reaction);
  const [ready, setReady] = useState(false);
  const src = companionCharacters[character].still;

  useEffect(() => {
    if (reaction !== latestReaction.current) player.current?.setState("invite");
    latestReaction.current = reaction;
  }, [reaction]);

  useEffect(() => {
    if (!running) return undefined;
    let disposed = false;
    let onScreen = true;
    let renderer;
    const node = host.current;
    const surface = canvas.current;
    const startReaction = latestReaction.current;
    const image = new window.Image();
    const sync = () => renderer?.setRunning(onScreen && !document.hidden);
    const observer = typeof window.IntersectionObserver === "function" ? new window.IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    }) : null;
    observer?.observe(node);
    document.addEventListener("visibilitychange", sync);
    image.onload = async () => {
      try {
        const { createLivingPlayer } = await import("../../lib/livingCompanion.js");
        if (disposed) return;
        renderer = createLivingPlayer(surface, image, character, {
          fps: navigator.hardwareConcurrency >= 4 && (navigator.deviceMemory ?? 4) >= 4 ? 60 : 30,
          motion: createRefinedMotion(character, expressive),
          onError: () => setReady(false)
        });
        player.current = renderer;
        if (startReaction !== latestReaction.current) renderer.setState("invite");
        setReady(true);
        sync();
      } catch {
        if (!disposed) setReady(false);
      }
    };
    image.src = src;
    return () => {
      disposed = true;
      image.onload = null;
      observer?.disconnect();
      document.removeEventListener("visibilitychange", sync);
      renderer?.destroy();
      player.current = null;
      pointerBounds.current = null;
      setReady(false);
    };
  }, [running, src, character, expressive]);

  function point(event) {
    if (!player.current) return;
    const bounds = pointerBounds.current || event.currentTarget.getBoundingClientRect();
    pointerBounds.current = bounds;
    player.current.point((event.clientX - bounds.left) / bounds.width * 2 - 1, (event.clientY - bounds.top) / bounds.height * 2 - 1);
  }

  return <span ref={host} className="ml-character-art" aria-hidden="true"
    onPointerEnter={point} onPointerDown={event => { pointerBounds.current = null; point(event); }}
    onPointerMove={event => { if (event.pointerType !== "touch") point(event); }}
    onPointerLeave={() => { pointerBounds.current = null; player.current?.point(0, 0); }}>
    <img src={src} alt="" draggable={false} hidden={ready && running} />
    {running && <canvas width="400" height="400" ref={canvas} hidden={!ready} />}
  </span>;
}

export default function LabCharacter({ character, reaction, spec, running }) {
  return spec.variant === "A"
    ? <span className="ml-character-art profile-companion-stage">
        <CompanionCharacter character={character} state={reaction ? "invite" : "idle"} sequenceKey={String(reaction)} motion={running} />
      </span>
    : <RefinedCharacter character={character} reaction={reaction} expressive={spec.variant === "C"} running={running} />;
}
