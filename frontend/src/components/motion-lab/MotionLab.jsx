import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ArrowLeft, Columns2, Gauge, Play, RotateCcw, SlidersHorizontal, Zap } from "lucide-react";
import { currentMotion, MOTION_CHANGE } from "../../lib/motionPolicy.js";
import { BUILD_INFO } from "../../pwa/buildInfo.js";
import { defaults } from "./labMotion.js";
import { pages, variants, walkthrough } from "./labData.js";
import LabPreview from "./LabPreview.jsx";
import { useLabDiagnostics } from "./useLabDiagnostics.js";
import "./motion-lab.css";

const initial = {
  overlay: { type: "sheet", open: false }, saved: false, notes: null, loading: "ready",
  segment: "Sheets", completed: [], expanded: null, reminder: false, tool: "pen",
  reactions: { boy: 0, girl: 0 }, toast: null
};

function Range({ label, value, min, max, step, unit = "", onChange }) {
  return <label className="ml-range">
    <span>{label}<output>{value}{unit}</output></span>
    <input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} />
  </label>;
}

function Diagnostics({ report, recording, start, finish }) {
  return <details className="ml-controls ml-diagnostics">
    <summary><Gauge size={18} /> Performance diagnostics</summary>
    <div className="ml-controls-body">
      <p>Record while you interact. Measurements reflect this browser and any preview shown.</p>
      <button type="button" className="ml-secondary" onClick={recording ? finish : start}>
        {recording ? "Stop measurement" : "Measure next 12 seconds"}
      </button>
      {report && <dl className="ml-metrics" aria-label={`Measurement for ${report.label}`}>
        <div><dt>Preview</dt><dd>{report.label}</dd></div>
        <div><dt>Frames sampled</dt><dd>{report.frames}</dd></div>
        <div><dt>Frame gap p95</dt><dd>{report.p95} ms</dd></div>
        <div><dt>Estimated missed frames</dt><dd>{report.missed}</dd></div>
        <div><dt>Long animation frames</dt><dd>{report.longFrames ?? "Unavailable"}</dd></div>
        <div><dt>Unexpected layout shift</dt><dd>{report.shifts ?? "Unavailable"}</dd></div>
        <div><dt>Input delay p95</dt><dd>{report.input === null ? "No eligible samples" : `${report.input} ms`}</dd></div>
        <div><dt>JavaScript heap</dt><dd>{report.heap === null ? "Unavailable" : `${report.heap} MiB`}</dd></div>
      </dl>}
    </div>
  </details>;
}

export default function MotionLab() {
  const navigate = useNavigate();
  const location = useLocation();
  const navigationType = useNavigationType();
  const requested = new URLSearchParams(location.search).get("demo");
  const active = Object.hasOwn(pages, requested) ? requested : "dashboard";
  const [variant, setVariant] = useState("A");
  const [compare, setCompare] = useState("");
  const [tuning, setTuning] = useState(defaults);
  const [demo, setDemo] = useState(initial);
  const [reduced, setReduced] = useState(() => currentMotion() === "reduced");
  const [playing, setPlaying] = useState(false);
  const activeRef = useRef(active);
  const currentIndex = window.history.state?.idx;
  const previousIndex = useRef(currentIndex);
  const replayTimers = useRef([]);
  const noteRequest = useRef(0);
  const diag = useLabDiagnostics();

  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => {
    const sync = () => setReduced(currentMotion() === "reduced");
    window.addEventListener(MOTION_CHANGE, sync);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    media.addEventListener?.("change", sync);
    return () => {
      window.removeEventListener(MOTION_CHANGE, sync);
      media.removeEventListener?.("change", sync);
      replayTimers.current.forEach(window.clearTimeout);
      noteRequest.current += 1;
    };
  }, []);
  useEffect(() => {
    const toast = demo.toast;
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setDemo(current => current.toast === toast ? { ...current, toast: null } : current), 2700);
    return () => window.clearTimeout(timer);
  }, [demo.toast]);
  useEffect(() => {
    if (navigationType === "POP") setDemo(current => current.overlay.open
      ? { ...current, overlay: { ...current.overlay, open: false } } : current);
  }, [location.key, navigationType]);

  const spec = useMemo(() => ({ ...tuning, variant, reduced }), [tuning, variant, reduced]);
  const mirror = useMemo(() => ({ ...tuning, variant: compare, reduced }), [tuning, compare, reduced]);
  const logicalDirection = location.state?.labDirection ?? 1;
  const historyDirection = Number.isInteger(currentIndex) && Number.isInteger(previousIndex.current)
    ? Math.sign(currentIndex - previousIndex.current) : 0;
  const direction = navigationType === "POP" ? historyDirection : logicalDirection;
  useEffect(() => { previousIndex.current = currentIndex; }, [currentIndex]);

  function update(name, value) {
    setDemo(current => ({ ...current, [name]: typeof value === "function" ? value(current[name]) : value }));
  }

  function notify(message) {
    setDemo(current => ({ ...current, toast: { id: window.performance.now(), message } }));
  }

  function go(id, { replace = false, back = false } = {}) {
    const previous = activeRef.current;
    if (!Object.hasOwn(pages, id) || previous === id) return;
    const search = id === "dashboard" ? "" : `?demo=${id}`;
    activeRef.current = id;
    navigate({ pathname: "/motion-lab", search }, {
      replace,
      state: { labDirection: back ? -1 : 1, labFrom: previous, labReplay: replace }
    });
  }

  function back() {
    const parent = pages[active].parent;
    if (!parent) return;
    if (location.state?.labFrom === parent && !location.state.labReplay) navigate(-1);
    else go(parent, { back: true, replace: true });
  }

  function open(type) { update("overlay", { type, open: true }); }
  function close() { update("overlay", value => ({ ...value, open: false })); }
  function react(character) {
    update("reactions", value => ({ ...value, [character]: value[character] + 1 }));
  }
  function complete(index) {
    update("completed", value => value.includes(index) ? value.filter(item => item !== index) : [...value, index]);
  }
  function save() {
    const res = !demo.saved;
    update("saved", res);
    close();
    notify(res ? "Saved to study list" : "Removed from study list");
  }
  async function load(mode) {
    const id = ++noteRequest.current;
    update("loading", "pending");
    if (mode === "preview") return;
    try {
      const module = await import("./labNotes.js");
      if (id !== noteRequest.current) return;
      setDemo(current => ({ ...current, loading: "ready", notes: module.default }));
    } catch {
      if (id === noteRequest.current) update("loading", "error");
    }
  }

  function stop() {
    replayTimers.current.forEach(window.clearTimeout);
    replayTimers.current = [];
    setPlaying(false);
  }

  function replay(rapid) {
    stop();
    noteRequest.current += 1;
    setDemo(initial);
    go("dashboard", { replace: true });
    setPlaying(true);
    const commands = rapid ? [
      [60, "materials"], [160, "subject"], [255, "sheet"],
      [355, "back", "subject"], [470, "sheet"], [570, "back", "subject"], [700, "back", "materials"]
    ] : walkthrough;
    const multiplier = tuning.slow && !rapid ? 1.7 : 1;
    replayTimers.current = commands.map(([at, command, value]) => window.setTimeout(() => {
      switch (command) {
        case "options": if (value) open(value); else close(); break;
        case "tool": update("tool", value); break;
        case "notifications": notify("Enamel review is due"); break;
        case "complete": update("expanded", value); complete(value); break;
        case "react": react(value); break;
        case "back": go(value, { replace: true, back: true }); break;
        default: go(command, { replace: true });
      }
    }, 100 + Number(at) * multiplier));
    replayTimers.current.push(window.setTimeout(stop, 850 + Number(commands.at(-1)[0]) * multiplier));
  }

  function act(action) {
    return (...args) => {
      if (replayTimers.current.length) stop();
      action(...args);
    };
  }

  const actions = {
    go: act(go), back: act(back), open: act(open), close: act(close), save: act(save), load: act(load),
    react: act(react), complete: act(complete), tool: act(id => update("tool", id)),
    segment: act(id => update("segment", id)), expand: act(id => update("expanded", value => value === id ? null : id)),
    remind: act(() => update("reminder", value => !value))
  };
  const compareActive = Boolean(compare && compare !== variant);

  return <main className="motion-lab" dir="ltr" data-reduced={reduced}>
    <div className="ml-shell">
      <header className="ml-heading">
        <button type="button" className="ml-text ml-return" onClick={() => navigate("/settings")}><ArrowLeft size={17} /> Settings</button>
        <div className="ml-hero">
          <div><h1>Motion Lab</h1><p>Try the same study flow with three interaction styles.</p></div>
          <span>Staging · {BUILD_INFO.release.replace("staging-", "").slice(0, 8)}</span>
        </div>
      </header>
      <div className="ml-variants" role="group" aria-label="Motion variant">
        {Object.entries(variants).map(([id, option]) => <button type="button" key={id} aria-pressed={variant === id}
          onClick={() => { if (compare === id) setCompare(variant); setVariant(id); }}>
          <span>{id}</span><strong>{option.title}</strong>
        </button>)}
      </div>
      <p className="ml-variant-description">{variants[variant].description}</p>
      <div className="ml-actions">
        <button type="button" className="ml-button" onClick={() => playing ? stop() : replay(false)}>
          <Play size={16} />{playing ? "Stop replay" : "Replay study flow"}
        </button>
        <button type="button" className="ml-secondary" onClick={() => replay(true)}><Zap size={16} /> Rapid navigation</button>
        <label className="ml-compare"><Columns2 size={17} /><span className="ml-sr">Compare with</span>
          <select value={compare} onChange={event => setCompare(event.target.value)}>
            <option value="">Compare with…</option>
            {Object.entries(variants).filter(([id]) => id !== variant).map(([id, option]) =>
              <option value={id} key={id}>{id} · {option.title}</option>)}
          </select>
        </label>
      </div>
      {reduced && <p className="ml-accessibility" role="status">Reduced motion is active on this device.</p>}
      <div className="ml-previews" data-compare={compareActive}>
        <LabPreview active={active} direction={direction} spec={spec} primary demo={demo} actions={actions} />
        {compareActive && <LabPreview active={active} direction={direction} spec={mirror} primary={false} demo={demo} actions={actions} />}
      </div>
      <details className="ml-controls">
        <summary><SlidersHorizontal size={18} /> Motion settings</summary>
        <div className="ml-controls-body">
          <p>These controls apply to Native Fluid and Expressive Physics. Spring values apply to C.</p>
          <label className="ml-check"><input type="checkbox" checked={tuning.slow} onChange={event => setTuning({ ...tuning, slow: event.target.checked })} /> Slow motion</label>
          <div className="ml-sliders">
            <Range label="Duration" value={tuning.duration} min={180} max={560} step={10} unit=" ms" onChange={duration => setTuning({ ...tuning, duration })} />
            <Range label="Spring stiffness" value={tuning.stiffness} min={180} max={480} step={5} onChange={stiffness => setTuning({ ...tuning, stiffness })} />
            <Range label="Spring damping" value={tuning.damping} min={18} max={45} step={1} onChange={damping => setTuning({ ...tuning, damping })} />
          </div>
          <button type="button" className="ml-secondary" onClick={() => setTuning(defaults)}><RotateCcw size={16} /> Reset recommended settings</button>
        </div>
      </details>
      <Diagnostics {...diag} start={() => diag.start(compareActive ? `${variant} + ${compare}` : variant)} />
    </div>
  </main>;
}
