import { Component, createRef } from "react";
import { DASHBOARD_ROUTE_MOTION, navigationEntranceKeyframes } from "../../lib/expressiveMotion.js";
import { usesStudentRouteEntrance } from "../../lib/navigationRoute.js";
import { currentMotion, isMaterialCatalogRoute, MOTION_CHANGE } from "../../lib/motionPolicy.js";

const pending = "[data-route-fallback], [data-route-loading], .loading-panel[aria-busy='true']";
const protectedContent = "canvas, iframe, video, [data-motion6-protected]";
const keyframes = navigationEntranceKeyframes();
const materialKeyframes = navigationEntranceKeyframes(true);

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
    const surface = Array.from(parent.children).find(node => node.matches(".page, .feature-coming-soon") && !node.hidden && node.style.display !== "none");
    if (!surface || surface.hidden || surface.style.display === "none" || surface.matches(pending) || surface.querySelector("[data-route-loading]")) return false;
    if (surface.querySelector("[data-materials-subject-view]")) return true;
    if (surface.matches(protectedContent) || surface.querySelector("[data-motion6-protected]") || typeof surface.animate !== "function") return true;

    // A long catalog is not a single texture. Animate only visible cards and
    // nearby non-grid content with the same canonical profile. The remaining
    // cards retain normal scroll geometry and never acquire animation layers.
    const catalog = surface.querySelector("[data-materials-render-grid]");
    const clip = parent.getBoundingClientRect();
    const top = Math.max(0, clip.top);
    const bottom = Math.min(window.innerHeight, clip.bottom);
    const visible = element => {
      const rect = element.getBoundingClientRect();
      return rect.height > 0 && rect.bottom > top && rect.top < bottom;
    };
    const targets = catalog
      ? [...Array.from(catalog.children).filter(visible),
         ...Array.from(catalog.parentElement.children).filter(node => node !== catalog && !node.classList.contains("visually-hidden") && visible(node))]
      : [surface];

    const animations = [];
    let frame = 0;
    let remaining = 0;
    const clear = () => {
      cancelAnimationFrame(frame);
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      surface.removeAttribute("data-motion6-route-enter");
      parent.removeAttribute("data-motion6-route-active");
    };
    try {
      for (const target of targets) {
        const animation = target.animate(isMaterialCatalogRoute(this.props.path) ? materialKeyframes : keyframes, { duration: DASHBOARD_ROUTE_MOTION.enterDuration, easing: "linear", fill: "both" });
        animations.push(animation);
        if (catalog) {
          animation.pause();
          animation.currentTime = 0;
        }
      }
    } catch {
      clear();
      return true;
    }
    if (!animations.length) return true;
    this.animation = clear;
    surface.setAttribute("data-motion6-route-enter", "pop");
    parent.setAttribute("data-motion6-route-active", "");
    remaining = animations.length;
    for (const animation of animations) {
      animation.onfinish = () => {
        remaining -= 1;
        if (!remaining && this.animation === clear) this.cancel();
      };
    }
    // Hold only the first pose through one rendered frame, then start the
    // document-timeline animation. No fixed timeout or hidden full-page layer.
    if (catalog) {
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (this.animation !== clear || !motionAvailable()) return;
          for (const animation of animations) animation.play();
        });
      });
    }
    return true;
  }

  render() {
    return <>{this.props.children}<span ref={this.anchor} hidden aria-hidden="true" /></>;
  }
}
