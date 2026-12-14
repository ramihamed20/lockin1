import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useI18n } from "../I18nProvider.jsx";
import { companionCharacters } from "../../workspace/assistance/CompanionCharacter.jsx";
import { createLivingLabMotion, LIVING_STATES, nextLivingState, labAnchor, labTravelDuration, labPositionForX, nearestLabRail } from "../../lib/starmoLivingLabMotion.js";
import { useLabDiagnostics } from "../motion-lab/useLabDiagnostics.js";
import "./starmo-lab.css";

const labels = {
  idle: ["Stand", "وقوف"], walking: ["Walk", "مشي"], sitting: ["Sit", "جلوس"],
  sleeping: ["Sleep", "نوم"], wake: ["Wake up", "استيقاظ"], looking: ["Look", "نظر"],
  talking: ["Talk", "حديث"], celebrate: ["Celebrate", "احتفال"], climbing: ["Climb", "تسلق"], thinking: ["Think", "تفكير"]
};
const SIZE = 108;

function LabRig({ character, state, speed, fps, reduced, pointRef }) {
  const canvas = useRef(null), player = useRef(null), latest = useRef(state), pauseTimer = useRef(null), motionRef = useRef(null), tuning = useRef({ speed, fps });
  const [ready, setReady] = useState(false);
  const src = companionCharacters[character].still;
  useEffect(() => {
    latest.current = state;
    window.clearTimeout(pauseTimer.current);
    tuning.current = { speed, fps };
    const p = player.current;
    motionRef.current?.setSpeed(speed);
    p?.setFps(fps);
    p?.setState(state);
    p?.setRunning(!document.hidden);
    // Hold the final closed-eye pose rather than render an endless sleep loop.
    if (state === "sleeping" && !document.hidden) {
      pauseTimer.current = window.setTimeout(() => {
        if (latest.current === "sleeping") p?.setRunning(false);
      }, 1000 / speed);
    }
    return () => window.clearTimeout(pauseTimer.current);
  }, [state, speed, fps]);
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
      }, 1000 / tuning.current.speed);
    };
    img.onload = async () => {
      try {
        const { createLivingPlayer } = await import("../../lib/livingCompanion.js");
        if (disposed) return;
        renderer = createLivingPlayer(canvas.current, img, character, {
          fps: tuning.current.fps, motion: (motionRef.current = createLivingLabMotion(character, tuning.current.speed)),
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
      renderer?.destroy(); player.current = null; pointRef.current = null; motionRef.current = null;
    };
  }, [character, src, reduced, pointRef]);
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
  const [bounds, setBounds] = useState({ width: 360, height: 460 });
  const [rail, setRail] = useState("bottom");
  const [quiet, setQuiet] = useState(false);
  const [facing, setFacing] = useState(1);
  const [travel, setTravel] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dragY, setDragY] = useState(null);
  const [reply, setReply] = useState("");
  const [scene, setScene] = useState("dashboard");
  const [suggestion, setSuggestion] = useState(false);
  const [log, setLog] = useState([]);
  const [chat, setChat] = useState(false);
  const pointRef = useRef(null), stageRef = useRef(null), drag = useRef(null), lastInput = useRef(Date.now());
  const diagnostics = useLabDiagnostics();
  const petRef = useRef(null), flight = useRef(null), target = useRef(null);
  const baseAnchor = labAnchor({ ...bounds, size: SIZE, position, rail });
  const anchor = dragging && dragY !== null ? { ...baseAnchor, y: Math.max(0, Math.min(bounds.height - baseAnchor.size, dragY)) } : baseAnchor;
  const name = character === "boy" ? "Starmo" : "Starsea";
  function visualPosition() {
    const pet = petRef.current, stage = stageRef.current;
    if (!pet || !stage) return target.current || anchor;
    const p = pet.getBoundingClientRect(), s = stage.getBoundingClientRect();
    return { x: p.left - s.left - stage.clientLeft, y: p.top - s.top - stage.clientTop };
  }
  function stopTravel() {
    const current = visualPosition();
    flight.current?.cancel(); flight.current = null;
    if (petRef.current) petRef.current.style.transform = `translate3d(${current.x}px,${current.y}px,0)`;
    target.current = current;
    setPosition(labPositionForX(current.x, anchor));
    setTravel(0);
    return current;
  }
  function choose(next, { destination = null } = {}) {
    lastInput.current = Date.now();
    const current = stopTravel();
    const currentRail = nearestLabRail(current.y, { ...bounds, size: SIZE });
    const currentPosition = labPositionForX(current.x, anchor);
    if (next === "walking" || next === "climbing") {
      const nextRail = next === "climbing" ? (currentRail === "bottom" ? "upper" : "bottom") : currentRail;
      const nextPosition = destination ?? (next === "climbing" ? (currentPosition >= .5 ? 1 : 0) : (currentPosition > .5 ? 0 : 1));
      const dest = labAnchor({ ...bounds, size: SIZE, position: nextPosition, rail: nextRail });
      setFacing(dest.x < current.x ? -1 : 1);
      setTravel(labTravelDuration(current, dest, speed, reduced));
      setPosition(nextPosition); setRail(nextRail);
    } else {
      const dest = labAnchor({ ...bounds, size: SIZE, position: currentPosition, rail: currentRail });
      setRail(currentRail);
      setTravel(reduced ? 0 : Math.min(390, labTravelDuration(current, dest, speed)));
    }
    setState(next);
    setLog(prev => [next, ...prev].slice(0, 6));
  }
  // Retarget from the actual painted transform, not the old destination.
  useLayoutEffect(() => {
    const node = petRef.current;
    if (!node) return;
    const old = target.current ? window.getComputedStyle(node).transform : "none";
    flight.current?.cancel(); flight.current = null;
    const dest = `translate3d(${anchor.x}px,${anchor.y}px,0)`;
    node.style.transform = dest;
    target.current = { x: anchor.x, y: anchor.y };
    if (!reduced && !dragging && travel > 0 && old !== "none" && typeof node.animate === "function") {
      const animation = node.animate([{ transform: old }, { transform: dest }], { duration: travel, easing: "linear" });
      flight.current = animation;
      animation.onfinish = () => {
        if (flight.current !== animation) return;
        flight.current = null; setTravel(0);
        setState(current => current === "walking" || current === "climbing" ? "idle" : current);
      };
    } else if (travel > 0 && !dragging) {
      setTravel(0);
      setState(current => current === "walking" || current === "climbing" ? "idle" : current);
    }
    return () => { if (flight.current) {
      const painted = window.getComputedStyle(node).transform;
      flight.current.cancel(); flight.current = null; node.style.transform = painted;
    }};
  }, [anchor.x, anchor.y, travel, reduced, dragging]);
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const measure = () => setBounds({ width: node.clientWidth, height: node.clientHeight });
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
    if (!automatic || quiet) return;
    const timer = window.setInterval(() => {
      if (document.hidden || chat || suggestion || drag.current || flight.current) return;
      const idleSeconds = (Date.now() - lastInput.current) / 1000;
      setState(current => idleSeconds >= 25 ? nextLivingState({ state: current, event: null, idleSeconds }) : current);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [automatic, chat, quiet, suggestion]);
  useEffect(() => {
    if (state === "walking" || state === "climbing") {
      if (travel > 0) return;
    } else if (!["wake", "celebrate", "looking"].includes(state)) return;
    const timer = window.setTimeout(() => setState("idle"), reduced ? 100 : 2800 / speed);
    return () => window.clearTimeout(timer);
  }, [state, speed, reduced, travel]);
  function simulate(event) {
    if (event === "exam") {
      setQuiet(true); setSuggestion(false); setChat(false); choose("idle"); return;
    }
    if (quiet) return;
    choose(nextLivingState({ state, event }));
    if (event === "recommendation") { setSuggestion(true); setChat(false); setReply(""); }
  }
  function handlePoint(event) {
    if (event.pointerType === "touch" && event.type === "pointermove" && !drag.current) return;
    lastInput.current = Date.now();
    if (quiet || dragging || drag.current) return;
    if (automatic && state === "sleeping") choose("wake");
    else if (automatic && state === "sitting") choose("idle");
    const rect = petRef.current?.getBoundingClientRect();
    if (rect) pointRef.current?.((event.clientX - rect.left - rect.width / 2) / Math.max(1,bounds.width / 2), (event.clientY - rect.top - rect.height / 2) / Math.max(1,bounds.height / 2));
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
          <div className="sl-upper-rail" aria-hidden="true"/>
          <div className="sl-rail" aria-hidden="true"><span>⌂</span><span>▤</span><span>✓</span><span>○</span></div>
          <button ref={petRef} type="button" className="sl-pet" data-testid="starmo-lab-character" data-state={state} data-moving={travel > 0} data-rail={rail}
            style={/** @type {any} */ ({width:anchor.size,height:anchor.size,"--sl-facing":facing})}
            aria-label={name + " " + tr("interact", "تفاعل")}
            onPointerDown={event => {
              if (event.button !== 0) return;
              const current = stopTravel();
              drag.current = { id:event.pointerId, x:event.clientX, position:labPositionForX(current.x, anchor), moved:false, state };
              event.currentTarget.setPointerCapture(event.pointerId);
              setDragY(current.y); setDragging(true);
            }}
            onPointerMove={event => {
              const d=drag.current; if(!d || d.id !== event.pointerId)return;
              const delta=event.clientX-d.x; if(Math.abs(delta)>6)d.moved=true;
              if(d.moved){ setPosition(Math.max(0,Math.min(1,d.position+delta/Math.max(1,anchor.max-anchor.min))));setState("idle");}
            }}
            onPointerUp={event => {
              const d=drag.current;if(!d || d.id !== event.pointerId)return;
              drag.current=null;setDragging(false);setDragY(null);
              if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
              if(d.moved){choose("idle");return;}
              choose(d.state==="sleeping"?"wake":"looking");setSuggestion(false);setReply("");setChat(true);
            }}
            onPointerCancel={() => {drag.current=null;setDragging(false);setDragY(null);choose("idle");}}
            onLostPointerCapture={() => {if(drag.current){drag.current=null;setDragging(false);setDragY(null);choose("idle");}}}
            onKeyDown={event => {
              if(event.key==="ArrowLeft"||event.key==="ArrowRight"){event.preventDefault();choose("walking",{destination:event.key==="ArrowLeft"?0:1});}
              if(event.key==="Escape"){setChat(false);setSuggestion(false);choose("idle");}
            }}
            onClick={event => {if(event.detail===0){choose(state==="sleeping"?"wake":"looking");setSuggestion(false);setReply("");setChat(true);}}}>
            <LabRig character={character} state={state} fps={fps} speed={speed} reduced={reduced} pointRef={pointRef}/>
          </button>
          {chat && <div className="sl-chat"><strong>{name} · {tr("Demo", "تجريبي")}</strong><p>{reply || tr("What would you like to study? I can suggest a short review.", "ماذا تود أن تدرس؟ أستطيع اقتراح مراجعة قصيرة.")}</p><button type="button" onClick={() => {setReply(tr("Try a 15-minute Histology review. This is a simulated suggestion.", "جرّب مراجعة الهستو 15 دقيقة. هذا اقتراح تجريبي."));choose("talking");}}>{tr("Suggest a task", "اقترح مهمة")}</button><button type="button" onClick={() => {setChat(false);choose("idle");}}>{tr("Close", "إغلاق")}</button></div>}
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
        <label><input type="checkbox" checked={quiet} onChange={e=>{setQuiet(e.target.checked);setSuggestion(false);setChat(false);choose("idle");}}/>{tr("Quiet / exam mode","الوضع الهادئ / الامتحان")}</label>
        <h2>{tr("Simulate activity","محاكاة النشاط")}</h2><div className="sl-state-grid">{[["navigation","Navigate","تنقل"],["complete","Complete task","إنجاز مهمة"],["recommendation","Suggestion","اقتراح"],["exam","Quiet exam","امتحان هادئ"],["thinking","Thinking","تفكير"]].map(([e,en,arabic])=><button key={e} type="button" disabled={quiet && e!=="exam"} onClick={()=>simulate(e)}>{tr(en,arabic)}</button>)}</div>
        <button type="button" className="btn btn-soft" onClick={()=>{stopTravel();setState("idle");setPosition(1);setRail("bottom");setFacing(1);setQuiet(false);setSuggestion(false);setChat(false);setLog([]);lastInput.current=Date.now();}}>{tr("Reset","إعادة ضبط")}</button>
      </section>
    </div>
    <section className="sl-diagnostics"><h2>{tr("Diagnostics","قياس الأداء")}</h2><button type="button" className="btn btn-soft" onClick={()=>diagnostics.recording?diagnostics.finish():diagnostics.start(name+" "+state)}>{diagnostics.recording?tr("Stop","إيقاف"):tr("Measure 12 seconds","قياس 12 ثانية")}</button>{diagnostics.report&&<p>p95: {diagnostics.report.p95} ms · Frames: {diagnostics.report.frames} · Missed: {diagnostics.report.missed}</p>}<p>{tr("Recent states","آخر الحالات")}: {log.map(s=>labels[s][ar?1:0]).join(" · ")}</p></section>
    <p className="sl-note">{tr("Prototype: the original artwork has no separate leg joints. Walking, sitting and climbing are pose previews, not finished foot-contact animations.","نموذج أولي: الرسم الأصلي لا يحتوي على مفاصل مستقلة للقدمين. المشي والجلوس والتسلق تجارب وضعيات وليست حركات نهائية للقدمين.")}</p>
  </main>;
}
