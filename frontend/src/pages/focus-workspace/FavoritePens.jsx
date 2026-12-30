import { StrokeSample } from "./StrokeSample.jsx";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PenNibIcon } from "./PenNibIcon.jsx";
import { Check, Highlighter, MoreHorizontal, Plus, RefreshCw, Star, Trash2 } from "lucide-react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { cssVars } from "../../lib/utils.js";
import { PEN_PROFILE_OPTIONS } from "./constants.js";
import { MAX_FAVORITE_PENS, QUICK_PENS } from "./favoritePens.js";
import { usePresence } from "./usePresence.js";
import "./favorite-pens.css";

function penLabel(t, favorite) {
  return favorite.tool === "highlighter"
    ? t("focus.highlight")
    : t(PEN_PROFILE_OPTIONS.find(([value]) => value === favorite.profile)?.[3] || "focus.tool.pen");
}

function favoriteName(t, favorite) {
  return t("focus.favoritePenName", { pen: penLabel(t, favorite), color: favorite.color, width: favorite.width });
}

/**
 * The favorite pens strip. Tapping a favorite takes up that pen; tapping the
 * one in use opens Update and Remove. The plus saves the current pen.
 * @param {{ favorites: any[], activeIndex: number, canSave: boolean, onApply: (index: number) => void, onSave: () => void, onReplace: (index: number) => void, onRemove: (index: number) => void, onPin?: (index: number) => void, className?: string, portalRef?: { current: HTMLElement | null } }} props
 */
export function FavoritePens({ favorites, activeIndex, canSave, onApply, onSave, onReplace, onRemove, onPin, className = "", portalRef = null }) {
  const { t } = useI18n();
  const [menuIndex, setMenuIndex] = useState(null);
  const lastMenuIndexRef = useRef(null);
  if (menuIndex !== null) lastMenuIndexRef.current = menuIndex;
  const menuPresence = usePresence(menuIndex !== null, 150);
  const visibleMenuIndex = menuIndex !== null ? menuIndex : (menuPresence.mounted ? lastMenuIndexRef.current : null);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const triggerRef = useRef(null);
  const [menuPosition, setMenuPosition] = useState(null);

  useEffect(() => {
    if (menuIndex === null) return undefined;
    const closePointer = (event) => {
      if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setMenuIndex(null);
    };
    const closeEscape = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setMenuIndex(null);
      triggerRef.current?.focus();
    };
    const closeLayout = () => setMenuIndex(null);
    document.addEventListener("pointerdown", closePointer, true);
    document.addEventListener("keydown", closeEscape, true);
    window.addEventListener("resize", closeLayout);
    const scroller = rootRef.current?.closest(".workspace-v3-primary");
    // Focusing a favorite can itself scroll the rail. Keep its menu attached
    // to the trigger instead of immediately closing on that scroll event.
    const reposition = () => {
      if (!className.includes("is-toolbar") || !triggerRef.current) return;
      const box = triggerRef.current.getBoundingClientRect();
      const track = scroller?.getBoundingClientRect();
      if (track && (box.right <= track.left || box.left >= track.right)) {
        setMenuIndex(null);
        return;
      }
      setMenuPosition(position => position ? {
        ...position,
        left: Math.max(8, Math.min(box.left, window.innerWidth - (window.innerWidth >= 900 ? 228 : 210) - 8)),
        top: box.bottom + 112 < window.innerHeight - 8 ? box.bottom + 6 : Math.max(8, box.top - 112)
      } : position);
    };
    scroller?.addEventListener("scroll", reposition, { passive: true });
    return () => {
      document.removeEventListener("pointerdown", closePointer, true);
      document.removeEventListener("keydown", closeEscape, true);
      window.removeEventListener("resize", closeLayout);
      scroller?.removeEventListener("scroll", reposition);
    };
  }, [menuIndex, className]);

  if (!favorites.length && !canSave) return null;

  const openFavoriteMenu = (index, element) => {
    if (menuIndex === index) { setMenuIndex(null); return; }
    triggerRef.current = element;
    if (className.includes("is-toolbar")) {
      const box = element.getBoundingClientRect();
      const targetWidth = window.innerWidth >= 900 ? 228 : 210;
      const width = Math.min(targetWidth, Math.max(160, window.innerWidth - 16));
      const maxHeight = Math.max(96, window.innerHeight - 16);
      const menuHeight = Math.min(106, maxHeight);
      setMenuPosition({
        position: "fixed",
        zIndex: 1000,
        maxWidth: "calc(100vw - 16px)",
        maxHeight,
        overflowY: "auto",
        left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
        top: box.bottom + 6 + menuHeight < window.innerHeight - 8 ? box.bottom + 6 : Math.max(8, box.top - menuHeight - 6)
      });
    }
    setMenuIndex(index);
  };
  const editor = (favorite, index) => <span {...menuPresence.attrs} ref={menuRef} className="workspace-favorite-pen-menu" role="menu" aria-label={favoriteName(t, favorite)}
      style={className.includes("is-toolbar") ? menuPosition || undefined : undefined}>
      {onPin && index > 0 && className.includes("is-panel") && <button type="button" role="menuitem" onClick={() => { setMenuIndex(null); onPin(index); }}><Star size={15} />{t("focus.pinPen")}</button>}
      <button type="button" role="menuitem" onClick={() => { setMenuIndex(null); onReplace(index); triggerRef.current?.focus(); }}><RefreshCw size={15} aria-hidden="true" />{t("focus.updateFavoritePen")}</button>
      <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenuIndex(null); onRemove(index); }}><Trash2 size={15} aria-hidden="true" />{t("focus.removeFavoritePen")}</button>
    </span>;
  const portalHost = portalRef?.current || document.fullscreenElement || document.body;
  return <div ref={rootRef} className={`workspace-favorite-pens${className ? ` ${className}` : ""}`} role="group" aria-label={t("focus.favoritePens")} onPointerDown={(event) => event.stopPropagation()}>
    {className.includes("is-toolbar") && <span className="workspace-favorite-pens-mark" title={t("focus.favoritePens")} aria-hidden="true"><Star size={15} fill="currentColor" /></span>}
    {canSave && <span className="workspace-my-pens">{t("focus.myPens")}</span>}
    {favorites.slice(0, canSave ? MAX_FAVORITE_PENS : QUICK_PENS).map((favorite, index) => {
      const active = index === activeIndex;
      return <span key={`${favorite.tool}-${favorite.profile}-${favorite.color}-${index}`} className="workspace-favorite-pen-slot">
        <button
          type="button"
          className={`workspace-favorite-pen is-${favorite.tool}${active ? " is-active" : ""}`}
          aria-label={favoriteName(t, favorite)}
          title={favoriteName(t, favorite)}
          aria-pressed={active}
          aria-haspopup={active ? "menu" : undefined}
          aria-expanded={active ? menuIndex === index : undefined}
          style={cssVars({ "--favorite-color": favorite.color, "--favorite-size": `${Math.min(6, 1 + favorite.width * .5)}px`, "--favorite-opacity": favorite.opacity })}
          onClick={(event) => {
            if (active) openFavoriteMenu(index, event.currentTarget);
            else { setMenuIndex(null); onApply(index); }
          }}
        >
          {canSave ? <>
            <span className="ink-preset-name">{penLabel(t, favorite)}</span>
            <StrokeSample pattern={favorite.pattern} color={favorite.color} width={favorite.width} opacity={favorite.opacity} marker={favorite.tool === "highlighter"} />
            {active && <Check size={17} aria-hidden="true" />}
          </> : favorite.tool === "highlighter" ? <Highlighter size={20} aria-hidden="true" /> : <PenNibIcon profile={favorite.profile} />}
          {!canSave && <i aria-hidden="true" />}
        </button>
        {canSave && <button type="button" className="ink-manage" aria-label={t("focus.more") + " · " + (index + 1)} aria-haspopup="menu"
          aria-expanded={visibleMenuIndex === index} onClick={event => openFavoriteMenu(index, event.currentTarget)}><MoreHorizontal size={18} aria-hidden="true" /></button>}
        {visibleMenuIndex === index && (className.includes("is-toolbar")
          ? createPortal(editor(favorite, index), portalHost)
          : editor(favorite, index))}
      </span>;
    })}
    {canSave && favorites.length < MAX_FAVORITE_PENS && <button type="button" className="workspace-favorite-pen is-add" aria-label={t("focus.saveFavoritePen")} title={t("focus.saveFavoritePen")} onClick={onSave}><Plus size={18} aria-hidden="true" /><span>{t("focus.add")}</span></button>}
  </div>;
}
