import { Component, createRef } from "react";
import { createExpressiveTrack, REST_POSE, DASHBOARD_ROUTE_MOTION } from "../../lib/expressiveMotion.js";
import { currentMotion, isProtectedWorkspaceRoute, MOTION_CHANGE } from "../../lib/motionPolicy.js";

const pending = "[data-route-loading], .loading-panel[aria-busy='true']";
const protectedContent = "canvas, iframe, video, [data-motion6-protected]";
const snapshotBudget = 320;
const isPaperSetupRoute = (path) => /^\/paper-workspace\/?$/.test(path);
const isReviewDirectoryRoute = (path) => /^\/review(?:\/bank)?\/?$/.test(path);
const isPrimaryStudyPage = (path) => /^\/(materials|questions|review)\/?$/.test(path);
const isSheetDirectory = (path) => /^\/materials\/catalog\/[^/]+\/?$/.test(path) || /^\/questions\/categories\/[^/]+\/subjects\/[^/]+\/?$/.test(path);
const isBlockedWorkspace = (path) => isProtectedWorkspaceRoute(path) && !isPaperSetupRoute(path);

// Only animate stable, top-level cards in safe directory surfaces. Avoid
// question sessions, editors, scrolling media and nested duplicate effects.
const cascadeTargets = [
  ".review-center-layout > :is(section, .review-week-progress)",
  ".review-bank-overview",
  ".review-bank-subjects > *",
  ".questions-category-grid > *",
  ".catalog-material-grid > *",
  ".catalog-sheet-grid > *",
  ".catalog-directory-header:not(.visually-hidden)",
  ".question-directory > header:not(.visually-hidden)",
  ".paper-setup > :is(header, .paper-panel)",
  ".dashboard > :is(.continue-section, .dash-states, .dashboard-secondary, [data-p2-stagger])"
].join(", ");
const cascadePath = path => isPrimaryStudyPage(path) || isSheetDirectory(path) || isPaperSetupRoute(path)
  || isReviewDirectoryRoute(path) || /^\/(?:dashboard)?\/?$/.test(path)
  || /^\/questions\/categories\/[^/]+\/?$/.test(path);
const CASCADE_LIMIT = 8;
const CASCADE_DURATION = 350;

function createContentCascade(surface, path) {
  if (!cascadePath(path) || !motionAvailable() || surface.querySelector("[data-motion6-protected]")) return null;
  const started = performance.now();
  const seen = new WeakSet();
  const animations = new Map();
  let count = 0;
  let disposed = false;
  let revealFrame = 0;
  surface.setAttribute("data-motion6-cascade", "");
  const finish = element => {
    const animation = animations.get(element);
    if (!animation) return;
    animations.delete(element);
    animation.cancel();
    element.removeAttribute("data-motion6-cascade-item");
  };
  const reveal = () => {
    if (disposed || !surface.isConnected || !motionAvailable()) return;
    const viewport = surface.closest(".page-shell")?.getBoundingClientRect();
    const candidates = [];
    for (const element of surface.querySelectorAll(cascadeTargets)) {
      if (count + candidates.length >= CASCADE_LIMIT) break;
      if (!(element instanceof HTMLElement) || seen.has(element) || !element.getClientRects().length ||
          element.matches(pending) || element.querySelector(pending) || element.matches(protectedContent) || element.querySelector(protectedContent)) continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.bottom < (viewport?.top ?? 0) || bounds.top > Math.min(viewport?.bottom ?? window.innerHeight, window.innerHeight) + 100) continue;
      candidates.push(element);
    }
    for (const element of candidates) {
      seen.add(element);
      const index = count++;
      if (element.contains(document.activeElement) || typeof element.animate !== "function") continue;
      // Start the first child as the page emerges; overlap the next cards.
      // Async arrivals never wait through an already elapsed stagger interval.
      const delay = Math.max(0, Math.min(230, 55 + index * 48) - (performance.now() - started));
      element.setAttribute("data-motion6-cascade-item", String(index));
      try {
        const animation = element.animate([
          { opacity: 0, translate: "0 11px" },
          { opacity: 1, translate: "0 0" }
        ], { duration: CASCADE_DURATION, delay, easing: "cubic-bezier(.22,1,.36,1)", fill: "backwards" });
        animations.set(element, animation);
        animation.onfinish = () => finish(element);
      } catch {
        element.removeAttribute("data-motion6-cascade-item");
      }
    }
  };
  const interrupt = event => {
    for (const element of animations.keys()) {
      if (element.contains(event.target)) finish(element);
    }
  };
  surface.addEventListener("pointerdown", interrupt, true);
  surface.addEventListener("focusin", interrupt, true);
  reveal();
  // Independent review requests may resolve after the page has entered.
  // Observe only the first loading window, not later refreshes or scrolling.
  const observer = new MutationObserver(() => {
    if (revealFrame || count >= CASCADE_LIMIT) return;
    revealFrame = window.requestAnimationFrame(() => { revealFrame = 0; reveal(); });
  });
  observer.observe(surface, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy"] });
  const timer = window.setTimeout(() => observer.disconnect(), 2000);
  return {
    clear() {
      disposed = true;
      window.clearTimeout(timer);
      window.cancelAnimationFrame(revealFrame);
      observer.disconnect();
      for (const element of animations.keys()) finish(element);
      surface.removeEventListener("pointerdown", interrupt, true);
      surface.removeEventListener("focusin", interrupt, true);
      surface.removeAttribute("data-motion6-cascade");
    }
  };
}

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

function snapshotOf(element, viewport, budget = snapshotBudget) {
  const rect = visibleBox(element, viewport);
  if (!rect || element.matches(protectedContent)) return null;
  // Stop before walking or cloning long question lists, workspaces or media.
  const walker = document.createTreeWalker(element, window.NodeFilter.SHOW_ELEMENT);
  for (let count = 0; walker.nextNode(); count += 1) {
    const node = walker.currentNode;
    if (count >= budget || (node instanceof window.Element && node.matches(protectedContent))) return null;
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

function trackElement(element, from, velocity, opacityOnly = false) {
  const original = { transform: element.style.transform, opacity: element.style.opacity };
  element.setAttribute("data-motion6-driven", "");
  const track = createExpressiveTrack(element, from, opacityOnly ? (node, pose) => { node.style.opacity = String(Math.max(0, Math.min(1, pose.opacity))); } : undefined);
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

/**
 * Keep routing, Suspense, focus and component ownership in React. Only a
 * bounded, inert visual copy survives a route commit, in a single exit layer.
 */
/** @extends {Component<{path: string, direction: number, children: import("react").ReactNode}>} */
export default class ExpressiveRoutes extends Component {
  anchor = createRef();
  incoming = null;
  outgoing = null;
  observer = null;
  pendingRoute = null;
  cascade = null;
  cascadeFrame = 0;
  heldSurface = null;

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
    this.releaseHeldSurface();
    this.cancelCascadeFrame();
    this.cascade?.clear();
    this.cascade = null;
    this.clearIncoming();
    this.clearOutgoing();
    this.syncShellActive();
  }

  clearIncoming() {
    this.incoming?.clear();
    this.incoming = null;
    this.syncShellActive();
  }

  releaseHeldSurface() {
    if (!this.heldSurface) return;
    this.heldSurface.removeAttribute("data-motion6-await-exit");
    this.heldSurface = null;
  }

  cancelCascadeFrame() {
    if (this.cascadeFrame) window.cancelAnimationFrame(this.cascadeFrame);
    this.cascadeFrame = 0;
  }

  scheduleCascade(surface, drawerHandoff) {
    this.cancelCascadeFrame();
    const path = this.props.path;
    const reveal = () => {
      this.cascadeFrame = 0;
      if (this.props.path !== path || !surface.isConnected || !motionAvailable()) return;
      const drawer = document.getElementById("mobile-drawer");
      if (drawerHandoff && drawer?.style.getPropertyValue("--motion6-drawer-visible") === "visible") {
        this.cascadeFrame = window.requestAnimationFrame(reveal);
        return;
      }
      if (!this.cascade) this.cascade = createContentCascade(surface, path);
    };
    if (drawerHandoff) this.cascadeFrame = window.requestAnimationFrame(reveal);
    else reveal();
  }

  clearOutgoing() {
    this.outgoing?.track.destroy();
    this.outgoing?.box.remove();
    this.outgoing = null;
    this.syncShellActive();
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
    if (!motionAvailable() || isBlockedWorkspace(previous.path) || isBlockedWorkspace(this.props.path)) return null;
    const anchor = this.anchor.current;
    const oldSurface = surfaceFor(anchor);
    const viewport = this.viewport();
    const rapid = Boolean(this.incoming || this.outgoing);
    const oldLoading = Boolean(oldSurface && (oldSurface.matches(pending) || oldSurface.querySelector("[data-route-loading]")));
    // Keep the same bounded outgoing treatment for every ordinary route,
    // including hub switches and browser back. Never clone a mid-flight page.
    // A drawer handoff already has its own exit layer. Do not clone and
    // animate a second old page behind it: this caused both ghost pages and
    // main-thread work during the drawer spring.
    const drawer = document.getElementById("mobile-drawer");
    const drawerHandoff = Boolean(drawer && !drawer.classList.contains("open") &&
      drawer.style.getPropertyValue("--motion6-drawer-visible") === "visible");
    const content = !drawerHandoff && !rapid && !oldLoading && oldSurface ? snapshotOf(oldSurface, viewport) : null;
    return { previous: previous.path, viewport, content, drawerHandoff };
  }

  componentDidUpdate(previous, _state, capture) {
    if (previous.path === this.props.path) return;
    this.observer?.disconnect();
    this.observer = null;
    this.releaseHeldSurface();
    this.cancelCascadeFrame();
    this.cascade?.clear();
    this.cascade = null;
    this.clearIncoming();
    this.clearOutgoing();
    if (!capture) { this.cancel(); return; }

    const { viewport, content, drawerHandoff } = capture;
    this.pendingRoute = { pose: DASHBOARD_ROUTE_MOTION.enter, entered: false, drawerHandoff };

    if (content) {
      const clip = document.createElement("div");
      clip.className = "motion6-route-clip";
      clip.style.inset = `${viewport.top}px ${window.innerWidth - viewport.right}px ${window.innerHeight - viewport.bottom}px ${viewport.left}px`;
      clip.style.zIndex = "0";
      const body = document.createElement("div");
      body.style.position = "absolute";
      body.style.left = `${content.rect.left - viewport.left}px`;
      body.style.top = `${content.rect.top - viewport.top}px`;
      body.style.width = `${content.rect.width}px`;
      body.append(content.clone);
      clip.append(body);
      this.anchor.current.append(clip);
      content.clone.style.transform = "none";
      content.clone.style.opacity = "1";
      const track = createExpressiveTrack(body, REST_POSE);
      this.outgoing = { path: capture.previous, box: clip, track };
      this.syncShellActive();
      track.move(DASHBOARD_ROUTE_MOTION.exit, {
        duration: DASHBOARD_ROUTE_MOTION.exitDuration,
        finish: () => { if (this.outgoing?.track === track) { this.clearOutgoing(); this.bindRoute(); } }
      });
    }

    this.bindRoute();
    if (this.pendingRoute && typeof window.MutationObserver === "function") {
      const parent = this.anchor.current.parentElement;
      this.observer = new window.MutationObserver(() => this.bindRoute());
      this.observer.observe(parent, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy", "data-route-loading"] });
    }
  }

  bindRoute() {
    const route = this.pendingRoute;
    const anchor = this.anchor.current;
    if (!route || !anchor || !motionAvailable()) return;
    const surface = surfaceFor(anchor);
    if (!surface) return;
    if (surface.matches(protectedContent) || surface.querySelector("[data-motion6-protected]")) {
      this.cancel();
      return;
    }
    // Never show the previous page underneath the next one. Let its single
    // canonical exit finish before revealing the next normal route. During
    // drawer navigation there is no outgoing clone, so entrance can overlap.
    if (this.outgoing) {
      if (this.heldSurface !== surface) {
        this.releaseHeldSurface();
        this.heldSurface = surface;
        surface.setAttribute("data-motion6-await-exit", "");
      }
      return;
    }
    this.releaseHeldSurface();
    // A full route fallback is not a destination. Reveal the real Page once;
    // inline cards may load independently just as on Dashboard.
    if (surface.matches(pending) || surface.querySelector("[data-route-loading]")) return;

    const live = this.incoming?.track.state();
    const nextPose = live?.values || route.pose;
    if (!route.entered || (this.incoming && this.incoming.element !== surface)) {
      this.clearIncoming();
      route.entered = true;
      const player = trackElement(surface, nextPose, live?.velocities);
      const clear = player.clear;
      surface.setAttribute("data-motion6-route-enter", "pop");
      player.clear = () => {
        surface.removeAttribute("data-motion6-route-enter");
        clear();
      };
      this.incoming = player;
      this.syncShellActive();
      player.track.move(REST_POSE, { duration: DASHBOARD_ROUTE_MOTION.enterDuration, finish: () => { if (this.incoming === player) this.clearIncoming(); } });
    }
    if (!this.cascade) this.scheduleCascade(surface, route.drawerHandoff);
    this.observer?.disconnect();
    this.observer = null;
    this.pendingRoute = null;
  }

  render() {
    return <>{this.props.children}<div ref={this.anchor} className="motion6-route-layers" aria-hidden="true" /></>;
  }
}
