import "./study-companion.css";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessageCircle, Settings, Sparkles, X } from "lucide-react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { useCompanionPreferences } from "../../hooks/useCompanionPreferences.js";
import { CompanionCharacter, companionCharacters } from "./CompanionCharacter.jsx";
import { CompanionAiChat } from "./CompanionAiChat.jsx";
import { StarmoIntelligencePanel } from "./StarmoIntelligencePanel.jsx";
import { useCompanionMotion } from "./useCompanionMotion.js";
const boy = companionCharacters.boy.still, girl = companionCharacters.girl.still;

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const update = (event) => setReduced(Boolean(event ? event.matches : query?.matches));
    update();
    query?.addEventListener?.("change", update);
    return () => query?.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

const PHONE_COMPANION_QUERY = "(max-width: 600px), (max-height: 500px) and (max-width: 900px)";
const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

function usePhoneCompanionLayout() {
  const [isPhone, setIsPhone] = useState(() => Boolean(window.matchMedia?.(PHONE_COMPANION_QUERY).matches));
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_COMPANION_QUERY);
    const update = () => setIsPhone(Boolean(query?.matches));
    query?.addEventListener?.("change", update);
    return () => query?.removeEventListener?.("change", update);
  }, []);
  return isPhone;
}

/** Pixel geometry is constrained to safe tappable screen space, not PDF units. */
function phoneCompanionBounds(viewport, width, height) {
  const minLeft = 8;
  const minTop = Math.min(56, Math.max(8, viewport.height - height - 8));
  return {
    minLeft, minTop,
    maxLeft: Math.max(minLeft, viewport.width - width - 8),
    maxTop: Math.max(minTop, viewport.height - height - 56)
  };
}

function companionPositionFromRatio(position, viewport) {
  if (!position) return null;
  const smallLandscape = viewport.height <= 550;
  const bounds = phoneCompanionBounds(viewport, smallLandscape ? 76 : 82, smallLandscape ? 90 : 100);
  return {
    left: bounds.minLeft + position.x * (bounds.maxLeft - bounds.minLeft),
    top: bounds.minTop + position.y * (bounds.maxTop - bounds.minTop)
  };
}

/** Independent overlay; it never owns PDF navigation, annotations or quiz state. */
export default function StudyCompanion({ userId, documentId, versionId, fileId, edition = "university", view = "study", page, pageStart = 1, pageLimit = Infinity, active = true, portalRoot = null, phoneAddFromToolbar = false }) {
  const { t, direction, locale } = useI18n();
  const reduced = useReducedMotion();
  const [preferences, setPreferences] = useCompanionPreferences(userId);
  const isPhone = usePhoneCompanionLayout();
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const [dragPosition, setDragPosition] = useState(null);
  const dragPointerRef = useRef(null);
  const dragPositionRef = useRef(null);
  const suppressPetClickRef = useRef(false);
  useEffect(() => {
    const update = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", update, { passive: true });
    return () => window.removeEventListener("resize", update);
  }, []);
  const position = isPhone ? (dragPosition || companionPositionFromRatio(preferences.position, viewport)) : null;
  function beginPetPointer(event) {
    if (!isPhone || event.button > 0 || dragPointerRef.current) return;
    const bounds = rootRef.current?.getBoundingClientRect();
    if (!bounds) return;
    suppressPetClickRef.current = false;
    dragPointerRef.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY,
      left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height, moved: false
    };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* Pointer capture is progressive. */ }
  }
  function movePetPointer(event) {
    const drag = dragPointerRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 8) return;
    drag.moved = true;
    event.preventDefault();
    const bounds = phoneCompanionBounds(viewport, drag.width, drag.height);
    const next = {
      left: clamp(drag.left + event.clientX - drag.x, bounds.minLeft, bounds.maxLeft),
      top: clamp(drag.top + event.clientY - drag.y, bounds.minTop, bounds.maxTop)
    };
    dragPositionRef.current = next;
    setDragPosition(next);
  }
  function finishPetPointer(event, cancelled = false) {
    const drag = dragPointerRef.current;
    if (!drag || drag.id !== event.pointerId) return;
    dragPointerRef.current = null;
    if (!drag.moved || cancelled) {
      if (cancelled) { dragPositionRef.current = null; setDragPosition(null); }
      return;
    }
    suppressPetClickRef.current = true;
    const bounds = phoneCompanionBounds(viewport, drag.width, drag.height);
    const placed = dragPositionRef.current;
    if (placed) setPreferences((current) => ({
      ...current,
      position: {
        x: (placed.left - bounds.minLeft) / Math.max(1, bounds.maxLeft - bounds.minLeft),
        y: (placed.top - bounds.minTop) / Math.max(1, bounds.maxTop - bounds.minTop)
      }
    }));
    dragPositionRef.current = null;
    setDragPosition(null);
  }
  const [surface, setSurface] = useState("");
  const [chatMessages, setChatMessages] = useState([]);
  const rootRef = useRef(null), petRef = useRef(null);
  const validPage = Number.isInteger(page) && page >= pageStart && page <= pageLimit && page > 0;
  const enabled = Boolean(active && userId && documentId && versionId && fileId && validPage);
  const motion = preferences.motion && !reduced;
  const characterMotion = useCompanionMotion(documentId, surface, motion && enabled);
  useEffect(() => { if (!enabled) setSurface(""); }, [enabled]);

  useEffect(() => {
    if (!surface) return undefined;
    let frame = 0;
    if (surface !== "chat") {
      frame = requestAnimationFrame(() => {
        const panel = rootRef.current?.querySelector('.study-companion-options[role="dialog"]');
        if (panel && !panel.contains(document.activeElement)) {
          panel.querySelector("header button")?.focus({ preventScroll: true });
        }
      });
    }
    function outside(event) { if (!rootRef.current?.contains(event.target)) setSurface(""); }
    function escape(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setSurface("");
      petRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape, true);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape, true);
    };
  }, [surface]);
  function close() { setSurface(""); petRef.current?.focus({ preventScroll: true }); }

  if (!enabled) return null;
  const target = portalRoot || document.body;
  const companionName = t(preferences.character === "girl" ? "studyCompanion.girl" : "studyCompanion.boy");
  const companionAvatar = preferences.character === "girl" ? girl : boy;
  // The Focus + menu is the only place to add or restore a hidden companion
  // on phones, tablets and desktops. Never overlay a separate restore button.
  if (preferences.hidden || (phoneAddFromToolbar && !preferences.phoneAdded)) return null;
  return createPortal(<div ref={rootRef} dir={direction}
    className={"study-companion" + (motion ? " has-motion" : "") + (surface ? " is-expanded" : "") + (isPhone ? " is-phone-draggable" : "") + (phoneAddFromToolbar ? " is-toolbar-companion" : "") + (position ? " is-positioned" : "") + (dragPosition ? " is-dragging" : "")}
    style={position ? { left: position.left + "px", top: position.top + "px" } : undefined}
    data-motion-state={motion ? characterMotion.state : "idle"} onPointerDown={(event) => event.stopPropagation()}>
    <button type="button" className="study-companion-pet" ref={petRef}
      onPointerDown={beginPetPointer}
      onPointerMove={movePetPointer}
      onPointerUp={(event) => finishPetPointer(event)}
      onPointerCancel={(event) => finishPetPointer(event, true)}
      onClick={() => {
        if (suppressPetClickRef.current) { suppressPetClickRef.current = false; return; }
        setSurface(surface === "chat" ? "" : "chat");
      }}
      aria-label={locale === "ar" ? `دردشة ${companionName}` : `Chat with ${companionName}`} aria-expanded={surface === "chat"}><CompanionCharacter character={preferences.character} state={characterMotion.state} sequenceKey={characterMotion.sequenceKey} motion={motion} /></button>
    <button type="button" className="study-companion-preferences" onClick={() => setSurface(surface === "settings" ? "" : "settings")} aria-label={t("studyCompanion.settings")} aria-expanded={surface === "settings"}><Settings size={15} aria-hidden="true" /></button>
    {surface === "chat" && <CompanionAiChat character={preferences.character} avatar={companionAvatar} readerSource={{ documentId, versionId, fileId, edition, view }} page={page} messages={chatMessages} onMessagesChange={setChatMessages} onClose={close} onMotionPhase={characterMotion.phase} />}
    {surface === "settings" && <section className="study-companion-options study-companion-settings" role="dialog" aria-modal="false" aria-label={t("studyCompanion.settings")}><header><strong>{t("studyCompanion.settings")}</strong><button type="button" onClick={close} aria-label={t("studyCompanion.close")}><X size={17} /></button></header><div className="study-companion-characters">{[["boy", boy], ["girl", girl]].map(([value, image]) => <button type="button" key={value} aria-pressed={preferences.character === value} onClick={() => setPreferences((current) => ({ ...current, character: value }))}><img src={image} alt="" /><span>{t("studyCompanion." + value)}</span></button>)}</div><button type="button" onClick={() => setSurface("chat")} data-testid="companion-settings-ai-chat"><MessageCircle size={16} aria-hidden="true" />{locale === "ar" ? `دردشة ${companionName} (AI)` : `${companionName} AI Chat`}</button><button type="button" aria-pressed={preferences.motion} onClick={() => setPreferences((current) => ({ ...current, motion: !current.motion }))}>{t("studyCompanion.motion")}<span>{t(preferences.motion ? "studyCompanion.on" : "studyCompanion.off")}</span></button><button type="button" onClick={() => setSurface("smart")} data-testid="companion-open-smart"><Sparkles size={16} aria-hidden="true" />{locale === "ar" ? "التعويض الذكي" : "Smart Guidance"}</button><button type="button" onClick={() => { setSurface(""); setPreferences((current) => ({ ...current, hidden: true })); }}>{t("studyCompanion.hide")}</button></section>}
    {surface === "smart" && <section className="study-companion-options study-companion-smart" role="dialog" aria-modal="false" aria-label={locale === "ar" ? "توجيه ستارمو وستارسي" : "Starmo & Starsea Guidance"}><header><strong>{locale === "ar" ? "ستارمو وستارسي · التعويض الذكي" : "Starmo & Starsea · Smart Guidance"}</strong><button type="button" onClick={close} aria-label={t("studyCompanion.close")}><X size={17} /></button></header><StarmoIntelligencePanel activeActivity="study" documentId={documentId || ""} compact onOpenBundle={(bundleId) => { window.location.hash = `#/bundles/${bundleId}`; close(); }} /></section>}
  </div>, target);
}
