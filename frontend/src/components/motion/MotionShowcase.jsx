import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, domMax, LayoutGroup, LazyMotion } from "motion/react";
import * as m from "motion/react-m";
import { useAutoAnimate } from "@formkit/auto-animate/react";
import { Bookmark, ArrowRight, Check } from "lucide-react";
import { effectiveMotion, MOTION_PREFS, motionTokens } from "../../lib/motionPolicy.js";
import { useMotionPolicy } from "./MotionProvider.jsx";
import "./motion-showcase.css";

const pages = ["Dashboard", "Materials", "Anatomy"];
const cards = ["Lecture notes", "Practice questions", "Weekly review"];
// Scale sequence adapted from pqoqubbw/icons. See NOTICE.md.
const shrink = { scaleX: [1, .9, 1.1, .95, 1], scaleY: [1, 1.3, .9, 1.05, 1] };

function SampleDialog({ modern, level }) {
  const ref = useRef(null);
  const title = useId();
  const [open, setOpen] = useState(false);
  return <>
    <button className="btn btn-soft" type="button" onClick={() => {
      ref.current?.showModal();
      setOpen(true);
    }}>Open details</button>
    <dialog ref={ref} aria-labelledby={title} onClose={() => setOpen(false)}>
      <m.div initial={false}
        animate={modern && open && level !== "reduced" ? { y: [level === "light" ? 5 : 12, 0], opacity: [.8, 1] } : { y: 0, opacity: 1 }}
        transition={{ duration: level === "light" ? .12 : .24 }}>
        <h3 id={title}>Sample sheet details</h3>
        <p>Three sections and practice questions.</p>
        <form method="dialog"><button className="btn btn-primary">Close</button></form>
      </m.div>
    </dialog>
  </>;
}

function Pane({ modern, page, go, saved, onSave, receipt, pending, level, reverse, rtl }) {
  const group = useId();
  const full = modern && level === "full";
  const moving = modern && level !== "reduced";
  const sign = (reverse ? -1 : 1) * (rtl ? -1 : 1);
  const [list, enable] = useAutoAnimate({ duration: 150, easing: "ease-out" });
  useEffect(() => enable(full && pending === "ready"), [enable, full, pending]);
  const [reordered, setReordered] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const change = () => setVisible(!document.hidden);
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  const canAnimate = moving && visible;
  const steps = reordered ? [...cards].reverse() : cards;
  return <section className="motion-sample" data-demo-motion={level}>
    <h2>{modern ? "Motion 2.0" : "Previous styling"}</h2>
    <LayoutGroup id={group}>
      <nav aria-label={modern ? "Motion 2.0 sample navigation" : "Previous sample navigation"}>
        {pages.map((name, index) => <button key={name} className="btn btn-soft" type="button"
          aria-current={page === index ? "page" : undefined} onClick={() => go(index)}>
          {full && visible && page === index && <m.span className="motion-sample-indicator" layoutId="active-tab" transition={motionTokens.functional} />}
          <span>{name}</span>
        </button>)}
      </nav>
    </LayoutGroup>
    <div className="motion-sample-frame" data-pending={pending}>
      {canAnimate && <AnimatePresence initial={false} mode="sync" custom={sign}>
        <m.div key={page} aria-hidden="true" className="motion-sample-signal"
          initial={{ x: sign * (full ? 16 : 6), opacity: .35 }}
          animate={{ x: 0, opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: full ? .22 : .12, ease: [.22, 1, .36, 1] }} />
      </AnimatePresence>}
      <div className="motion-sample-copy" key={page + ":" + pending}>
        <h3>{pages[page]}</h3>
        {pending === "slow" && <div className="motion-sample-skeleton" role="status" aria-label="Loading sample"><span /><span /><span /></div>}
        {pending === "fast" && <span className="visually-hidden" role="status">Loading sample</span>}
        {(pending === "error" || pending === "offline") && <div role="status">
          <p>{pending === "error" ? "The sample request failed." : "The sample is offline."}</p>
          <button className="btn btn-soft" type="button" onClick={() => go(page, "slow")}>Retry</button>
        </div>}
        {pending === "ready" && <ul ref={modern ? list : undefined}>
          {steps.map((item, index) => <li key={item}><m.span
            initial={full && visible ? { y: 9, opacity: .78 } : false}
            animate={{ y: 0, opacity: 1 }}
            transition={full && visible ? { ...motionTokens.functional, delay: index * .028 } : { duration: 0 }}>
            <small>{String(cards.indexOf(item) + 1).padStart(2, "0")}</small>{item}
          </m.span></li>)}
        </ul>}
      </div>
    </div>
    <div className="motion-sample-actions">
      <button type="button" className="btn btn-soft" onClick={() => go(Math.max(0, page - 1))} disabled={page === 0}>Back</button>
      <button type="button" className="btn btn-soft" onClick={() => setReordered(!reordered)} disabled={pending !== "ready"}>Reorder</button>
      <SampleDialog modern={modern} level={visible ? level : "reduced"} />
      <button type="button" className="btn btn-soft" aria-pressed={saved} onClick={onSave}>
        <m.span key={receipt} initial={false} className="motion-sample-bookmark" aria-hidden="true"
          animate={full && visible && saved && receipt > 0 ? shrink : { scaleX: 1, scaleY: 1 }}
          transition={{ duration: .6, ease: "easeOut" }}>
          <Bookmark size={18} fill={saved ? "currentColor" : "none"} />
        </m.span>
        {saved ? "Saved" : "Save"}
      </button>
    </div>
  </section>;
}

export default function MotionShowcase() {
  const [direction, setDirection] = useState("ltr");
  const [preference, setPreference] = useState("auto");
  const [mode, setMode] = useState("fast");
  const [state, setState] = useState({ page: 0, reverse: false, pending: "ready" });
  const [save, setSave] = useState({ saved: false, receipt: 0 });
  const timer = useRef(0);
  const { systemReduced } = useMotionPolicy();
  const level = effectiveMotion(preference, systemReduced);

  useEffect(() => {
    const previous = document.title;
    document.title = "Lock-in · Motion Showcase";
    return () => {
      window.clearTimeout(timer.current);
      document.title = previous;
    };
  }, []);

  function go(page, override) {
    const selected = override || mode;
    window.clearTimeout(timer.current);
    setState((before) => ({ page, reverse: page < before.page, pending: selected === "slow" ? "fast" : selected }));
    if (selected === "error" || selected === "offline") return;

    const settle = () => setState((current) => ({ ...current, pending: "ready" }));
    if (selected === "slow") {
      timer.current = window.setTimeout(() => {
        setState((current) => ({ ...current, pending: "slow" }));
        timer.current = window.setTimeout(settle, 540);
      }, 160);
    } else timer.current = window.setTimeout(settle, 65);
  }

  function toggleSaved() {
    // Both samples display the same confirmed synthetic state.
    setSave((previous) => ({ saved: !previous.saved, receipt: previous.receipt + 1 }));
  }

  const props = { ...state, go, ...save, onSave: toggleSaved, level, rtl: direction === "rtl" };
  return <main className="motion-showcase" dir={direction}>
    <header className="motion-showcase-head">
      <a href="#/dashboard"><ArrowRight size={17} aria-hidden="true" /> Lock-in</a>
      <h1>Motion Showcase</h1>
      <p>Compare the two previews with the same sample data and timing.</p>
    </header>
    <div className="motion-showcase-controls">
      <label className="field">Motion <select value={preference} onChange={(event) => setPreference(event.target.value)}>
        {MOTION_PREFS.map((option) => <option key={option} value={option}>{option[0].toUpperCase() + option.slice(1)}</option>)}
      </select></label>
      <label className="field">Direction <select value={direction} onChange={(event) => setDirection(event.target.value)}>
        <option value="ltr">LTR</option><option value="rtl">RTL</option>
      </select></label>
      <label className="field">Sample response <select value={mode} onChange={(event) => setMode(event.target.value)}>
        <option value="fast">Fast</option><option value="slow">Slow</option>
        <option value="error">Error</option><option value="offline">Offline</option>
      </select></label>
    </div>
    <p className="motion-showcase-policy" role="status"><Check size={16} aria-hidden="true" /> Effective motion: {level}{systemReduced ? " (device setting)" : ""}</p>
    <LazyMotion features={domMax} strict>
      <div className="motion-showcase-comparison">
        <Pane {...props} modern={false} />
        <Pane {...props} modern />
      </div>
    </LazyMotion>
  </main>;
}
