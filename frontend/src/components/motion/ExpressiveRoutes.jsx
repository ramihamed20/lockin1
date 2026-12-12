import { Component, createRef } from "react";
import { DASHBOARD_ROUTE_MOTION, navigationEntranceKeyframes } from "../../lib/expressiveMotion.js";
import { usesStudentRouteEntrance } from "../../lib/navigationRoute.js";
import { currentMotion, MOTION_CHANGE } from "../../lib/motionPolicy.js";

const pending = "[data-route-fallback], [data-route-loading], .loading-panel[aria-busy='true']";
const protectedContent = "canvas, iframe, video, [data-motion6-protected]";
const keyframes = navigationEntranceKeyframes();

function motionAvailable() {
  return currentMotion() === "full" && !document.hidden;
}

/** @extends {Component<{path: string, visit: string, direction: number, children: import("react").ReactNode}>} */
export default class ExpressiveRoutes extends Component {
  anchor = createRef();
  animation = null;
  observer = null;

  componentDidMount() {
    window.addEventListener(MOTION_CHANGE, this.environmentChanged);
    document.addEventListener("visibilitychange", this.environmentChanged);
    // The intro owns the first paint. Returning from a shell-less route
    // mounts this region again and the new destination owns its entrance.
    if (this.props.direction) this.begin();
  }

  componentDidUpdate(previous) {
    if (previous.visit === this.props.visit) return;
    this.cancel();
    this.begin();
  }

  componentWillUnmount() {
    window.removeEventListener(MOTION_CHANGE, this.environmentChanged);
    document.removeEventListener("visibilitychange", this.environmentChanged);
    this.cancel();
  }

  environmentChanged = () => {
    if (!motionAvailable()) this.cancel();
  };

  stopWatching() {
    this.observer?.disconnect();
    this.observer = null;
  }

  cancel() {
    this.stopWatching();
    this.animation?.();
    this.animation = null;
  }

  begin() {
    const parent = this.anchor.current?.parentElement;
    if (!parent || !usesStudentRouteEntrance(this.props.path) || !motionAvailable() || this.enter(parent)) return;
    if (typeof MutationObserver !== "function") return;
    this.observer = new MutationObserver(records => {
      // Suspense can change the display style on the route node. Ignore
      // unrelated inline style updates from widgets inside a pending route.
      const affectsRoute = records.some(record => record.attributeName !== "style" || record.target.parentElement === parent);
      if (affectsRoute && this.enter(parent)) this.stopWatching();
    });
    this.observer.observe(parent, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "style", "data-route-loading", "data-route-fallback", "data-motion6-protected"] });
  }

  enter(parent) {
    if (!motionAvailable()) return true;
    const surface = parent.querySelector(":scope > .page, :scope > .feature-coming-soon");
    if (!surface || surface.hidden || surface.style.display === "none" || surface.matches(pending) || surface.querySelector("[data-route-loading]")) return false;
    if (surface.matches(protectedContent) || surface.querySelector("[data-motion6-protected]") || typeof surface.animate !== "function") return true;

    let animation;
    try {
      animation = surface.animate(keyframes, { duration: DASHBOARD_ROUTE_MOTION.enterDuration, easing: "linear", fill: "backwards" });
    } catch { return true; }
    const clear = () => {
      animation.onfinish = null;
      animation.cancel();
      surface.removeAttribute("data-motion6-route-enter");
      parent.removeAttribute("data-motion6-route-active");
    };
    this.animation = clear;
    surface.setAttribute("data-motion6-route-enter", "pop");
    parent.setAttribute("data-motion6-route-active", "");
    animation.onfinish = () => {
      if (this.animation === clear) this.cancel();
    };
    return true;
  }

  render() {
    return <>{this.props.children}<span ref={this.anchor} hidden aria-hidden="true" /></>;
  }
}
