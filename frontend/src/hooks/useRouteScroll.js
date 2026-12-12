import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

const DIRECTORY_PATH = /^\/(?:materials(?:\/catalog\/[^/]+(?:\/sheets\/[^/]+)?)?|questions(?:\/categories\/[^/]+(?:\/subjects\/[^/]+)?)?|review(?:\/bank)?|notifications|bookmarks)$/;
const MAX_VISITS = 40;

/** @param {import("react").RefObject<HTMLElement>} mainRef */
export function useRouteScroll(mainRef) {
  const { key, pathname, search } = useLocation();
  const navigationType = useNavigationType();
  const previousPath = useRef(/** @type {string | null} */ (null));
  const positions = useRef(new Map());

  useLayoutEffect(() => {
    if (!("scrollRestoration" in window.history)) return undefined;
    const prior = window.history.scrollRestoration;
    window.history.scrollRestoration = "manual";
    return () => { window.history.scrollRestoration = prior; };
  }, []);

  useLayoutEffect(() => {
    const path = pathname.replace(/\/+$/, "") || "/";
    const visitPath = path === "/materials" && new URLSearchParams(search).has("year") ? path + search : path;
    const fromPath = previousPath.current;
    previousPath.current = visitPath;
    const main = mainRef.current;
    if (!main) return undefined;
    const address = path + search;
    const changedPage = fromPath !== visitPath;
    const isDirectory = path !== "/questions/categories/mix" && DIRECTORY_PATH.test(path);
    const saved = positions.current;

    // Browser Back restores one history entry. An explicit Back link can
    // create another entry for its parent directory.
    let target;
    if (isDirectory && changedPage) {
      if (navigationType === "POP") target = saved.get(key);
      else if (navigationType === "PUSH" && fromPath?.startsWith(`${path}/`)) {
        target = Array.from(saved.values()).reverse().find((entry) => entry.address === address);
      }
    }

    const pendingFrame = "[data-route-loading]";
    let waiting = Boolean(target && main.querySelector(pendingFrame));
    function remember() {
      if (!isDirectory || waiting || !main) return;
      saved.delete(key);
      saved.set(key, { address, windowTop: window.scrollY, mainTop: main.scrollTop });
      if (saved.size > MAX_VISITS) saved.delete(saved.keys().next().value);
    }

    function restore() {
      if (!main) return;
      const position = waiting ? null : target;
      main.scrollTo({ top: position?.mainTop ?? 0, left: 0, behavior: "instant" });
      window.scrollTo({ top: position?.windowTop ?? 0, left: 0, behavior: "instant" });
      remember();
    }

    // Shell scroll and PDF scroll belong to separate elements. A pending
    // directory cannot restore its saved position until its real rows exist.
    if (changedPage) restore();
    else remember();
    const observer = waiting ? new window.MutationObserver(() => {
      if (main.querySelector(pendingFrame)) return;
      observer?.disconnect();
      waiting = false;
      restore();
    }) : null;
    observer?.observe(main, { childList: true, subtree: true });

    if (isDirectory) {
      main.addEventListener("scroll", remember, { passive: true });
      window.addEventListener("scroll", remember, { passive: true });
    }
    return () => {
      observer?.disconnect();
      main.removeEventListener("scroll", remember);
      window.removeEventListener("scroll", remember);
    };
  }, [key, mainRef, navigationType, pathname, search]);
}
