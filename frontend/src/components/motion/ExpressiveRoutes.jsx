import { Component, createRef } from "react";
import { createExpressiveTrack, REST_POSE } from "../../lib/expressiveMotion.js";
import { currentMotion, isMaterialCatalogRoute, isProtectedWorkspaceRoute, MOTION_CHANGE } from "../../lib/motionPolicy.js";

const pending = "[data-route-loading], .loading-panel[aria-busy='true']";
const protectedContent = "canvas, iframe, video, [data-motion6-protected]";
const coverSelector = "[data-motion6-cover]";
const snapshotBudget = 320;
const isQuestionDirectoryRoute = (path) => /^\/questions(?:\/categories\/[^/]+(?:\/subjects\/[^/]+(?:\/sheets\/[^/]+)?)?)?\/?$/.test(path);
const isMaterialsHubRoute = (path) => ["/materials", "/paper-workspace", "/materials/summaries"].includes(path);
const isPaperSetupRoute = (path) => /^\/paper-workspace\/?$/.test(path);
const isReviewDirectoryRoute = (path) => /^\/review(?:\/bank)?\/?$/.test(path);
// Primary study destinations use exactly the same entrance as Dashboard and
// Store. The slower, larger pop remains reserved for their inner directories.
const isPrimaryStudyPage = (path) => /^\/(materials|questions|review)\/?$/.test(path);
const isDirectoryPop = (path) => !isPrimaryStudyPage(path) && (isMaterialCatalogRoute(path) || isQuestionDirectoryRoute(path) || isReviewDirectoryRoute(path) || isPaperSetupRoute(path));
const isSheetDirectory = (path) => /^\/materials\/catalog\/[^/]+\/?$/.test(path) || /^\/questions\/categories\/[^/]+\/subjects\/[^/]+\/?$/.test(path);
const directoryDuration = (path) => isSheetDirectory(path) ? 540 : 480;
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
    for (const element of surface.querySelectorAll(cascadeTargets)) {
      if (count >= CASCADE_LIMIT) break;
      if (!(element instanceof HTMLElement) || seen.has(element) || !element.getClientRects().length ||
          element.matches(pending) || element.querySelector(pending) || element.matches(protectedContent) || element.querySelector(protectedContent)) continue;
      const bounds = element.getBoundingClientRect();
      if (bounds.bottom < (viewport?.top ?? 0) || bounds.top > Math.min(viewport?.bottom ?? window.innerHeight, window.innerHeight) + 100) continue;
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
  const observer = new MutationObserver(reveal);
  observer.observe(surface, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy"] });
  const timer = window.setTimeout(() => observer.disconnect(), 2000);
  return {
    clear() {
      disposed = true;
      window.clearTimeout(timer);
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
  cascade = null;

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
    this.cascade?.clear();
    this.cascade = null;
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
    const hubSwitch = isMaterialsHubRoute(previous.path) && isMaterialsHubRoute(this.props.path);
    if (!motionAvailable() || isBlockedWorkspace(previous.path) || isBlockedWorkspace(this.props.path)) return null;
    const anchor = this.anchor.current;
    const oldSurface = surfaceFor(anchor);
    const viewport = this.viewport();
    const primaryStudy = isPrimaryStudyPage(this.props.path);
    const materialPop = isDirectoryPop(this.props.path);
    const leavingMaterial = !primaryStudy && isDirectoryPop(previous.path);
    const key = primaryStudy || materialPop || leavingMaterial ? "" : shareKey(previous.path, this.props.path);
    const cover = key ? coverFor(oldSurface, key) : null;
    const coverRect = visibleBox(cover, viewport);
    const rapid = Boolean(this.incoming || this.outgoing);
    const oldLoading = Boolean(oldSurface && (oldSurface.matches(pending) || oldSurface.querySelector(pending)));
    const sharedFlight = this.flight?.key === key ? this.flight : null;
    // During rapid multi-page clicks, never clone a mid-flight or loading screen;
    // let the latest destination emerge cleanly without stacked ghosts.
    const content = !hubSwitch && !rapid && !oldLoading && oldSurface ? snapshotOf(oldSurface, viewport) : null;
    if (content && coverRect) {
      coverFor(content.clone, key)?.setAttribute("data-motion6-cover-in-flight", "");
    }
    return {
      previous: previous.path, viewport, content, key, rapid, materialPop, leavingMaterial, hubSwitch, primaryStudy,
      cover: !rapid && coverRect ? { element: cover.cloneNode(true), rect: coverRect } : null,
      sharedFlight
    };
  }

  componentDidUpdate(previous, _state, capture) {
    if (previous.path === this.props.path) return;
    this.observer?.disconnect();
    this.observer = null;
    this.cascade?.clear();
    this.cascade = null;
    this.clearIncoming();
    this.clearOutgoing();
    this.reveal?.clear();
    this.reveal = null;
    if (!capture) { this.cancel(); return; }
    if (capture.sharedFlight !== this.flight) this.clearFlight();

    const { viewport, content, key, cover, materialPop, leavingMaterial, hubSwitch, primaryStudy } = capture;
    this.pendingRoute = {
      hubSwitch,
      primaryStudy,
      reviewDirectory: isReviewDirectoryRoute(this.props.path),
      duration: materialPop ? directoryDuration(this.props.path) : 300,
      pose: materialPop
        ? { ...REST_POSE, y: 8, sx: .955, sy: .955, opacity: 0 }
        : { ...REST_POSE, y: 10, sx: .982, sy: .982, opacity: 0 },
      materialPop,
      key,
      cover,
      viewport,
      entered: false,
      waitForCover: Boolean(key)
    };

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
      if (materialPop || leavingMaterial) body.style.transformOrigin = "center top";
      body.append(content.clone);
      clip.append(body);
      this.anchor.current.append(clip);
      content.clone.style.transform = "none";
      content.clone.style.opacity = "1";
      const track = createExpressiveTrack(body, REST_POSE);
      this.outgoing = { path: capture.previous, box: clip, track };
      this.syncShellActive();
      const popExit = materialPop || leavingMaterial;
      track.move(
        popExit ? { ...REST_POSE, sx: 0.96, sy: 0.96, opacity: 0 } : { ...REST_POSE, sx: 0.992, sy: 0.992, opacity: 0 },
        {
          duration: popExit ? 180 : 150,
          finish: () => { if (this.outgoing?.track === track) this.clearOutgoing(); }
        }
      );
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
    const loadingSelector = route.reviewDirectory ? "[data-route-loading]" : pending;
    const loading = surface && (surface.matches(loadingSelector) || surface.querySelector(loadingSelector));
    if (!surface) return;
    if (surface.matches(protectedContent) || surface.querySelector("[data-motion6-protected]")) {
      this.cancel();
      return;
    }
    // Directory and hub routes share one pop, applied only to ready content.
    // Inline review sections load independently; never block the whole center
    // waiting for every optional request, and never animate a route skeleton.
    if ((route.materialPop || route.primaryStudy) && loading) return;

    const target = route.key && !loading ? coverFor(surface, route.key) : null;
    const live = this.incoming?.track.state();
    const nextPose = live?.values || route.pose;
    if (!route.entered || (this.incoming && this.incoming.element !== surface)) {
      this.clearIncoming();
      route.entered = true;
      const player = trackElement(surface, nextPose, live?.velocities);
      const clear = player.clear;
      surface.setAttribute("data-motion6-route-enter", route.materialPop ? "directory-pop" : "pop");
      player.clear = () => {
        surface.removeAttribute("data-motion6-route-enter");
        clear();
      };
      this.incoming = player;
      this.syncShellActive();
      player.track.move(REST_POSE, { duration: route.duration, finish: () => { if (this.incoming === player) this.clearIncoming(); } });
    }
    if (!loading && !this.cascade) this.cascade = createContentCascade(surface, this.props.path);
    if (route.waitForCover && !loading) {
      route.waitForCover = false;
      this.animateCover(route, target, nextPose);
    }
    if (loading) {
      route.wasLoading = true;
      return;
    }
    if (route.wasLoading && !this.cascade) {
      const content = surface.querySelector("[data-p2-route-unit], .section-heading") || surface.firstElementChild;
      if (content instanceof HTMLElement && !content.matches(protectedContent) && !content.querySelector(protectedContent)) {
        this.reveal?.clear();
        const revealPose = route.materialPop
          ? { ...REST_POSE, sx: .98, sy: .98, opacity: .65 }
          : { ...REST_POSE, y: 8, opacity: .65 };
        const player = trackElement(content, revealPose);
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
