import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../I18nProvider.jsx";
import { companionCharacters } from "../../workspace/assistance/CompanionCharacter.jsx";
import { createLivingLabMotion, LIVING_STATES, nextLivingState, safeTrack } from "../../lib/starmoLivingLabMotion.js";
import { useLabDiagnostics } from "../motion-lab/useLabDiagnostics.js";
import "./starmo-lab.css";

const labels = {
  idle: ["Stand", "وقوف"], walking: ["Walk", "مشي"], sitting: ["Sit", "جلوس"],
  sleeping: ["Sleep", "نوم"], wake: ["Wake up", "استيقاظ"], looking: ["Look", "نظر"],
  talking: ["Talk", "حديث"], celebrate: ["Celebrate", "احتفال"], climbing: ["Climb", "تسلق"], thinking: ["Think", "تفكير"]
};
const SIZE = 108;

function LabRig({ character, state, speed, fps, reduced, pointRef }) {
  const canvas = useRef(null), player = useRef(null), latest = useRef(state), pauseTimer = useRef(null);
  const [ready, setReady] = useState(false);
  const src = companionCharacters[character].still;
  useEffect(() => {
    latest.current = state;
    window.clearTimeout(pauseTimer.current);
    const p = player.current;
    p?.setState(state);
    p?.setRunning(!document.hidden);
    // Hold the final closed-eye pose rather than render an endless sleep loop.
    if (state === "sleeping" && !document.hidden) {
      pauseTimer.current = window.setTimeout(() => {
        if (latest.current === "sleeping") p?.setRunning(false);
      }, 1000 / speed);
    }
    return () => window.clearTimeout(pauseTimer.current);
  }, [state, speed]);
  useEffect(() => {
    setReady(false);
    if (reduced) return;
    let disposed = false, renderer;
    const img = new window.Image();
    const sync = () => {
      window.clearTimeout(pauseTimer.current);
      renderer?.setRunning(!document.hidden);
      if (!document.hidden && latest.current === "sleeping") pauseTimer.current = window.setTimeout(() => {
        if (latest.current === "sleeping") renderer?.setRunning(false);
      }, 1000 / speed);
    };
    img.onload = async () => {
      try {
        const { createLivingPlayer } = await import("../../lib/livingCompanion.js");
        if (disposed) return;
        renderer = createLivingPlayer(canvas.current, img, character, {
          fps, motion: createLivingLabMotion(character, speed),
          onError: () => { if (!disposed) setReady(false); },
        });
        player.current = renderer;
        renderer.setState(latest.current);
        pointRef.current = renderer.point;
        setReady(true);
        sync();
      } catch { if (!disposed) setReady(false); }
    };
    img.src = src;
    document.addEventListener("visibilitychange", sync);
    return () => {
      disposed = true; img.onload = null; window.clearTimeout(pauseTimer.current);
      document.removeEventListener("visibilitychange", sync);
      renderer?.destroy(); player.current = null; pointRef.current = null;
    };
  }, [character, src, speed, fps, reduced, pointRef]);
  return <span className="sl-rig" aria-hidden="true">
    <img src={src} alt="" hidden={ready && !reduced} draggable={false} />
    <canvas ref={canvas} width={400} height={400} hidden={!ready || reduced} />
  </span>;
}

export default function StarmoLivingLab() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const tr = (en, arabic) => ar ? arabic : en;
  const navigate = useNavigate();
  const [character, setCharacter] = useState("boy");
  const [state, setState] = useState("idle");
  const [speed, setSpeed] = useState(1);
  const [fps, setFps] = useState(navigator.hardwareConcurrency >= 4 && (navigator.deviceMemory ?? 4) >= 4 ? 60 : 30);
  const [reduced, setReduced] = useState(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [automatic, setAutomatic] = useState(false);
  const [position, setPosition] = useState(1);
  const [width, setWidth] = useState(360);
  const [scene, setScene] = useState("dashboard");
  const [suggestion, setSuggestion] = useState(false);
  const [log, setLog] = useState([]);
  const [chat, setChat] = useState(false);
  const pointRef = useRef(null), stageRef = useRef(null), drag = useRef(null), lastInput = useRef(Date.now());
  const diagnostics = useLabDiagnostics();
  const track = safeTrack(width, SIZE);
  const x = track.min + position * (track.max - track.min);
  const name = character === "boy" ? "Starmo" : "Starsea";
  function choose(next) {
    lastInput.current = Date.now();
    setState(next);
    if (next === "walking" || next === "climbing") setPosition(p => p > .5 ? 0 : 1);
    setLog(prev => [next, ...prev].slice(0, 6));
  }
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => setWidth(node.clientWidth);
    measure();
    if (typeof ResizeObserver !== "function") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => { if (media.matches) setReduced(true); };
    media.addEventListener?.("change", sync);
    return () => media.removeEventListener?.("change", sync);
  }, []);
  useEffect(() => {
    if (!automatic) return;
    const timer = window.setInterval(() => {
      if (document.hidden || chat) return;
      const idleSeconds = (Date.now() - lastInput.current) / 1000;
      setState(current => idleSeconds >= 25 ? nextLivingState({ state: current, idleSeconds }) : current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [automatic, chat]);
  useEffect(() => {
    if (!["walking", "wake", "celebrate", "climbing", "looking"].includes(state)) return;
    const duration = state === "walking" || state === "climbing" ? 2200 : 2800;
    const timer = window.setTimeout(() => setState("idle"), reduced ? 100 : duration / speed);
    return () => window.clearTimeout(timer);
  }, [state, speed, reduced]);
  function simulate(event) {
    choose(nextLivingState({ state, event }));
    if (event === "recommendation") setSuggestion(true);
    if (event === "exam") { setSuggestion(false); setChat(false); }
  }
  function handlePoint(event) {
    lastInput.current = Date.now();
    if (event.pointerType === "touch" && event.type === "pointermove" && !drag.current) return;
    const bounds = stageRef.current.getBoundingClientRect();
    pointRef.current?.((event.clientX - bounds.left - x - SIZE / 2) / (width / 2), (event.clientY - bounds.top - bounds.height / 2) / (bounds.height / 2));
  }
  return <main className="sl-lab" dir={ar ? "rtl" : "ltr"} data-reduced={reduced}>
    <header className="sl-header"><button type="button" className="btn btn-soft" onClick={() => navigate("/settings")}>{tr("Back to Settings", "العودة للإعدادات")}</button><span>Staging · Lab</span></header>
    <h1>Starmo Living 3.0</h1><p>{tr("Interactive character and behavior sandbox. All learning events below are simulated.", "مختبر تفاعلي لحركة الشخصية وسلوكها. جميع أحداث الدراسة هنا تجريبية.")}</p>
    <div className="sl-layout">
      <section className="sl-preview">
        <div className="sl-scenes" role="group" aria-label={tr("Scene", "المشهد")}>{["dashboard", "study-plan", "pdf"].map(s => <button key={s} type="button" aria-pressed={scene === s} onClick={() => {setScene(s); if (automatic) simulate("navigation");}}>{s === "dashboard" ? tr("Dashboard", "الرئيسية") : s === "study-plan" ? tr("Study Plan", "الخطة") : "PDF"}</button>)}</div>
        <div ref={stageRef} className="sl-stage" onPointerMove={handlePoint} onPointerDown={handlePoint} onPointerLeave={() => pointRef.current?.(0, 0)}>
          <div className="sl-mock"><h2>{scene === "dashboard" ? tr("Good morning", "صباح الخير") : scene === "study-plan" ? tr("Your study plan", "خطتك الدراسية") : "Oral Histology"}</h2><div className="sl-mock-row"><div/><div/></div><div className="sl-mock-body"><i/><i/><i/></div></div>
          {suggestion && <div className="sl-bubble" role="status"><strong>{name}</strong><p>{tr("Demo: review Oral Histology for 15 minutes.", "مثال: راجع الهستو لمدة 15 دقيقة.")}</p><button type="button" onClick={() => {setChat(true);setSuggestion(false);choose("talking");}}>{tr("Talk", "تحدث")}</button><button type="button" onClick={() => {setSuggestion(false);choose("idle");}}>{tr("Not now", "ليس الآن")}</button></div>}
          <div className="sl-rail" aria-hidden="true"><span>⌂</span><span>▤</span><span>✓</span><span>○</span></div>
          <button type="button" className="sl-pet" data-testid="starmo-lab-character" data-state={state} data-moving={state === "walking" || state === "climbing"}
            style={{left: x, "--sl-travel": reduced ? "0ms" : `${2200 / speed}ms`}}
            aria-label={name + " " + tr("interact", "تفاعل")}
            onPointerDown={event => { const rect = event.currentTarget.getBoundingClientRect(); const stageRect = stageRef.current.getBoundingClientRect(); const actual = Math.max(0, Math.min(1, (rect.left - stageRect.left - track.min) / Math.max(1,track.max-track.min))); event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x:event.clientX, position:actual, moved:false, state }; setPosition(actual); if (state === "walking" || state === "climbing") setState("idle"); }}
            onPointerMove={event => { const d=drag.current; if(!d)return; const delta=event.clientX-d.x; if(Math.abs(delta)>6)d.moved=true; if(d.moved)setPosition(Math.max(0,Math.min(1,d.position+delta/Math.max(1,track.max-track.min)))); }}
            onPointerUp={event => {const d=drag.current;drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);if(d?.moved){choose("idle");return;}choose((d?.state || state)==="sleeping"?"wake":"looking");setChat(true);}}
            onPointerCancel={() => {drag.current=null;}}
            onClick={event => {if(event.detail===0){choose(state==="sleeping"?"wake":"looking");setChat(true);}}}>
            <LabRig character={character} state={state} fps={fps} speed={speed} reduced={reduced} pointRef={pointRef}/>
          </button>
          {chat && <div className="sl-chat"><strong>{name}</strong><p>{tr("This is a local demo of the companion chat. No AI request is sent.", "هذه محادثة تجريبية محلية، لا ترسل طلبًا للذكاء الاصطناعي.")}</p><button type="button" onClick={() => {setChat(false);choose("idle");}}>{tr("Close", "إغلاق")}</button></div>}
        </div>
        <div className="sl-status"><strong>{name} · {labels[state][ar ? 1 : 0]}</strong><span>{reduced ? tr("Reduced motion", "حركة مخففة") : fps + " FPS target"}</span></div>
      </section>
      <section className="sl-controls">
        <h2>{tr("Character", "الشخصية")}</h2><div className="sl-choice">{["boy","girl"].map(c => <button type="button" key={c} aria-pressed={character===c} onClick={() => setCharacter(c)}><img src={companionCharacters[c].still} alt=""/>{c==="boy"?"Starmo":"Starsea"}</button>)}</div>
        <h2>{tr("Motion states", "حالات الحركة")}</h2><div className="sl-state-grid">{LIVING_STATES.map(s => <button key={s} type="button" aria-pressed={state===s} onClick={() => choose(s)}>{labels[s][ar?1:0]}</button>)}</div>
        <label className="sl-range">{tr("Speed", "السرعة")} <output>{speed.toFixed(2)}×</output><input type="range" min=".5" max="1.5" step=".05" value={speed} onChange={e=>setSpeed(Number(e.target.value))}/></label>
        <div className="sl-state-grid">{[30,60].map(n=><button key={n} type="button" aria-pressed={fps===n} onClick={()=>setFps(n)}>{n} FPS</button>)}</div>
        <label><input type="checkbox" checked={reduced} onChange={e=>setReduced(e.target.checked || window.matchMedia("(prefers-reduced-motion: reduce)").matches)}/>{tr("Reduce motion","حركة مخففة")}</label>
        <label><input type="checkbox" checked={automatic} onChange={e=>{lastInput.current=Date.now();setAutomatic(e.target.checked);}}/>{tr("Automatic idle behavior (25s sit, 90s sleep)","سلوك تلقائي (جلوس 25ث، نوم 90ث)")}</label>
        <h2>{tr("Simulate activity","محاكاة النشاط")}</h2><div className="sl-state-grid">{[["navigation","Navigate","تنقل"],["complete","Complete task","إنجاز مهمة"],["recommendation","Suggestion","اقتراح"],["exam","Quiet exam","امتحان هادئ"],["thinking","Thinking","تفكير"]].map(([e,en,arabic])=><button key={e} type="button" onClick={()=>simulate(e)}>{tr(en,arabic)}</button>)}</div>
        <button type="button" className="btn btn-soft" onClick={()=>{setPosition(1);setSuggestion(false);setChat(false);setLog([]);choose("idle");}}>{tr("Reset","إعادة ضبط")}</button>
      </section>
    </div>
    <section className="sl-diagnostics"><h2>{tr("Diagnostics","قياس الأداء")}</h2><button type="button" className="btn btn-soft" onClick={()=>diagnostics.recording?diagnostics.finish():diagnostics.start(name+" "+state)}>{diagnostics.recording?tr("Stop","إيقاف"):tr("Measure 12 seconds","قياس 12 ثانية")}</button>{diagnostics.report&&<p>p95: {diagnostics.report.p95} ms · Frames: {diagnostics.report.frames} · Missed: {diagnostics.report.missed}</p>}<p>{tr("Recent states","آخر الحالات")}: {log.map(s=>labels[s][ar?1:0]).join(" · ")}</p></section>
    <p className="sl-note">{tr("Prototype: the original artwork has no separate leg joints. Walking, sitting and climbing are pose previews, not finished foot-contact animations.","نموذج أولي: الرسم الأصلي لا يحتوي على مفاصل مستقلة للقدمين. المشي والجلوس والتسلق تجارب وضعيات وليست حركات نهائية للقدمين.")}</p>
  </main>;
}
