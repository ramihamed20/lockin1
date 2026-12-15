import { useLayoutEffect, useState } from "react";
import { EXPRESSIVE_MOTION } from "../../lib/motionVariant.js";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { useI18n } from "../I18nProvider.jsx";
import { useMediaQuery } from "../../hooks/useMediaQuery.js";
import { directorySearchMessages, filterDirectory } from "../../lib/directorySearch.js";
import "./searchable-directory.css";

export function SearchableDirectory({ items, getTitle = (item) => item.title, children }) {
  const { locale } = useI18n();
  const copy = directorySearchMessages[locale] || directorySearchMessages.en;
  const [query, setQuery] = useState("");
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [animateListRef, enableListAnimation] = useAutoAnimate({ duration: 150, easing: "ease-out" });
  useLayoutEffect(() => {
    enableListAnimation(!reducedMotion && !EXPRESSIVE_MOTION);
  }, [enableListAnimation, reducedMotion]);
  // Small directories need no additional controls.
  const searchable = items.length > 5 || Boolean(query);
  function updateQuery(value) {
    // Route entrance and user-triggered list reflow have separate owners.
    enableListAnimation(!reducedMotion);
    setQuery(value);
  }
  const visible = filterDirectory(items, query, getTitle);
  return <div className="searchable-directory">
    {searchable && <div className="directory-search-controls">
      <label className="field"><span>{copy.label}</span><input type="search" value={query} onChange={event => updateQuery(event.target.value)} autoComplete="off" dir="auto" /></label>
      {query && <button type="button" className="btn btn-soft" onClick={() => updateQuery("")}>{copy.clear}</button>}
    </div>}
    {visible.length ? children(visible, reducedMotion ? undefined : animateListRef) : <p role="status">{copy.empty}</p>}
  </div>;
}
