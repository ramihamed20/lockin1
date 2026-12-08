import { Component, createRef } from "react";
import { createExpressiveTrack, REST_POSE, routeOffsets } from "../../lib/expressiveMotion.js";
import { currentMotion, isProtectedWorkspaceRoute, MOTION_CHANGE } from "../../lib/motionPolicy.js";

const pending = "[data-route-loading], .loading-panel[aria-busy='true']";
const protectedContent = "canvas, iframe, video, [data-motion6-protected]";
const coverSelector = "[data-motion6-cover]";
const snapshotBudget = 320;

function surfaceFor(anchor) {
  const parent = anchor.parentElement;
  const shell = anchor.closest(".page-shell");
  const primary = [...(shell || parent).querySelectorAll(shell ? ":scope > .page" : "[data-motion6-route] .page, .page")]
    .find(page => page.getClientRects().length);
  if (primary) return primary;
  return shell?.querySelector(".route-loading") || parent.querySelector(".route-loading, [data-motion6-route]");
}

function visibleBox(element, viewport) {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  return rect.width && rect.height && rect.bottom > viewport.top && rect.top < viewport.bottom ? rect : null;
}

function snapshotOf(element, viewport) {
  const rect = visibleBox(element, viewport);
  if (!rect || element.matches(protectedContent)) return null;
  // Stop before walking or cloning long question lists, workspaces or media.
  const walker = document.createTreeWalker(element, window.NodeFilter.SHOW_ELEMENT);
  for (let count = 0; walker.nextNode(); count += 1) {
    const node = walker.currentNode;
    if (count >= snapshotBudget || (node instanceof window.Element && node.matches(protectedContent))) return null;
  }
  const clone = element.cloneNode(true);
  for (const child of [clone, ...clone.querySelectorAll("[id], [autofocus], [name], [data-motion6-driven], [data-motion6-route-enter]")]) {
    child.removeAttribute("id");
    child.removeAttribute("autofocus");
    child.removeAttribute("name");
    child.removeAttribute("data-motion6-driven");
    child.removeAttribute("data-motion6-route-enter");
  }
  clone.style.removeProperty("--motion6-gutter-left");
  clone.style.removeProperty("--motion6-gutter-right");
  clone.style.removeProperty("--motion6-gutter-top");
  clone.classList.add("motion6-route-copy");
  clone.style.margin = "0";
  clone.style.width = `${rect.width}px`;
  clone.style.maxWidth = "none";
  return { clone, rect };
}

function trackElement(element, from, velocity) {
  const original = { transform: element.style.transform, opacity: element.style.opacity };
  element.setAttribute("data-motion6-driven", "");
  const track = createExpressiveTrack(element, from);
  if (velocity) track.jump(from, velocity);
  return {
    track, element,
    clear() {
      track.destroy();
      element.style.transform = original.transform;
      element.style.opacity = original.opacity;
      element.removeAttribute("data-motion6-driven");
    }
  };
}

function motionAvailable() {
  return currentMotion() === "full" && !document.hidden;
}

function normalizePath(path) {
  return String(path || "/").replace(/\/+$/, "") || "/";
}

/**
 * Hierarchical drill-in/back (parent <-> child path or explicit POP back)
 * slides laterally; sibling/top-level internal menu switches emerge in place
 * (pop-in) so menus feel grounded rather than sliding from the side.
 */
function isHierarchicalRoute(fromPath, toPath, direction, flow) {
  const from = normalizePath(fromPath);
  const to = normalizePath(toPath);
  if (from === to) return false;
  if (to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) return true;
  return direction * flow < 0;
}

function shareKey(from, to) {
  const material = /^(\/materials\/catalog\/[^/]+)(?:\/sheets\/([^/]+))?$/.exec(to)
    || /^(\/materials\/catalog\/[^/]+)(?:\/sheets\/([^/]+))?$/.exec(from);
  if (!material) return "";
  if ((from === "/materials" && to === material[1]) || (to === "/materials" && from === material[1])) return material[1];
  const sheet = material[2] ? material : /^(\/materials\/catalog\/[^/]+)\/sheets\/([^/]+)$/.exec(from);
  return sheet && ((from === sheet[1] && to === sheet[0]) || (to === sheet[1] && from === sheet[0])) ? sheet[0] : "";
}

function coverFor(surface, key) {
  return [...(surface?.querySelectorAll(coverSelector) || [])].find(el => el.dataset.motion6Cover === key);
}

/**
 * Keep routing, Suspense, focus and component ownership in React. Only a
 * bounded, inert visual copy survives a route commit, in a single exit layer.
 */
/** @extends {Component<{path: string, direction: number, children: import("react").ReactNode}>} */
export default class ExpressiveRoutes extends Component {
  anchor = createRef();
  incoming = null;
  outgoing = null;
  flight = null;
  observer = null;
  pendingRoute = null;

  componentDidMount() {
    this.anchor.current?.setAttribute("inert", "");
    window.addEventListener(MOTION_CHANGE, this.environmentChanged);
    document.addEventListener("visibilitychange", this.environmentChanged);
  }

  componentWillUnmount() {
    window.removeEventListener(MOTION_CHANGE, this.environmentChanged);
    document.removeEventListener("visibilitychange", this.environmentChanged);
    this.cancel();
  }

  environmentChanged = () => {
    if (!motionAvailable()) this.cancel();
  };

  syncShellActive() {
    const shell = this.anchor.current?.closest(".page-shell");
    if (!shell) return;
    if (this.incoming || this.outgoing) shell.setAttribute("data-motion6-route-active", "");
    else shell.removeAttribute("data-motion6-route-active");
  }

  cancel() {
    this.observer?.disconnect();
    this.observer = null;
    this.pendingRoute = null;
    this.clearIncoming();
    this.clearOutgoing();
    this.clearFlight();
    this.reveal?.clear();
    this.reveal = null;
    this.syncShellActive();
  }

  clearIncoming() {
    this.incoming?.clear();
    this.incoming = null;
    this.syncShellActive();
  }

  clearOutgoing() {
    this.outgoing?.track.destroy();
    this.outgoing?.box.remove();
    this.outgoing = null;
    this.syncShellActive();
  }

  clearFlight() {
    if (!this.flight) return;
    this.flight.track.destroy();
    this.flight.box.remove();
    this.flight.target?.removeAttribute("data-motion6-cover-in-flight");
    this.flight = null;
  }

  viewport() {
    const shell = this.anchor.current.closest(".page-shell");
    const box = shell?.getBoundingClientRect();
    return {
      top: Math.max(box?.top || 0, 0),
      bottom: Math.min(box?.bottom || window.innerHeight, window.innerHeight),
      left: Math.max(box?.left || 0, 0),
      right: Math.min(box?.right || window.innerWidth, window.innerWidth)
    };
  }

  getSnapshotBeforeUpdate(previous) {
    if (previous.path === this.props.path) return null;
    if (!motionAvailable() || isProtectedWorkspaceRoute(previous.path) || isProtectedWorkspaceRoute(this.props.path)) return null;
    const anchor = this.anchor.current;
    const oldSurface = surfaceFor(anchor);
    const viewport = this.viewport();
    const key = shareKey(previous.path, this.props.path);
    const cover = key ? coverFor(oldSurface, key) : null;
    const coverRect = visibleBox(cover, viewport);
    const rapid = Boolean(this.incoming || this.outgoing);
    const oldLoading = Boolean(oldSurface && (oldSurface.matches(pending) || oldSurface.querySelector(pending)));
    const live = !rapid ? this.incoming?.track.state() : null;
    const returning = !rapid && this.outgoing?.path === this.props.path ? this.outgoing.track.state() : null;
    const sharedFlight = this.flight?.key === key ? this.flight : null;
    // During rapid multi-page clicks, never clone a mid-flight or loading screen;
    // let the latest destination emerge cleanly without stacked ghosts.
    const content = !rapid && !oldLoading && oldSurface ? snapshotOf(oldSurface, viewport) : null;
    if (content && coverRect) {
      coverFor(content.clone, key)?.setAttribute("data-motion6-cover-in-flight", "");
    }
    return {
      previous: previous.path, viewport, content, live, returning, key, rapid,
      cover: !rapid && coverRect ? { element: cover.cloneNode(true), rect: coverRect } : null,
      sharedFlight
    };
  }

  componentDidUpdate(previous, _state, capture) {
    if (previous.path === this.props.path) return;
    this.observer?.disconnect();
    this.observer = null;
    this.clearIncoming();
    this.clearOutgoing();
    this.reveal?.clear();
    this.reveal = null;
    if (!capture) { this.cancel(); return; }
    if (capture.sharedFlight !== this.flight) this.clearFlight();

    const { viewport, content, live, returning, key, cover, rapid } = capture;
    const flow = document.documentElement.dir === "rtl" ? -1 : 1;
    const hierarchical = isHierarchicalRoute(capture.previous, this.props.path, this.props.direction, flow);
    const forward = !normalizePath(capture.previous).startsWith(`${normalizePath(this.props.path)}/`) && this.props.direction * flow >= 0;
    const mode = hierarchical && !rapid ? (forward ? "forward" : "back") : "pop";
    const offsets = routeOffsets(viewport.right - viewport.left, forward, flow);
    const enterPose = mode === "pop"
      ? { ...REST_POSE, y: 10, sx: 0.982, sy: 0.982, opacity: 0 }
      : returning?.values || { ...REST_POSE, x: offsets.enter, opacity: offsets.enterOpacity };
    this.pendingRoute = {
      pose: enterPose,
      velocity: mode === "pop" ? undefined : returning?.velocities,
      key: mode === "pop" ? "" : key,
      cover: mode === "pop" ? null : cover,
      viewport,
      mode,
      forward,
      entered: false,
      waitForCover: mode !== "pop" && Boolean(key)
    };

    if (content && mode !== "pop") {
      const clip = document.createElement("div");
      clip.className = "motion6-route-clip";
      clip.style.inset = `${viewport.top}px ${window.innerWidth - viewport.right}px ${window.innerHeight - viewport.bottom}px ${viewport.left}px`;
      clip.style.zIndex = forward ? "0" : "2";
      const body = document.createElement("div");
      const x = live?.values.x || 0;
      if (forward) {
        body.style.position = "absolute";
        body.style.left = `${content.rect.left - viewport.left - x}px`;
        body.style.top = `${content.rect.top - viewport.top}px`;
        body.style.width = `${content.rect.width}px`;
        body.append(content.clone);
      } else {
        // When popping back, the exiting screen slides above the incoming one.
        // Wrap it in a full-viewport opaque sheet so the two screens never bleed through.
        body.className = "motion6-route-sheet";
        const inner = document.createElement("div");
        inner.style.position = "absolute";
        inner.style.left = `${content.rect.left - viewport.left - x}px`;
        inner.style.top = `${content.rect.top - viewport.top}px`;
        inner.style.width = `${content.rect.width}px`;
        inner.append(content.clone);
        body.append(inner);
      }
      clip.append(body);
      this.anchor.current.append(clip);
      content.clone.style.transform = "none";
      content.clone.style.opacity = "1";
      const track = createExpressiveTrack(body, live?.values || REST_POSE);
      if (live) track.jump(live.values, live.velocities);
      this.outgoing = { path: capture.previous, box: clip, track };
      this.syncShellActive();
      track.move({ ...REST_POSE, x: offsets.exit, opacity: offsets.exitOpacity }, {
        finish: () => { if (this.outgoing?.track === track) this.clearOutgoing(); }
      });
    }

    this.bindRoute();
    if (this.pendingRoute && typeof window.MutationObserver === "function") {
      const parent = this.anchor.current.parentElement;
      this.observer = new window.MutationObserver(() => this.bindRoute());
      this.observer.observe(parent, { childList: true, subtree: true });
    }
  }

  bindRoute() {
    const route = this.pendingRoute;
    const anchor = this.anchor.current;
    if (!route || !anchor || !motionAvailable()) return;
    const surface = surfaceFor(anchor);
    const loading = surface && (surface.matches(pending) || surface.querySelector(pending));
    if (!surface || surface.matches(protectedContent) || surface.querySelector("[data-motion6-protected]")) return;

    const target = route.key && !loading ? coverFor(surface, route.key) : null;
    const live = this.incoming?.track.state();
    const nextPose = live?.values || route.pose;
    if (!route.entered || (this.incoming && this.incoming.element !== surface)) {
      this.clearIncoming();
      route.entered = true;
      // Measure the untranslated surface against the route viewport so the
      // forward opaque sheet covers the exact page-shell width with zero bleed-through.
      surface.style.transform = "";
      const restRect = surface.getBoundingClientRect();
      const gutterLeft = Math.max(0, Math.ceil(restRect.left - route.viewport.left));
      const gutterRight = Math.max(0, Math.ceil(route.viewport.right - restRect.right));
      const gutterTop = Math.max(0, Math.ceil(restRect.top - route.viewport.top));
      const player = trackElement(surface, nextPose, live?.velocities || route.velocity);
      const clear = player.clear;
      surface.setAttribute("data-motion6-route-enter", route.mode);
      if (route.mode === "forward") {
        surface.style.setProperty("--motion6-gutter-left", `${gutterLeft}px`);
        surface.style.setProperty("--motion6-gutter-right", `${gutterRight}px`);
        surface.style.setProperty("--motion6-gutter-top", `${gutterTop}px`);
      }
      player.clear = () => {
        surface.removeAttribute("data-motion6-route-enter");
        surface.style.removeProperty("--motion6-gutter-left");
        surface.style.removeProperty("--motion6-gutter-right");
        surface.style.removeProperty("--motion6-gutter-top");
        clear();
      };
      this.incoming = player;
      this.syncShellActive();
      const duration = route.mode === "pop" ? 300 : undefined;
      player.track.move(REST_POSE, { duration, finish: () => { if (this.incoming === player) this.clearIncoming(); } });
    }
    if (route.waitForCover && !loading) {
      route.waitForCover = false;
      this.animateCover(route, target, nextPose);
    }
    if (loading) {
      route.wasLoading = true;
      return;
    }
    if (route.wasLoading) {
      const content = surface.querySelector("[data-p2-route-unit], .section-heading") || surface.firstElementChild;
      if (content instanceof HTMLElement && !content.matches(protectedContent) && !content.querySelector(protectedContent)) {
        this.reveal?.clear();
        const player = trackElement(content, { ...REST_POSE, y: 8, opacity: 0.65 });
        this.reveal = player;
        player.track.move(REST_POSE, { finish: () => {
          if (this.reveal === player) { player.clear(); this.reveal = null; }
        } });
      }
    }
    this.observer?.disconnect();
    this.observer = null;
    this.pendingRoute = null;
  }

  animateCover(route, target, currentPose) {
    const rect = visibleBox(target, route.viewport);
    if (!rect || (!route.cover && !this.flight)) {
      this.clearFlight();
      this.outgoing?.box.querySelector("[data-motion6-cover-in-flight]")?.removeAttribute("data-motion6-cover-in-flight");
      return;
    }

    let flight = this.flight;
    if (!flight) {
      const { element, rect: source } = route.cover;
      const box = document.createElement("div");
      box.className = "motion6-cover-flight";
      box.style.width = `${source.width}px`;
      box.style.height = `${source.height}px`;
      element.removeAttribute("data-motion6-cover-in-flight");
      box.append(element);
      this.anchor.current.append(box);
      flight = {
        box, key: route.key, width: source.width, height: source.height,
        track: createExpressiveTrack(box, { ...REST_POSE, x: source.left, y: source.top })
      };
      this.flight = flight;
    }
    flight.target?.removeAttribute("data-motion6-cover-in-flight");
    flight.target = target;
    target.setAttribute("data-motion6-cover-in-flight", "");
    flight.track.move({
      ...REST_POSE, x: rect.left - currentPose.x, y: rect.top,
      sx: rect.width / flight.width, sy: rect.height / flight.height
    }, { duration: 429, finish: () => { if (this.flight === flight) this.clearFlight(); } });
  }

  render() {
    return <>{this.props.children}<div ref={this.anchor} className="motion6-route-layers" aria-hidden="true" /></>;
  }
}
