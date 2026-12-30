import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TOOL_ITEMS } from './constants.js';
import { WorkspaceToolIcon } from './WorkspaceToolIcon.jsx';
import { GripVertical, Minimize2, PenLine } from 'lucide-react';
import { DEFAULT_DOCK, expansionPlan, clampDock, readDock, snapDock } from './toolbarPosition.js';
import { usePresence } from './usePresence.js';
import './dockable-tool-rail.css';

/** Chrome-only positioning. Ink, document state and tool settings stay with the reader. */
export function DockableToolRail({ children, activeTool, activeToolLabel, railRef, readerRef, userId, arabic, onMove, ...props }) {
  const key = `lock-in.focus.tool-dock.v1:${userId || 'guest'}`;
  const loadDock = (storageKey) => {
    try { return readDock(JSON.parse(localStorage.getItem(storageKey))); } catch { return { ...DEFAULT_DOCK }; }
  };
  const [dock, setDock] = useState(() => loadDock(key));
  const [menu, setMenu] = useState(false);
  const drag = useRef(null);
  const gripRef = useRef(null);
  const menuRef = useRef(null);
  const navRef = useRef(null);
  const movedRef = useRef(false);
  const [direction, setDirection] = useState('');
  const lastDirection = useRef('');
  const folding = useRef(false);
  const vertical = direction ? ['up', 'down'].includes(direction) : dock.orientation === 'vertical';
  const previous = useRef(null);
  const motion = useRef(null);
  const toggleRef = useRef(null);
  const attached = dock.edge === 'top' && !dock.collapsed && !dock.anchored;
  const labels = arabic ? { move: 'تحريك شريط الأدوات', top: 'أعلى', bottom: 'أسفل', left: 'يسار', right: 'يمين', float: 'عائم', help: 'اسحب للتحريك، أو اضغط لاختيار المكان. الأسهم للتحريك وHome للإرجاع.' } : { move: 'Move toolbar', top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right', float: 'Floating', help: 'Drag to move, or click to choose a position. Arrow keys move; Home resets.' };
  useEffect(() => { setDock(loadDock(key)); }, [key]);
  function save(next) {
    folding.current = false;
    previous.current = railRef.current?.getBoundingClientRect();
    motion.current?.cancel();
    setDock(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* A layout preference must never block writing. */ }
  }
  const bounds = useCallback(() => {
    const reader = readerRef.current;
    const navEl = navRef.current;
    if (!reader || !navEl) return { left: 8, right: window.innerWidth - 8, top: 8, bottom: window.innerHeight - 8 };
    const rect = reader.getBoundingClientRect();
    const nav = navEl.getBoundingClientRect();
    const view = window.visualViewport;
    const x = view?.offsetLeft || 0;
    const y = view?.offsetTop || 0;
    const style = getComputedStyle(document.documentElement);
    const inset = side => parseFloat(style.getPropertyValue('--safe-' + side)) || 0;
    const bottom = Math.min(rect.bottom, window.innerHeight - inset('bottom'), y + (view?.height || window.innerHeight));
    const footer = [...reader.querySelectorAll('.workspace-v2-page-dock-pills, .workspace-v2-zoom-bar, .workspace-v2-checkpoint-dock')]
      .map(node => node.getBoundingClientRect()).filter(r => r.height && r.top > bottom - 120);
    return {
      left: Math.max(rect.left, x, inset('left')) + 8,
      right: Math.min(rect.right, window.innerWidth - inset('right'), x + (view?.width || window.innerWidth)) - 8,
      top: Math.max(rect.top, nav.bottom, y, inset('top')) + 8,
      bottom: Math.min(bottom, ...footer.map(r => r.top)) - 8,
    };
  }, [readerRef]);
  function constrain(rail, box) {
    rail.style.maxWidth = Math.max(0, box.right - box.left) + 'px';
    rail.style.maxHeight = Math.max(0, box.bottom - box.top) + 'px';
  }
  // Position synchronously after a dock change. The next pointerdown must
  // see the final grip geometry, not the old drag position for one frame.
  useLayoutEffect(() => {
    const rail = railRef.current;
    const reader = readerRef.current;
    const nav = rail?.closest('.workspace-v2-toolbar');
    if (!rail || !reader || !nav) return undefined;
    navRef.current = nav;
    nav.dataset.toolDock = dock.collapsed ? 'bubble' : dock.anchored ? 'float' : dock.edge;
    if (!dock.anchored || dock.collapsed) setDirection('');
    const place = () => {
      if (drag.current?.active || !railRef.current || !navRef.current) return;
      if (!dock.anchored || dock.collapsed) lastDirection.current = '';
      if (attached) {
        rail.style.removeProperty('max-width'); rail.style.removeProperty('max-height');
        rail.style.removeProperty('left'); rail.style.removeProperty('top');
      } else {
        const box = bounds();
        constrain(rail, box);
        const plan = expansionPlan(dock, box, lastDirection.current, rail.getElementsByTagName('button').length * 46);
        const anchored = dock.anchored && !dock.collapsed;
        if (anchored) {
          lastDirection.current = plan.direction;
          setDirection(plan.direction);
          rail.classList.toggle('is-vertical', plan.vertical);
          rail.style[plan.vertical ? 'maxHeight' : 'maxWidth'] = plan.room + 'px';
        }
        const size = { width: rail.offsetWidth, height: rail.offsetHeight };
        const point = clampDock(anchored ? {
          x: plan.left - (plan.direction === 'left' ? size.width - 50 : 0),
          y: plan.top - (plan.direction === 'up' ? size.height - 50 : 0)
        } : { x: dock.edge === 'left' ? box.left : dock.edge === 'right' ? box.right - size.width : box.left + dock.x * Math.max(0, box.right - box.left - size.width), y: dock.edge === 'top' ? box.top : dock.edge === 'bottom' ? box.bottom - size.height : box.top + dock.y * Math.max(0, box.bottom - box.top - size.height) }, box, size);
        const origin = nav.getBoundingClientRect();
        rail.style.left = `${point.x - origin.left - navRef.current.clientLeft}px`;
        rail.style.top = `${point.y - origin.top - navRef.current.clientTop}px`;
      }
    };
    place();
    const from = previous.current;
    previous.current = null;
    if (from && dock.anchored && !dock.collapsed && rail.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      motion.current = reveal(rail, false);
    } else if (from && !dock.collapsed && rail.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const to = rail.getBoundingClientRect();
      const dx = from.left + from.width / 2 - to.left - to.width / 2;
      const dy = from.top + from.height / 2 - to.top - to.height / 2;
      // Animate only the chrome. Settle translation before the subtle rebound.
      if (to.width && to.height) {
        // Keep glyphs legible when the rail changes axis or folds into a bubble.
        const scale = Math.max(.72, Math.min(1.14, Math.sqrt(from.width * from.height / (to.width * to.height))));
        const box = bounds();
        const x = Math.max(box.left - to.left, Math.min(box.right - to.right, dx));
        const y = attached ? 0 : Math.max(box.top - to.top, Math.min(box.bottom - to.bottom, dy));
        motion.current = rail.animate([
          { transform: `translate(${x}px,${y}px) scale(${scale})`, opacity: .4, easing: 'cubic-bezier(.2,.78,.24,1)' },
          { transform: 'scale(1.012)', offset: .72, easing: 'ease-out' },
          { transform: 'none' },
        ], { duration: 320 });
      }
    }
    const resize = () => {
      folding.current = false;
      motion.current?.cancel();
      place();
    };
    const observer = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(place) : null;
    observer?.observe(reader); observer?.observe(rail); observer?.observe(nav);
    reader.querySelectorAll('.workspace-v2-page-dock-pills, .workspace-v2-zoom-bar').forEach(node => observer?.observe(node));
    const insets = new MutationObserver(place);
    insets.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    window.addEventListener('resize', resize);
    const view = window.visualViewport;
    view?.addEventListener('resize', resize);
    view?.addEventListener('scroll', place);
    return () => {
      insets.disconnect();
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      view?.removeEventListener('resize', resize);
      view?.removeEventListener('scroll', place);
    };
  }, [dock, attached, railRef, readerRef, bounds]);
  useEffect(() => {
    if (!menu) return undefined;
    const closeOutside = event => {
      if (!gripRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setMenu(false);
    };
    const closeEscape = event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setMenu(false);
      gripRef.current?.focus();
    };
    const close = () => setMenu(false);
    const view = window.visualViewport;
    view?.addEventListener('resize', close);
    view?.addEventListener('scroll', close);
    window.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape, true);
      window.removeEventListener('resize', close);
      view?.removeEventListener('resize', close);
      view?.removeEventListener('scroll', close);
    };
  }, [menu]);
  function start(event) {
    if (event.isPrimary === false || event.button !== 0 || drag.current || !railRef.current) return;
    motion.current?.cancel();
    folding.current = false;
    const handle = event.currentTarget.getBoundingClientRect();
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY,
      offsetX: event.clientX - handle.left, offsetY: event.clientY - handle.top, original: dock, active: false };
    movedRef.current = false;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* ignore capture failure */ }
  }
  function move(event) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId || !railRef.current || !navRef.current) return;
    if (!current.active && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6) return;
    if (!current.active) {
      current.active = true; movedRef.current = true; setMenu(false); onMove?.();
      // Retain the current orientation while dragging; snap changes it only on release.
      navRef.current.dataset.toolDock = 'dragging';
      railRef.current.dataset.dragging = 'true';
      constrain(railRef.current, bounds());
      const handle = event.currentTarget.getBoundingClientRect();
      const railBox = railRef.current.getBoundingClientRect();
      current.dx = handle.left - railBox.left + current.offsetX;
      current.dy = handle.top - railBox.top + current.offsetY;
    }
    const rail = railRef.current;
    const origin = navRef.current.getBoundingClientRect();
    const box = bounds();
    const point = clampDock({ x: event.clientX - current.dx, y: event.clientY - current.dy }, box, rail.getBoundingClientRect());
    rail.style.left = `${point.x - origin.left - navRef.current.clientLeft}px`; rail.style.top = `${point.y - origin.top - navRef.current.clientTop}px`;
    current.travel = { x: event.clientX - current.x, y: event.clientY - current.y };
  }
  function finish(event, cancel = false) {
    const current = drag.current;
    if (!current || current.id !== event.pointerId) return;
    drag.current = null;
    if (railRef.current) delete railRef.current.dataset.dragging;
    if (current.active && railRef.current && navRef.current) {
      const box = bounds(); const rect = railRef.current.getBoundingClientRect();
      const next = cancel ? current.original : { ...dock, edge: snapDock(rect, box, current.travel), x: (rect.left - box.left) / Math.max(1, box.right - box.left - rect.width), y: (rect.top - box.top) / Math.max(1, box.bottom - box.top - rect.height) };
      save(readDock(next));
    }
    const handle = dock.collapsed ? toggleRef.current : gripRef.current;
    if (handle?.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
  }
  function keyboard(event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (drag.current) finish({ pointerId: drag.current.id }, true);
      setMenu(false);
      gripRef.current?.focus();
      return;
    }
    if (event.key === 'Home') { event.preventDefault(); onMove?.(); save({ ...DEFAULT_DOCK }); return; }
    const step = { ArrowLeft: [-.05, 0], ArrowRight: [.05, 0], ArrowUp: [0, -.05], ArrowDown: [0, .05] }[event.key];
    if (step) { event.stopPropagation(); event.preventDefault(); onMove?.(); save(readDock({ ...dock, edge: 'float', x: dock.x + step[0], y: dock.y + step[1] })); }
  }
  function reveal(rail, reverse) {
    const edge = lastDirection.current;
    const cut = 'calc(100% - 50px)';
    const inset = { up: cut + ' 0 0', down: '0 0 ' + cut, right: '0 ' + cut + ' 0 0', left: '0 0 0 ' + cut };
    return rail.animate([
      { clipPath: 'inset(' + inset[edge] + ' round 25px)' },
      { clipPath: 'inset(0 round 14px)' }
    ], { duration: 210, easing: 'cubic-bezier(.2,.76,.22,1)', direction: reverse ? 'reverse' : 'normal' });
  }
  const toggle = () => {
    setMenu(false);
    onMove?.();
    if (folding.current) {
      folding.current = false;
      motion.current.onfinish = null;
      motion.current.reverse();
      return;
    }
    const next = { ...dock, anchored: true, collapsed: !dock.collapsed };
    const rail = railRef.current;
    if (!dock.collapsed && !dock.anchored && !attached) {
      const rect = toggleRef.current.getBoundingClientRect();
      const box = bounds();
      next.x = Math.max(0, Math.min(1, (rect.left - 3 - box.left) / Math.max(1, box.right - box.left - 50)));
      next.y = Math.max(0, Math.min(1, (rect.top - 3 - box.top) / Math.max(1, box.bottom - box.top - 50)));
    }
    if (!dock.collapsed && dock.anchored && rail.animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      folding.current = true;
      if (motion.current?.playState === 'running') motion.current.reverse();
      else motion.current = reveal(rail, true);
      motion.current.onfinish = () => { if (folding.current) save(next); };
    } else save(next);
    toggleRef.current?.focus({ preventScroll: true });
  };
  const pointerHandlers = {
    onPointerDown: start, onPointerMove: move, onPointerUp: event => finish(event),
    onPointerCancel: event => finish(event, true), onLostPointerCapture: event => finish(event, true),
    onKeyDown: keyboard,
  };
  const grip = <button type="button" className={`workspace-dock-grip${dock.edge === 'top' ? ' is-attached' : ''}`} ref={gripRef} aria-label={labels.move} title={labels.help} aria-expanded={menu} {...pointerHandlers} onClick={() => { if (!movedRef.current) setMenu((value) => !value); movedRef.current = false; }}><GripVertical size={16} aria-hidden="true" /></button>;
  const menuPresence = usePresence(menu, 150);
  const gripBox = menuPresence.mounted ? gripRef.current?.getBoundingClientRect() : null;
  const menuBox = gripBox ? bounds() : null;
  const menuWidth = menuBox ? Math.min(176, menuBox.right - menuBox.left) : 176;
  const menuHeight = menuBox ? Math.min(248, menuBox.bottom - menuBox.top) : 248;
  const menuPoint = gripBox && menuBox && clampDock({
    x: vertical && gripBox.left > (menuBox.left + menuBox.right) / 2
      ? gripBox.left - menuWidth - 16 : vertical ? gripBox.right + 16 : gripBox.left,
    y: vertical ? gripBox.top : gripBox.bottom + menuHeight <= menuBox.bottom ? gripBox.bottom : gripBox.top - menuHeight,
  }, menuBox, { width: menuWidth, height: menuHeight });
  const portalHost = readerRef.current;
  return <div {...props} className={`workspace-v3-primary workspace-tool-dock${vertical ? ' is-vertical' : ''}`} ref={railRef} data-expansion={direction || undefined} data-dock-edge={dock.edge} data-collapsed={dock.collapsed}>
    {grip}
    {children}
    <button type="button" ref={toggleRef} className="workspace-dock-toggle"
      aria-expanded={!dock.collapsed}
      aria-label={dock.collapsed ? (arabic ? 'توسيع شريط الأدوات، ' : 'Expand toolbar, ') + activeToolLabel : (arabic ? 'طي شريط الأدوات' : 'Collapse toolbar')}
      {...(dock.collapsed ? pointerHandlers : {})}
      onClick={event => {
        if (!dock.collapsed || !movedRef.current || event.detail === 0) toggle();
        movedRef.current = false;
      }}>
      {dock.collapsed ? <WorkspaceToolIcon tool={activeTool} fallback={TOOL_ITEMS.find(([id]) => id === activeTool)?.[2] || PenLine} /> : <Minimize2 size={17} aria-hidden="true" />}
    </button>
    {menuPresence.mounted && portalHost && createPortal(<div {...menuPresence.attrs} style={{ position: 'fixed', top: menuPoint?.y, left: menuPoint?.x, width: menuWidth, minWidth: 0, maxHeight: menuHeight, right: 'auto', bottom: 'auto' }} className="workspace-dock-menu" ref={menuRef} role="group" aria-label={labels.move}>{['top', 'bottom', 'left', 'right', 'float'].map((edge) => <button key={edge} type="button" onKeyDown={keyboard} aria-pressed={dock.edge === edge} onClick={() => { onMove?.(); save(readDock({ ...dock, edge })); setMenu(false); gripRef.current?.focus(); }}>{labels[edge]}</button>)}</div>, portalHost)}
  </div>;
}
