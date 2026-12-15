import { useEffect, useRef, useState } from "react";
import { CompanionCharacter, companionCharacters } from "../../workspace/assistance/CompanionCharacter.jsx";
import { createRefinedMotion } from "../../lib/refinedCompanionMotion.js";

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
        <CompanionCharacter baseline character={character} state={reaction ? "invite" : "idle"} sequenceKey={String(reaction)} motion={running} />
      </span>
    : <RefinedCharacter character={character} reaction={reaction} expressive={spec.variant === "C"} running={running} />;
}
