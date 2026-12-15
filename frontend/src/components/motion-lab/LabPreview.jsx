import { useLayoutEffect, useRef } from "react";
import {
  ArrowLeft, ArrowRight, Bell, BookOpen, Bookmark, CalendarDays, Check, ChevronDown, ChevronRight,
  GraduationCap, Highlighter, House, Layers3, Menu, MoreHorizontal, Pencil, Sparkles, StickyNote, Zap
} from "lucide-react";
import { motionTokens } from "../../lib/motionPolicy.js";
import { pages, lessons, tasks, variants } from "./labData.js";
import { createTrack, rest } from "./labMotion.js";
import { useLabNavigation } from "./useLabNavigation.js";
import LabCharacter from "./LabCharacter.jsx";
import LabOverlay from "./LabOverlay.jsx";

/** @type {Array<[string, string, any]>} */
const nav = [
  ["dashboard", "Today", House], ["materials", "Materials", BookOpen],
  ["plan", "Plan", CalendarDays], ["companions", "Companions", Sparkles]
];
/** @type {Array<[string, string, any]>} */
const tools = [["pen", "Pen", Pencil], ["highlighter", "Highlight", Highlighter], ["note", "Note", StickyNote]];

function movingIndicator(container, indicator, attribute, selected, spec) {
  const parent = container.current;
  const element = indicator.current;
  const item = [...parent.children].find(child => child.dataset[attribute] === selected);
  if (!item) return undefined;
  const position = { ...rest, x: item.offsetLeft, sx: item.offsetWidth };
  // The indicator is a stable, 1px-wide element. Its transform changes while
  // the buttons and route chrome keep their identity and hit targets.
  const tracker = createTrack(element, position);
  const observer = typeof window.ResizeObserver === "function" ? new window.ResizeObserver(() => {
    tracker.jump({ ...rest, x: item.offsetLeft, sx: item.offsetWidth });
  }) : null;
  observer?.observe(parent);
  element.dataset.variant = spec.variant;
  return { tracker, observer };
}

function useIndicator(selected, spec, attribute) {
  const container = useRef(null);
  const indicator = useRef(null);
  const control = useRef(null);
  useLayoutEffect(() => {
    const initial = indicator.current;
    return () => {
      control.current?.tracker.destroy();
      control.current?.observer?.disconnect();
      initial.style.transform = "";
      control.current = null;
    };
  }, []);
  useLayoutEffect(() => {
    if (!control.current) {
      control.current = movingIndicator(container, indicator, attribute, selected, spec);
      return;
    }
    const parent = container.current;
    const item = [...parent.children].find(child => child.dataset[attribute] === selected);
    if (!item) return;
    const tracker = control.current.tracker;
    const destination = { ...rest, x: item.offsetLeft, sx: item.offsetWidth };
    tracker.move(destination, spec, { duration: spec.variant === "A" ? motionTokens.tab : spec.duration * 0.78 });
    control.current.observer?.disconnect();
    // Only the container can resize. Bind the observer to the latest target.
    if (typeof window.ResizeObserver === "function") {
      const width = parent.clientWidth;
      control.current.observer = new window.ResizeObserver(() => {
        if (parent.clientWidth !== width) tracker.jump({ ...rest, x: item.offsetLeft, sx: item.offsetWidth });
      });
      control.current.observer.observe(parent);
    }
  }, [selected, spec, attribute]);
  return { container, indicator };
}

function Cover({ size, children = null }) {
  return <div className={`ml-cover ml-cover--${size}`} data-lab-cover>
    <Layers3 size={32} strokeWidth={1.6} aria-hidden="true" />{children}
  </div>;
}

function LearnNotes({ notes, loading, actions }) {
  return <section className="ml-notes" aria-busy={loading === "pending"}>
    <div className="ml-row-title"><h3>Study notes</h3>
      <button type="button" className="ml-text" onClick={() => actions.load(loading === "pending" ? "resolve" : "preview")}>
        {loading === "pending" ? "Show loaded notes" : "Preview loading"}
      </button>
    </div>
    <div className="ml-note-area">
      {loading === "pending" ? <div className="ml-skeleton" role="status" aria-label="Loading study notes">
        {Array.from({ length: 3 }, (_, index) => <div key={index}><i /><i /></div>)}
      </div> : loading === "error" ? <p role="status">Couldn’t load notes. <button className="ml-text" type="button" onClick={() => actions.load("resolve")}>Retry</button></p>
        : <div className="ml-note-content" data-loading-reveal={notes ? "" : undefined}>
        {(notes || [
          ["Overview", "Review how ameloblasts make enamel and how the matrix matures."],
          ["Learning objective", "Describe the secretory and maturation stages."],
          ["Quick check", "What changes as enamel becomes more mineralized?"]
        ]).map(([title, body]) => <article key={title}><strong>{title}</strong><p>{body}</p></article>)}
      </div>}
    </div>
  </section>;
}

export default function LabPreview({ active, direction, spec, primary, demo, actions }) {
  const stage = useRef(null);
  const { frame, cover } = useLabNavigation(active, direction, spec);
  const { title, parent, tab } = pages[active];
  const bottom = useIndicator(tab, spec, "nav");
  const segment = useIndicator(demo.segment, spec, "segment");
  const layer = (id, children) => <section className="ml-page" data-lab-page={id} aria-label={pages[id].title}
    aria-hidden={active !== id || undefined} inert={active === id ? undefined : ""}>{children}</section>;

  return <section className="ml-preview" data-variant={spec.variant} aria-label={variants[spec.variant].title}>
    <div className="ml-preview-label"><strong>{spec.variant} · {variants[spec.variant].title}</strong>
      {primary ? <span>Interactive</span> : <span>Mirrored preview</span>}</div>
    <div className="ml-device" inert={primary ? undefined : ""}>
      <div className="ml-stage" ref={stage} inert={demo.overlay.open ? "" : undefined}>
        <header className="ml-app-header">
          <button type="button" className="ml-icon" aria-label="Open sidebar" onClick={() => actions.open("sidebar")}><Menu size={21} /></button>
          <button type="button" className="ml-icon ml-back" aria-label="Back" disabled={!parent} onClick={actions.back}><ArrowLeft size={20} /></button>
          <strong>{title}</strong>
          <button type="button" className="ml-icon" aria-label="Notifications" onClick={() => actions.open("notifications")}><Bell size={20} /><i aria-hidden="true" /></button>
        </header>
        <div className="ml-stage-frame" ref={frame}>
          {layer("dashboard", <>
            <div className="ml-intro" data-lab-stagger><p className="ml-kicker">DENTISTRY · YEAR 2</p><h2>Study dashboard</h2><p>Pick up your Oral Histology review.</p></div>
            <div className="ml-feature" data-lab-stagger>
              <div className="ml-feature-copy"><BookOpen size={19} /><h3>Enamel formation</h3><p>Oral Histology · Page 4 of 8</p>
                <button type="button" className="ml-button" onClick={() => actions.go("sheet")}>Continue reading <ArrowRight size={15} /></button>
              </div>
              <div className="ml-feature-art"><Layers3 size={86} strokeWidth={0.85} /></div>
            </div>
            <div className="ml-stats" data-lab-stagger>
              <article><Zap size={16} /><strong>5 days</strong><span>Study streak</span></article>
              <article><GraduationCap size={17} /><strong>2 of 3</strong><span>Topics reviewed</span></article>
            </div>
            <button type="button" className="ml-row" onClick={() => actions.go("plan")}><CalendarDays size={21} /><span><strong>Today’s Study Plan</strong><small>3 activities</small></span><ChevronRight size={17} /></button>
          </>)}
          {layer("materials", <>
            <div className="ml-intro" data-lab-stagger><p className="ml-kicker">TRIPOLI · DENTISTRY</p><h2>Materials</h2><p>Browse your subjects and sheets.</p></div>
            <button type="button" className="ml-material" data-lab-stagger onClick={() => actions.go("subject")}>
              <Cover size="small" />
              <span><strong>Oral Histology</strong><small>6 sheets · Year 2</small></span><ChevronRight size={19} />
            </button>
            <button type="button" className="ml-row" onClick={() => actions.go("sheet")}><BookOpen size={21} /><span><strong>Recently opened</strong><small>Enamel formation</small></span><ChevronRight size={17} /></button>
          </>)}
          {layer("subject", <>
            <Cover size="subject" />
            <div className="ml-intro" data-lab-stagger><h2>Oral Histology</h2><p>University edition · 6 sheets</p></div>
            <div className="ml-segment" ref={segment.container} aria-label="Subject view">
              <span ref={segment.indicator} className="ml-segment-indicator" aria-hidden="true" />
              {["Sheets", "Review"].map(item => <button type="button" key={item} data-segment={item}
                aria-pressed={demo.segment === item} onClick={() => actions.segment(item)}>{item}</button>)}
            </div>
            {demo.segment === "Sheets" ? <div className="ml-list">
              {lessons.map(([name, meta], index) => index === 0
                ? <button key={name} type="button" className="ml-row" data-lab-stagger onClick={() => actions.go("sheet")}>
                  <BookOpen size={19} /><span><strong>{name}</strong><small>{meta}</small></span><ChevronRight size={16} />
                </button>
                : <article key={name} className="ml-row" data-lab-stagger><BookOpen size={19} /><span><strong>{name}</strong><small>{meta}</small></span></article>)}
            </div> : <article className="ml-card"><h3>Review enamel formation</h3><p>12 questions · Self-paced</p>
              <button type="button" className="ml-button" onClick={() => actions.open("dialog")}>Start practice</button></article>}
          </>)}
          {layer("sheet", <>
            <Cover size="sheet" />
            <div className="ml-intro ml-sheet-title" data-lab-stagger><div><p className="ml-kicker">ORAL HISTOLOGY</p><h2>Enamel formation</h2><p>8 pages · 12 practice questions</p></div>
              <button type="button" className="ml-icon" aria-label="Sheet options" onClick={() => actions.open("sheet")}><MoreHorizontal size={23} /></button>
            </div>
            <div className="ml-sheet-actions" data-lab-stagger>
              <button type="button" className="ml-button" onClick={() => actions.go("focus")}>Open in Focus <ArrowRight size={15} /></button>
              <button type="button" className="ml-secondary" aria-pressed={demo.saved} onClick={actions.save}>
                <Bookmark size={16} className="ml-save-icon" fill={demo.saved ? "currentColor" : "none"} />{demo.saved ? "Saved" : "Save"}
              </button>
            </div>
            <LearnNotes notes={demo.notes} loading={demo.loading} actions={actions} />
          </>)}
          {layer("plan", <>
            <div className="ml-intro" data-lab-stagger><p className="ml-kicker">TODAY’S PLAN</p><h2>Make it stick</h2><p>{demo.completed.length} of 3 activities complete</p></div>
            <div className="ml-progress" role="progressbar" aria-label="Activities complete" aria-valuemin={0} aria-valuemax={3} aria-valuenow={demo.completed.length}>
              <span style={{ transform: `scaleX(${demo.completed.length / 3})` }} />
            </div>
            <div className="ml-list">{tasks.map(([name, detail], index) => <article key={name} className="ml-task" data-lab-stagger>
              <button type="button" className="ml-row" aria-expanded={demo.expanded === index} onClick={() => actions.expand(index)}>
                <CalendarDays size={19} /><span><strong>{name}</strong><small>{detail}</small></span><ChevronDown size={17} />
              </button>
              <div className="ml-disclosure" data-expanded={demo.expanded === index} inert={demo.expanded === index ? undefined : ""}>
                <div><p>Oral Histology · {detail}</p><button className="ml-secondary" type="button" aria-pressed={demo.completed.includes(index)}
                  onClick={() => actions.complete(index)}><Check size={16} />{demo.completed.includes(index) ? "Completed" : "Mark complete"}</button></div>
              </div>
            </article>)}</div>
            <button type="button" role="switch" aria-checked={demo.reminder} className="ml-row ml-reminder" onClick={actions.remind}>
              <Bell size={19} /><span><strong>Study reminder</strong><small>Today at 6:00 PM</small></span><i className="ml-switch" aria-hidden="true" />
            </button>
          </>)}
          {layer("focus", <>
            <div className="ml-intro" data-lab-stagger><p className="ml-kicker">ENAMEL FORMATION · PAGE 4 / 8</p><h2>Focus Workspace</h2></div>
            <div className="ml-focus-toolbar" aria-label="Preview tools">
              {tools.map(([id, label, Tool]) => <button type="button" className="ml-icon" key={id} aria-label={label}
                aria-pressed={demo.tool === id} onClick={() => actions.tool(id)}><Tool size={19} /></button>)}
              <span aria-live="polite">{tools.find(([id]) => id === demo.tool)?.[1]} selected</span>
            </div>
            <article className="ml-paper">
              <small>ORAL HISTOLOGY · 04</small>
              <h3>Enamel and ameloblasts</h3>
              <p>Ameloblasts guide the formation and maturation of enamel. The developing matrix changes as mineral content rises.</p>
              <hr /><h4>Revisit</h4><p>Compare the roles of ameloblasts during secretion and maturation.</p>
            </article>
          </>)}
          {layer("companions", <>
            <div className="ml-intro" data-lab-stagger><p className="ml-kicker">STUDY COMPANIONS</p><h2>Starmo & Starsea</h2><p>Tap to invite a reaction. Move your pointer to try gaze tracking.</p></div>
            <div className="ml-characters">
              {[["boy", "Starmo"], ["girl", "Starsea"]].map(([character, name]) => <button type="button" key={character} className="ml-character"
                aria-label={`Tap ${name}`} onClick={() => actions.react(character)}>
                <LabCharacter character={character} reaction={demo.reactions[character]} spec={spec}
                  running={active === "companions" && !spec.reduced} /><strong>{name}</strong>
              </button>)}
            </div>
          </>)}
          <div className="ml-cover ml-cover-flight" ref={cover} aria-hidden="true"><Layers3 size={32} strokeWidth={1.6} /></div>
        </div>
        <nav className="ml-bottom" ref={bottom.container} aria-label="Bottom navigation">
          <span className="ml-bottom-indicator" ref={bottom.indicator} aria-hidden="true" />
          {nav.map(([id, label, Symbol]) => <button type="button" key={id} data-nav={id}
            aria-current={tab === id ? "page" : undefined} onClick={() => actions.go(id)}>
            <Symbol size={19} /><span>{label}</span>
          </button>)}
        </nav>
      </div>
      <LabOverlay overlay={demo.overlay} spec={spec} actions={actions} primary={primary} stage={stage} />
      {demo.toast && <div key={demo.toast.id} role="status" className="ml-toast"><Check size={16} />{demo.toast.message}</div>}
    </div>
  </section>;
}
