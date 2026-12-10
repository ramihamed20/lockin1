import "../styles/route-workspace.css";
import "../styles/route-questions.css";
import "../styles/study-flow.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { focusApi } from "../api/focus.js";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ActiveStudyCustomization, validStudyCustomization, changesSavedCustomization } from "../components/shared/ActiveStudyCustomization.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { CheckpointExitDialog, CheckpointRestartDialog } from "../components/shared/CheckpointExitDialog.jsx";
import { QuestionPlayerCard } from "../components/shared/QuestionPlayerCard.jsx";
import { prefersReducedMotion } from "../lib/motion.js";
import { QuestionExplanation } from "../components/shared/QuestionExplanation.jsx";
import { useExitGuard } from "../hooks/useExitGuard.js";
import { Icon } from "../lib/icons.jsx";
import { acquireBodyScrollLock } from "../lib/bodyScrollLock.js";
import { cssVars } from "../lib/utils.js";
import { parseYouTubeVideoId, youTubeEmbedUrl } from "../lib/youtube.js";
import { LofiScene } from "../workspace/paper/LofiScene.jsx";
import { WorkspaceMedia } from "../workspace/paper/WorkspaceMedia.jsx";
import { buildPaperGroups } from "../workspace/paper/sheetGroups.js";
import { MediaControlBar, useIdleControls, useLofiMedia, useVideoMedia, useYouTubeMedia } from "../workspace/paper/MediaControls.jsx";
import "./paper-workspace.css";

/**
 * Paper Workspace: the screen a student keeps open while studying from a
 * printed sheet. Setup picks the sheet and the Active Study difficulty; the
 * session shows a focus timer, a quiet video area and the run's progress.
 *
 * Active Study progress is owned by the server (the managed run). This page
 * only keeps per-device conveniences locally: the last setup choice and notes.
 */

const DIFFICULTIES = ["easy", "medium", "hard"];
// Study session lengths. The Lo-Fi loop never decides how long a session is:
// it repeats until the timer ends, whatever the clip's own length.
const SESSION_MINUTES = [25, 50, 60];
const DEFAULT_MINUTES = 50;
const SETUP_KEY = "lock-in.paper-workspace.setup";
const SCENE_KEY = "lock-in.paper-workspace.scene";
const BUILT_IN_SCENE = "built-in";
const DEFAULT_LOFI_VIDEO_ID = "FxAgAyZYXJ8";
const NOTES_KEY_PREFIX = "lock-in.paper-workspace.notes.";

function readStorage(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function writeStorage(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
function readSetup() {
  try { return JSON.parse(readStorage(SETUP_KEY) || "null") || {}; } catch { return {}; }
}

/** The edition the sheet's Active Study plan belongs to ("" = University). */
function editionFor(sheet) {
  const primary = sheet?.editions?.[0]?.edition;
  return primary && primary !== "university" ? primary : "";
}

export default function PaperWorkspace({ user }) {
  const { t } = useI18n();
  const { materials, loading, error, reload } = useCatalogMaterials(user);
  const [session, setSession] = useState(null);

  const groups = useMemo(() => buildPaperGroups(materials), [materials]);

  // Keep one page identity and one loading surface across the code/data
  // handoff. A resolved catalogue never goes back to a full-page skeleton.
  return (
    <Page title={t("route.paperWorkspace")} motionStage={loading ? "pending" : "ready"}>
      {loading ? <LoadingPanel routePending /> : error ? <ErrorPanel message={error} onRetry={reload} /> : session
        ? <PaperSession session={session} onSessionChange={setSession} onEnd={() => setSession(null)} />
        : <PaperSetup groups={groups} onStart={setSession} />}
    </Page>
  );
}

/* ------------------------------------------------------------------ Setup */

function PaperSetup({ groups, onStart }) {
  const { t } = useI18n();
  const saved = useMemo(readSetup, []);
  // Subject -> Sheet -> Difficulty. A single subject (or a single sheet in the
  // chosen subject) is picked automatically, so a student is never asked a
  // question with only one answer.
  const [subjectSlug, setSubjectSlug] = useState(() => (
    groups.some((group) => group.slug === saved.subjectSlug) ? saved.subjectSlug : groups.length === 1 ? groups[0].slug : ""
  ));
  const subject = groups.find((group) => group.slug === subjectSlug) || null;
  // Only a sheet that can be started is ever picked for the student.
  const [sheetId, setSheetId] = useState(() => {
    const sheets = (groups.find((group) => group.slug === subjectSlug)?.sheets || []).filter((item) => item.ready);
    if (sheets.some((item) => item.learningObjectId === saved.sheetId)) return saved.sheetId;
    return sheets.length === 1 ? sheets[0].learningObjectId : "";
  });
  const [difficulty, setDifficulty] = useState(DIFFICULTIES.includes(saved.difficulty) ? saved.difficulty : "medium");
  const [minutes, setMinutes] = useState(SESSION_MINUTES.includes(saved.minutes) ? saved.minutes : DEFAULT_MINUTES);
  // "loading" | "failed" | the server's availability payload. Start waits for
  // the server to confirm the chosen difficulty: a sheet the catalog lists can
  // still be unknown to Active Study (a stale or fixture entry).
  const [availability, setAvailability] = useState(/** @type {any} */ ("loading"));
  const [busy, setBusy] = useState(false);
  const [startError, setStartError] = useState("");
  const [customization, setCustomization] = useState({ studyMode: "standard", pagesPerCheckpoint: 3, questionsPerCheckpoint: 5 });
  const [confirmCustom, setConfirmCustom] = useState(false);
  const sheet = subject?.sheets.find((item) => item.learningObjectId === sheetId) || null;

  function chooseSubject(slug) {
    const sheets = (groups.find((group) => group.slug === slug)?.sheets || []).filter((item) => item.ready);
    setSubjectSlug(slug);
    setSheetId(sheets.length === 1 ? sheets[0].learningObjectId : "");
  }

  useEffect(() => {
    if (!sheet) return undefined;
    let cancelled = false;
    setAvailability("loading");
    setStartError("");
    focusApi.getManagedActiveStudyAvailability(sheet.learningObjectId, editionFor(sheet))
      .then((/** @type {any} */ payload) => {
        if (cancelled) return;
        setAvailability(payload);
        const ready = DIFFICULTIES.filter((key) => payload?.difficulties?.some((row) => row.difficulty === key && row.status === "ready"));
        setDifficulty((current) => (ready.includes(current) || !ready.length ? current : ready[0]));
      })
      .catch(() => { if (!cancelled) setAvailability("failed"); });
    return () => { cancelled = true; };
  }, [sheet]);

  const checked = typeof availability === "object" && availability !== null;
  const isReady = (key) => checked && availability.difficulties?.some((row) => row.difficulty === key && row.status === "ready");
  // While loading, difficulties stay selectable; only Start waits.
  const isSelectable = (key) => !checked || isReady(key);
  const unavailable = Boolean(sheet) && (availability === "failed" || (checked && !DIFFICULTIES.some(isReady)));
  const difficultyIndex = DIFFICULTIES.indexOf(difficulty);

  const selectedAvailability = checked ? availability.difficulties?.find((row) => row.difficulty === difficulty) : null;
  async function start(replaceExisting = false) {
    if (!validStudyCustomization(customization, selectedAvailability)) return;
    if (changesSavedCustomization(customization, selectedAvailability) && !replaceExisting) { setConfirmCustom(true); return; }
    if (!sheet || !subject || busy) return;
    setBusy(true);
    setStartError("");
    try {
      const edition = editionFor(sheet);
      const payload = await focusApi.startManagedActiveStudy({ sheetId: sheet.learningObjectId, difficulty, edition, ...customization, replaceExisting });
      writeStorage(SETUP_KEY, JSON.stringify({ subjectSlug: subject.slug, sheetId: sheet.learningObjectId, difficulty, minutes }));
      onStart({ sheet, material: subject, edition, difficulty, focusMinutes: minutes, run: payload.run });
    } catch (requestError) {
      setStartError(requestError?.message || t("paper.startFailed"));
      setBusy(false);
    }
  }

  if (!groups.length) {
    return (
      <div className="paper-setup">
        <EmptyState title={t("paper.noSheetsTitle")} text={t("paper.noSheetsText")} />
        <Link className="btn btn-primary paper-empty-action" to="/materials">{t("paper.openMaterials")}</Link>
      </div>
    );
  }

  return (
    <div className="paper-setup">
      <header className="paper-setup-head">
        <span className="paper-setup-mark"><Icon name="file" size={24} /></span>
        <h2 dir="auto">{t("paper.setupTitle")}</h2>
        <p dir="auto">{t("paper.setupLead")}</p>
      </header>

      <section className="paper-panel" aria-labelledby="paper-subject-label">
        <h3 className="paper-label" id="paper-subject-label">{t("paper.subject")}</h3>
        {subject ? (
          <div className="paper-picked">
            <span className="paper-sheet-glyph is-picked"><Icon name="book-open" size={19} /></span>
            <strong dir="auto">{subject.title}</strong>
            {groups.length > 1 && <button type="button" className="paper-change" onClick={() => { setSubjectSlug(""); setSheetId(""); }}>{t("paper.changeSheet")}</button>}
          </div>
        ) : (
          <div className="paper-sheet-list">
            {groups.map((group) => (
              <button key={group.slug} type="button" className="paper-sheet" onClick={() => chooseSubject(group.slug)}>
                <span className="paper-sheet-glyph"><Icon name="book-open" size={19} /></span>
                <span className="paper-sheet-meta">
                  <strong dir="auto">{group.title}</strong>
                  <small>
                    {t("paper.sheetCount", { count: group.sheets.length })}
                    {group.readyCount < group.sheets.length ? ` · ${t("paper.readyCount", { count: group.readyCount })}` : ""}
                  </small>
                </span>
                <Icon name="chevron-right" size={18} className="paper-row-chevron" />
              </button>
            ))}
          </div>
        )}
      </section>

      {subject && (
        <section className="paper-panel paper-step-in" aria-labelledby="paper-sheet-label">
          <h3 className="paper-label" id="paper-sheet-label">{t("paper.sheet")}</h3>
          <div className="paper-sheet-list" role="radiogroup" aria-labelledby="paper-sheet-label">
            {subject.sheets.map((item) => (
              <button key={item.learningObjectId} type="button" role="radio" aria-checked={item.learningObjectId === sheetId} aria-disabled={!item.ready || undefined} disabled={!item.ready} className={`paper-sheet${item.ready ? "" : " is-pending"}`} onClick={() => setSheetId(item.learningObjectId)}>
                <span className="paper-sheet-glyph"><Icon name="file" size={19} /></span>
                <span className="paper-sheet-meta">
                  <strong dir="auto">{item.title}</strong>
                  {!item.ready
                    ? <small>{t("paper.sheetNotReady")}</small>
                    : item.pageCount ? <small>{t("paper.pageCount", { count: item.pageCount })}</small> : null}
                </span>
                <span className="paper-radio" aria-hidden="true" />
              </button>
            ))}
          </div>
          {!subject.readyCount && <p className="paper-note" dir="auto">{t("paper.subjectNotReady")}</p>}
        </section>
      )}

      {sheet && (
        <>
          <section className="paper-panel paper-step-in" aria-labelledby="paper-difficulty-label">
            <h3 className="paper-label" id="paper-difficulty-label">{t("paper.difficulty")}</h3>
            <div className="paper-segmented" role="radiogroup" aria-labelledby="paper-difficulty-label" style={cssVars({ "--paper-segment": difficultyIndex })}>
              <span className="paper-segmented-thumb" aria-hidden="true" />
              {DIFFICULTIES.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={difficulty === key} disabled={!isSelectable(key)} title={isSelectable(key) ? undefined : t("paper.difficultyUnavailable")} onClick={() => { setDifficulty(key); setCustomization((value) => ({ ...value, studyMode: "standard" })); setConfirmCustom(false); }}>
                  {t(`paper.difficulty.${key}`)}
                </button>
              ))}
            </div>
          </section>

          <section className="paper-panel paper-step-in" aria-labelledby="paper-length-label">
            <h3 className="paper-label" id="paper-length-label">{t("paper.sessionLength")}</h3>
            <div className="paper-segmented" role="radiogroup" aria-labelledby="paper-length-label" style={cssVars({ "--paper-segment": SESSION_MINUTES.indexOf(minutes) })}>
              <span className="paper-segmented-thumb" aria-hidden="true" />
              {SESSION_MINUTES.map((value) => (
                <button key={value} type="button" role="radio" aria-checked={minutes === value} onClick={() => setMinutes(value)}>
                  {t("paper.minutes", { minutes: value })}
                </button>
              ))}
            </div>
          </section>

          <ActiveStudyCustomization availability={selectedAvailability} value={customization} onChange={(value) => { setCustomization(value); setConfirmCustom(false); }} disabled={busy} />
          {confirmCustom && <div className="paper-panel"><p>{t("activeStudy.replaceCustom")}</p><button type="button" onClick={() => setConfirmCustom(false)}>{t("common.cancel")}</button><button type="button" onClick={() => start(true)}>{t("activeStudy.newCustom")}</button></div>}
          {unavailable && <p className="paper-error" role="alert" dir="auto">{t("paper.sheetUnavailable")}</p>}
          {startError && <p className="paper-error" role="alert" dir="auto">{startError}</p>}
          <button type="button" className="paper-primary" onClick={() => start(false)} disabled={busy || !isReady(difficulty) || !validStudyCustomization(customization, selectedAvailability)}>
            {busy ? t("paper.starting") : availability === "loading" ? t("paper.checking") : t("paper.start")}
            <Icon name="chevron-right" size={19} />
          </button>
          <p className="paper-setup-foot">{t("paper.setupFoot")}</p>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Session */

function formatClock(seconds) {
  const safe = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

function useFocusTimer(totalSeconds, onFinish) {
  // Wall-clock based, so a throttled background tab still shows the right time.
  const [state, setState] = useState(() => ({ running: true, endsAt: Date.now() + totalSeconds * 1000, left: totalSeconds, focused: 0, since: Date.now() }));
  const [, force] = useState(0);
  const finishRef = useRef(onFinish);
  finishRef.current = onFinish;

  useEffect(() => {
    if (!state.running) return undefined;
    const id = window.setInterval(() => {
      force((value) => value + 1);
      if (Date.now() >= state.endsAt) {
        setState((current) => ({ ...current, running: false, left: 0, focused: current.focused + (current.endsAt - current.since) / 1000 }));
        finishRef.current?.();
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [state.running, state.endsAt]);

  const now = Date.now();
  const left = state.running ? Math.max(0, (state.endsAt - now) / 1000) : state.left;
  const focused = state.focused + (state.running ? (Math.min(now, state.endsAt) - state.since) / 1000 : 0);
  return {
    left,
    running: state.running,
    focusedMinutes: Math.floor(focused / 60),
    pause: () => setState((current) => (current.running
      ? { ...current, running: false, left: Math.max(0, (current.endsAt - Date.now()) / 1000), focused: current.focused + (Date.now() - current.since) / 1000 }
      : current)),
    resume: () => setState((current) => (!current.running && current.left > 0
      ? { ...current, running: true, endsAt: Date.now() + current.left * 1000, since: Date.now() }
      : current)),
    reset: () => setState((current) => ({
      ...current,
      left: totalSeconds,
      endsAt: Date.now() + totalSeconds * 1000,
      since: Date.now(),
      focused: current.focused + (current.running ? (Date.now() - current.since) / 1000 : 0)
    }))
  };
}

function PaperSession({ session, onSessionChange, onEnd }) {
  const { t } = useI18n();
  const [notice, setNotice] = useState("");
  const totalSeconds = (SESSION_MINUTES.includes(session.focusMinutes) ? session.focusMinutes : DEFAULT_MINUTES) * 60;
  const timer = useFocusTimer(totalSeconds, () => setNotice(t("paper.focusDone")));
  const [endOpen, setEndOpen] = useState(false);
  const [studyOpen, setStudyOpen] = useState(false);
  // Notes are optional: each new study session starts with the panel closed.
  const [notesOpen, setNotesOpen] = useState(false);
  const run = session.run;
  const setRun = useCallback((nextRun) => onSessionChange((current) => ({ ...current, run: nextRun })), [onSessionChange]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = window.setTimeout(() => setNotice(""), 3200);
    return () => window.clearTimeout(id);
  }, [notice]);

  const progress = 1 - timer.left / totalSeconds;

  return (
    // Notes never occupy workspace space until the student chooses to show them.
    <div className={`paper-workspace${notesOpen ? " has-notes" : ""}`} data-motion6-protected="">
        <div className="paper-timer" role="group" aria-label={t("paper.timer")}>
          <span className="paper-ring" style={cssVars({ "--paper-progress": progress })} aria-hidden="true"><Icon name="clock" size={18} /></span>
          <span className="paper-time" role="timer" aria-label={t("paper.timer")}>{formatClock(timer.left)}</span>
          <span className={`paper-chip${timer.running ? "" : " is-paused"}`}><span className="paper-chip-dot" />{timer.running ? t("paper.focus") : t("paper.paused")}</span>
          <div className="paper-timer-actions">
            <button type="button" className="paper-round is-accent" onClick={timer.running ? timer.pause : timer.resume} aria-label={timer.running ? t("paper.pause") : t("paper.resume")} disabled={!timer.running && timer.left <= 0}>
              <Icon name={timer.running ? "pause" : "play"} size={19} />
            </button>
            <button type="button" className="paper-round" onClick={timer.reset} aria-label={t("paper.reset")}><Icon name="reset" size={19} /></button>
            <button type="button" className={`paper-round${notesOpen ? " is-active" : ""}`} onClick={() => setNotesOpen((open) => !open)} aria-label={t("paper.notes")} aria-pressed={notesOpen} aria-expanded={notesOpen} aria-controls="paper-notes-panel" title={t("paper.notes")}><Icon name="pencil" size={18} /></button>
            <button type="button" className="paper-round" onClick={() => setEndOpen(true)} aria-label={t("paper.end")}><Icon name="square" size={17} /></button>
          </div>
        </div>

        <PaperPlayer sessionOver={!timer.running && timer.left <= 0} />
        {notesOpen && <PaperNotes sheetId={session.sheet.learningObjectId} />}
        <PaperStatus session={session} focusedMinutes={timer.focusedMinutes} onCheckpoint={() => setStudyOpen(true)} onChangeSheet={onEnd} />

      {studyOpen && (
        <ActiveStudyDialog
          run={run}
          difficulty={session.difficulty}
          onRunChange={setRun}
          onNotice={setNotice}
          onClose={() => setStudyOpen(false)}
        />
      )}
      <ConfirmDialog
        open={endOpen}
        title={t("paper.endTitle")}
        message={t("paper.endMessage", { minutes: timer.focusedMinutes })}
        confirmLabel={t("paper.end")}
        onCancel={() => setEndOpen(false)}
        onConfirm={() => { setEndOpen(false); onEnd(); }}
      />
      {notice && <div className="paper-toast" role="status">{notice}</div>}
    </div>
  );
}

/* ----------------------------------------------------------------- Player */

/** The reader-facing message for a failed search, by the server's error code. */
function searchErrorKey(error) {
  switch (error?.code) {
    case "youtube_search_unavailable": return "paper.searchUnavailable";
    case "youtube_quota_exceeded": return "paper.searchBusy";
    case "youtube_search_rate_limited": return "paper.searchTooOften";
    default: return "paper.searchFailed";
  }
}

function readScene() {
  return readStorage(SCENE_KEY) || "";
}

/**
 * The Paper Workspace player. Lo-Fi is either the built-in scene or one of the
 * administrator's scenes: a short clip in a single <video loop> element that
 * the browser repeats in place for the whole session. The element is created
 * once per chosen scene and never per loop, and the clip is fetched once (the
 * server lets the browser keep it), so an hour of study costs one small file.
 */
function PaperPlayer({ sessionOver = false }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  // Results belong to the query they were fetched for; editing the text
  // offers a new search instead of showing stale results.
  const [search, setSearch] = useState(/** @type {{ status: "idle" | "loading" | "done" | "error", query: string, results: any[], errorKey: string }} */ ({ status: "idle", query: "", results: [], errorKey: "" }));
  const searchSeq = useRef(0);
  const [pickedVideo, setPickedVideo] = useState("");
  const [scenesLoaded, setScenesLoaded] = useState(false);
  const [lofiPlaying, setLofiPlaying] = useState(true);
  // The administrator's scenes, in their order. The student's pick is a
  // per-device convenience; without one (or when it is gone) the first scene
  // plays, and the built-in scene when there are none or a clip fails.
  const [scenes, setScenes] = useState(/** @type {any[]} */ ([]));
  const [failed, setFailed] = useState(/** @type {string[]} */ ([]));
  const [sceneId, setSceneId] = useState(readScene);
  const [lofiOpen, setLofiOpen] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    let cancelled = false;
    focusApi.getLofiScenes()
      .then((list) => { if (!cancelled) setScenes(list); })
      .catch(() => { /* keep the default video */ })
      .finally(() => { if (!cancelled) setScenesLoaded(true); });
    return () => { cancelled = true; };
  }, []);
  const playable = scenes.filter((item) => !failed.includes(item.id));
  const scene = sceneId === BUILT_IN_SCENE ? null : playable.find((item) => item.id === sceneId) || playable[0] || null;
  // With no scene uploaded by an administrator, the default is a free nature-sounds
  // stream (birdsong in a forest, no music) rather than anything synthesized.
  const usesDefaultVideo = scenesLoaded && lofiOpen && !scene && !pickedVideo;
  const videoId = pickedVideo || (usesDefaultVideo ? DEFAULT_LOFI_VIDEO_ID : "");
  const media = scene ? { url: scene.url, media_type: scene.media_type, focal_x: scene.focal_x, focal_y: scene.focal_y } : null;
  const [fullscreen, setFullscreen] = useState(false);
  const searchRef = useRef(null);
  const resultsRef = useRef(null);
  const playerRef = useRef(null);
  const videoRef = useRef(null);
  const frameRef = useRef(null);
  const tapWakesRef = useRef(false);
  const linkId = parseYouTubeVideoId(query);
  const trimmed = query.trim();
  const showLofi = !videoId && lofiOpen && Boolean(scene);
  const adminVideo = showLofi && media?.media_type === "video";
  const videoMedia = useVideoMedia(videoRef, { enabled: adminVideo, src: media?.url || "" });
  const youTubeMedia = useYouTubeMedia(frameRef, videoId);
  // Every Lo-Fi scene uses nature audio. Uploaded clips stay silent; their
  // playback state drives the rain, while volume and mute belong to the rain.
  const lofiMedia = useLofiMedia({ enabled: showLofi, playing: adminVideo ? videoMedia.playing : lofiPlaying, setPlaying: setLofiPlaying });
  const source = videoId ? youTubeMedia : adminVideo ? {
    ...videoMedia,
    hasAudio: lofiMedia.hasAudio,
    volume: lofiMedia.volume,
    muted: lofiMedia.muted,
    setVolume: lofiMedia.setVolume,
    toggleMute: lofiMedia.toggleMute
  } : lofiMedia;
  const controls = useIdleControls();

  // The study timer decides when Lo-Fi stops, never the clip: at 00:00 the
  // loop pauses, whatever point of the clip it has reached.
  useEffect(() => {
    if (!sessionOver) return;
    videoRef.current?.pause();
    setLofiPlaying(false);
  }, [sessionOver]);

  function chooseScene(id) {
    setSceneId(id);
    writeStorage(SCENE_KEY, id);
    setLofiOpen(true);
    setLofiPlaying(true);
    setPickerOpen(false);
    controls.hold(false);
  }

  useEffect(() => {
    const onFullscreen = () => setFullscreen(document.fullscreenElement === playerRef.current);
    const onPointer = (event) => { if (!searchRef.current?.contains(event.target)) setOpen(false); };
    const onSlash = (event) => {
      const target = /** @type {HTMLElement} */ (event.target);
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
      event.preventDefault();
      searchRef.current?.querySelector("input")?.focus();
    };
    document.addEventListener("fullscreenchange", onFullscreen);
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onSlash);
    return () => {
      document.removeEventListener("fullscreenchange", onFullscreen);
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onSlash);
    };
  }, []);

  function play(id) {
    searchSeq.current += 1;
    setPickedVideo(id);
    setQuery("");
    setOpen(false);
    setSearch({ status: "idle", query: "", results: [], errorKey: "" });
  }

  async function runSearch(text) {
    const id = searchSeq.current + 1;
    searchSeq.current = id;
    setOpen(true);
    setSearch({ status: "loading", query: text, results: [], errorKey: "" });
    try {
      const results = await focusApi.searchYouTube(text);
      if (id === searchSeq.current) setSearch({ status: "done", query: text, results, errorKey: "" });
    } catch (error) {
      if (id === searchSeq.current) setSearch({ status: "error", query: text, results: [], errorKey: searchErrorKey(error) });
    }
  }

  function submit(event) {
    event.preventDefault();
    if (linkId) play(linkId);
    else if (trimmed && !(search.query === trimmed && search.status === "loading")) runSearch(trimmed);
  }

  /** Arrow keys move between the input and the rows below it. */
  function moveFocus(event) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = /** @type {HTMLElement[]} */ ([...(resultsRef.current?.querySelectorAll("button.paper-result") || [])]);
    if (!rows.length) return;
    event.preventDefault();
    const index = rows.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const next = event.key === "ArrowDown" ? index + 1 : index - 1;
    if (next < 0) searchRef.current?.querySelector("input")?.focus();
    else rows[Math.min(next, rows.length - 1)].focus();
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (playerRef.current?.requestFullscreen) await playerRef.current.requestFullscreen();
      // iPhone Safari has no element fullscreen, only the video's own.
      else /** @type {any} */ (videoRef.current)?.webkitEnterFullscreen?.();
    } catch { /* fullscreen refused by the browser */ }
  }

  const current = search.query === trimmed ? search : null;

  return (
    <>
      {/* Results open directly below the box and never leave Lock-in: a
          chosen video plays in the player below. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- arrow keys between the box and its results */}
      <form className="paper-search" ref={searchRef} onSubmit={submit} onKeyDown={moveFocus} role="search">
        <div className="paper-search-box">
          <span className="paper-yt-mark" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setOpen(Boolean(event.target.value.trim())); }}
            onFocus={() => setOpen(Boolean(trimmed))}
            onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
            placeholder={t("paper.searchPlaceholder")}
            aria-label={t("paper.searchLabel")}
            aria-controls="paper-search-results"
            autoComplete="off"
            enterKeyHint="search"
            dir="auto"
          />
          {current?.status === "loading"
            ? <span className="paper-search-spinner" aria-hidden="true" />
            : <kbd className="paper-kbd" aria-hidden="true">/</kbd>}
        </div>
        {open && trimmed && (
          <div className="paper-results" id="paper-search-results" ref={resultsRef} aria-busy={current?.status === "loading"}>
            {linkId ? (
              <button type="button" className="paper-result" onClick={() => play(linkId)}>
                <span className="paper-result-thumb"><Icon name="play" size={18} /></span>
                <span><strong>{t("paper.playLink")}</strong><small dir="ltr">youtu.be/{linkId}</small></span>
              </button>
            ) : current?.status === "loading" ? (
              <div className="paper-results-status" role="status">
                <span className="visually-hidden">{t("paper.searching")}</span>
                {[0, 1, 2].map((item) => <span key={item} className="paper-result-skeleton" aria-hidden="true"><i /><span><i /><i /></span></span>)}
              </div>
            ) : current?.status === "error" ? (
              <p className="paper-results-message" role="alert" dir="auto">{t(current.errorKey)}</p>
            ) : current?.status === "done" && !current.results.length ? (
              <p className="paper-results-message" role="status" dir="auto">{t("paper.noResults")}</p>
            ) : current?.status === "done" ? (
              <ul className="paper-result-list" aria-label={t("paper.searchResults")}>
                {current.results.map((item) => (
                  <li key={item.video_id}>
                    <button type="button" className="paper-result is-video" onClick={() => play(item.video_id)}>
                      <span className="paper-result-video-thumb">
                        <img src={item.thumbnail} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                        <Icon name="play" size={16} />
                      </span>
                      <span><strong dir="auto">{item.title}</strong><small dir="auto">{item.channel_title}</small></span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <button type="submit" className="paper-result">
                <span className="paper-result-thumb"><Icon name="search" size={18} /></span>
                <span><strong dir="auto">{t("paper.searchOnYouTube", { query: trimmed })}</strong><small>{t("paper.searchHint")}</small></span>
              </button>
            )}
          </div>
        )}
      </form>

      {/* Any pointer, touch, pencil or key on the player brings the controls
          back; after a few quiet seconds they fade to almost nothing. These
          are activity listeners, not an interaction of their own. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- see above */}
      <div
        className={`paper-player${fullscreen ? " is-fullscreen" : ""}${controls.idle ? " is-idle" : ""}`}
        ref={playerRef}
        onPointerMove={controls.wake}
        onPointerDown={controls.wake}
        onKeyDown={controls.wake}
      >
        {videoId
          ? <iframe ref={frameRef} className="paper-player-frame" src={youTubeEmbedUrl(videoId, window.location.origin)} title={t("paper.youtubeVideo")} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          : !lofiOpen
            ? (
              <div className="paper-lofi-off">
                <Icon name="headphones" size={22} />
                <p>{t("paper.lofiOff")}</p>
              </div>
            )
            : scene
              // Keyed by scene: a new element only when the scene changes, never per loop.
              ? <WorkspaceMedia key={scene.id} media={media} poster={scene.cover_url || undefined} videoRef={videoRef} label={scene.title} onError={() => setFailed((current) => [...current, scene.id])} />
              : <LofiScene playing={lofiPlaying} label={t("paper.lofiLabel")} />}
        {/* The embed swallows pointer events, so this layer is what notices
            the reader over a YouTube video. A tap on faded controls only
            brings them back; a tap on visible ones plays or pauses. Until a
            video has played once the layer steps aside, so a tap reaches the
            embed's own Play (the only way iPad Safari starts it with sound). */}
        {/* Pointer-only surface: the bar's Play button is its keyboard equivalent. */}
        <div
          className={`paper-player-hit${source.needsTap ? " is-passthrough" : ""}`}
          aria-hidden="true"
          onPointerDown={() => { tapWakesRef.current = controls.idle; }}
          onClick={() => { if (!tapWakesRef.current && source.canPlay) source.toggle(); }}
        />
        {pickedVideo ? (
          <div className="paper-player-top">
            <button type="button" className="paper-glass-button" onClick={() => { setPickedVideo(""); setLofiOpen(true); }}><Icon name="headphones" size={15} />{t("paper.backToLofi")}</button>
            <span className="paper-player-top-spacer" />
            <button type="button" className="paper-glass-button is-round" onClick={() => { setPickedVideo(""); setLofiOpen(true); }} aria-label={t("paper.closeVideo")} title={t("paper.closeVideo")}>
              <Icon name="x" size={16} />
            </button>
          </div>
        ) : (
          <div className="paper-player-top">
            {lofiOpen ? (
              <>
                {playable.length > 0 && (
                  <button type="button" className="paper-glass-button" aria-haspopup="menu" aria-expanded={pickerOpen} onClick={() => { setPickerOpen(!pickerOpen); controls.hold(!pickerOpen); }}>
                    <Icon name="layers" size={15} />{t("paper.changeLofi")}
                  </button>
                )}
                <span className="paper-player-top-spacer" />
                <button type="button" className="paper-glass-button is-round" onClick={() => { setLofiOpen(false); setPickerOpen(false); controls.hold(false); }} aria-label={t("paper.closeLofi")} title={t("paper.closeLofi")}>
                  <Icon name="x" size={16} />
                </button>
              </>
            ) : (
              <button type="button" className="paper-glass-button" onClick={() => { setLofiOpen(true); setLofiPlaying(true); }}><Icon name="headphones" size={15} />{t("paper.openLofi")}</button>
            )}
            {pickerOpen && (
              <ScenePicker
                scenes={playable}
                current={scene ? scene.id : BUILT_IN_SCENE}
                onChoose={chooseScene}
                onClose={() => { setPickerOpen(false); controls.hold(false); }}
              />
            )}
          </div>
        )}
        <MediaControlBar media={source} fullscreen={fullscreen} onToggleFullscreen={toggleFullscreen} onHold={controls.hold} />
      </div>
    </>
  );
}

/** The Lo-Fi scene menu: the built-in scene first, then the administrator's. */
function ScenePicker({ scenes, current, onChoose, onClose }) {
  const { t } = useI18n();
  const menuRef = useRef(null);
  useEffect(() => {
    menuRef.current?.querySelector("[aria-checked='true']")?.focus();
    const onKey = (event) => { if (event.key === "Escape") onClose(); };
    const onPointer = (event) => { if (!menuRef.current?.contains(event.target) && !event.target.closest?.("[aria-haspopup='menu']")) onClose(); };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => { document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onPointer); };
  }, [onClose]);
  const items = [{ id: BUILT_IN_SCENE, title: t("paper.lofi"), cover_url: "" }, ...scenes];
  return (
    <div className="paper-scene-picker" role="menu" aria-label={t("paper.lofiScenes")} ref={menuRef}>
      {items.map((item) => (
        <button key={item.id} type="button" role="menuitemradio" aria-checked={item.id === current} className="paper-scene-option" onClick={() => onChoose(item.id)}>
          <span className="paper-scene-thumb" aria-hidden="true">
            {item.cover_url ? <img src={item.cover_url} alt="" loading="lazy" /> : <Icon name={item.id === BUILT_IN_SCENE ? "moon" : "image"} size={16} />}
          </span>
          <span className="paper-scene-title" dir="auto">{item.title}</span>
          {item.id === current && <Icon name="check" size={16} />}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ Notes */

function PaperNotes({ sheetId }) {
  const { t } = useI18n();
  const key = NOTES_KEY_PREFIX + sheetId;
  const [value, setValue] = useState(() => readStorage(key) || "");
  const valueRef = useRef(value);
  const [saving, setSaving] = useState(false);

  // Closing the optional panel must not discard a last-second unsaved edit.
  useEffect(() => () => writeStorage(key, valueRef.current), [key]);

  useEffect(() => {
    if (!saving) return undefined;
    const id = window.setTimeout(() => { writeStorage(key, value); setSaving(false); }, 450);
    return () => window.clearTimeout(id);
  }, [key, value, saving]);

  return (
    <section id="paper-notes-panel" className="paper-box paper-notes" aria-labelledby="paper-notes-title">
      <div className="paper-box-head">
        <h2 id="paper-notes-title"><Icon name="pencil" size={17} />{t("paper.notes")}</h2>
        {value && <span className="paper-saved" aria-live="polite">{saving ? "…" : t("paper.saved")}</span>}
      </div>
      <textarea value={value} onChange={(event) => { valueRef.current = event.target.value; setValue(event.target.value); setSaving(true); }} placeholder={t("paper.notesPlaceholder")} aria-labelledby="paper-notes-title" dir="auto" />
    </section>
  );
}

/* ----------------------------------------------------------------- Status */

function stepStates(run) {
  const total = run?.number_of_parts || 0;
  const completed = new Set(run?.completed_parts || []);
  const finished = run?.status === "completed";
  const inFinal = run?.stage === "final" || run?.stage === "final_result";
  const parts = Array.from({ length: total }, (_, index) => {
    const part = index + 1;
    const range = run?.page_ranges?.find((item) => item.part === part);
    const state = finished || completed.has(part) ? "done" : !inFinal && run?.current_part === part ? "current" : "pending";
    return { key: `part-${part}`, part, range, final: false, state };
  });
  return [...(total > 30 ? parts.filter((item) => item.part === 1 || item.part === total || Math.abs(item.part - (run?.current_part || 1)) <= 2) : parts), { key: "final", part: 0, range: null, final: true, state: finished ? "done" : inFinal ? "current" : "pending" }];
}

function PaperStatus({ session, focusedMinutes, onCheckpoint, onChangeSheet }) {
  const { t } = useI18n();
  const { run, sheet, difficulty } = session;
  const range = run?.current_page_range;
  const finished = run?.status === "completed";
  const inFinal = run?.stage === "final" || run?.stage === "final_result";
  const level = DIFFICULTIES.indexOf(difficulty) + 1;
  const hint = finished ? t("paper.completedHint")
    : inFinal ? t("paper.finalHint")
      : run?.stage === "checkpoint_result" ? t("paper.resultHint")
        : t("paper.checkpointHint");

  return (
    <section className="paper-box paper-status" aria-labelledby="paper-status-title">
      <h2 className="paper-label" id="paper-status-title">{t("paper.status")}</h2>
      <div className="paper-status-sheet">
        <span className="paper-status-glyph"><Icon name="file" size={22} /></span>
        <div>
          <strong dir="auto">{sheet.title}</strong>
          <span className="paper-status-difficulty">
            {t(`paper.difficulty.${difficulty}`)}
            <span className="paper-dots" aria-hidden="true">{[1, 2, 3].map((dot) => <i key={dot} className={dot <= level ? "is-on" : ""} />)}</span>
          </span>
        </div>
        <button type="button" className="paper-change" onClick={onChangeSheet}>{t("paper.changeSheet")}</button>
      </div>
      <dl className="paper-facts">
        <div className="is-wide">
          <dt>{t("paper.pages")}</dt>
          <dd>{finished ? t("paper.completedHint") : inFinal ? t("paper.final") : t("activeStudy.pageRange", { start: range?.start_page, end: range?.end_page })}</dd>
        </div>
        <div>
          <dt>{t("paper.pages")}</dt>
          <dd dir="ltr">{range && !inFinal && !finished ? `${range.start_page} – ${range.end_page}` : "—"}</dd>
        </div>
        <div>
          <dt>{t("paper.focused")}</dt>
          <dd>{t("paper.minutes", { minutes: focusedMinutes })}</dd>
        </div>
      </dl>
      <ol className="paper-steps">
        {stepStates(run).map((step) => (
          <li key={step.key} className={`paper-step is-${step.state}`}>
            <span className="paper-step-node">{step.state === "done" && <Icon name="check" size={14} strokeWidth={2.8} />}</span>
            <span className="paper-step-label">{step.final ? t("paper.final") : step.range ? t("activeStudy.pageRange", { start: step.range.start_page, end: step.range.end_page }) : t("paper.part", { part: step.part })}</span>
            <small>{t(`paper.step.${step.state}`)}</small>
          </li>
        ))}
      </ol>
      <button type="button" className="paper-checkpoint" onClick={onCheckpoint} disabled={finished}>
        <Icon name="flag" size={21} />
        <span><strong>{t("paper.checkpoint")}</strong><small>{hint}</small></span>
        <Icon name="chevron-right" size={19} />
      </button>
    </section>
  );
}

/* ----------------------------------------------------------- Active Study */

function useDialogFocus(ref, onClose, locked, suspended = false) {
  const closeRef = useRef(onClose);
  const lockedRef = useRef(locked);
  const suspendedRef = useRef(suspended);
  closeRef.current = onClose;
  lockedRef.current = locked;
  // A confirmation on top owns the keyboard until it closes.
  suspendedRef.current = suspended;
  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const release = acquireBodyScrollLock();
    ref.current?.focus();
    function onKey(event) {
      if (suspendedRef.current) return;
      if (event.key === "Escape" && !lockedRef.current) closeRef.current();
      if (event.key !== "Tab") return;
      const focusable = Array.from(ref.current?.querySelectorAll("button:not(:disabled), [href], [tabindex]:not([tabindex='-1'])") || []);
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === ref.current || document.activeElement === first)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
    document.addEventListener("keydown", onKey);
    return () => {
      release();
      document.removeEventListener("keydown", onKey);
      trigger?.focus?.();
    };
  }, [ref]);
}

function ActiveStudyDialog({ run, difficulty, onRunChange, onNotice, onClose }) {
  const { t } = useI18n();
  const dialogRef = useRef(null);
  const quizNoteRef = useRef(null);
  const answerInFlight = useRef(false);
  const [pendingChoice, setPendingChoice] = useState("");
  const [view, setView] = useState(/** @type {any} */ ({ kind: "loading" }));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(/** @type {"" | "exit" | "restart"} */ (""));
  // An unfinished question attempt is never left by accident: the close
  // button, the backdrop, Escape and the browser's Back all ask first.
  const inQuiz = view.kind === "quiz";
  const requestClose = () => { if (inQuiz) setConfirming("exit"); else onClose(); };
  useDialogFocus(dialogRef, requestClose, busy, Boolean(confirming));
  // Held for the dialog's whole life, so a brief loading state (Restart)
  // never drops it: Back asks during questions and simply closes a result.
  useExitGuard({ active: true, onRequestExit: requestClose });

  const loadQuestions = useCallback(async (currentRun) => {
    const payload = await focusApi.getManagedActiveStudyQuestions(currentRun.id);
    const questions = /** @type {any[]} */ (payload.questions).map((item) => ({
      position: item.position,
      prompt: item.question,
      options: Object.entries(item.options || {}).map(([id, text]) => ({ id, text })),
      answered: item.answered || ""
    }));
    if (payload.run) onRunChange(payload.run);
    const firstOpen = questions.findIndex((item) => !item.answered);
    setView({ kind: "quiz", quizKind: payload.kind, attemptId: payload.attempt_id, questions, index: firstOpen === -1 ? questions.length - 1 : firstOpen, feedback: null });
  }, [onRunChange]);

  // Opening the dialog moves the run to whatever its stage asks for next.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (run.stage === "checkpoint_result") { setView({ kind: "result", quizKind: "checkpoint", result: { score: run.last_score, passed: false } }); return; }
        if (run.stage === "final_result") { setView({ kind: "result", quizKind: "final", result: { score: run.last_score, passed: false } }); return; }
        let current = run;
        if (run.stage === "reading") {
          try {
            current = /** @type {any} */ ((await focusApi.managedActiveStudyAction(run.id, "complete-reading")).run);
          } catch {
            // Already moved on by an earlier request (a double open, another
            // tab). The questions request below reports any real refusal.
          }
        }
        if (cancelled) return;
        await loadQuestions(current);
      } catch (requestError) {
        if (!cancelled) setView({ kind: "error", message: requestError?.message || t("paper.loadFailed") });
      }
    })();
    return () => { cancelled = true; };
    // Runs once per opening; later run updates come from this dialog itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!view.feedback || !quizNoteRef.current || !dialogRef.current) return;
    const note = quizNoteRef.current;
    const bar = dialogRef.current.querySelector(".question-player-actions");
    const limit = bar?.getBoundingClientRect().top ?? dialogRef.current.getBoundingClientRect().bottom;
    if (note.getBoundingClientRect().bottom > limit - 8) note.scrollIntoView({ block: "nearest", behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [view.feedback]);

  async function answer(optionId) {
    if (view.kind !== "quiz" || view.feedback || busy || answerInFlight.current) return;
    const question = view.questions[view.index];
    if (!question || question.answered) return;
    answerInFlight.current = true;
    setPendingChoice(optionId);
    setBusy(true);
    try {
      const payload = await focusApi.answerManagedActiveStudyQuestion(run.id, { attemptId: view.attemptId, position: question.position, selectedAnswer: optionId });
      setView((current) => ({
        ...current,
        questions: current.questions.map((item, index) => (index === current.index ? { ...item, answered: optionId, correct: Boolean(payload.correct) } : item)),
        feedback: { selected: optionId, correct: Boolean(payload.correct), correctAnswer: String(payload.correct_answer || ""), explanation: String(payload.explanation || "") }
      }));
    } catch (requestError) {
      onNotice(requestError?.message || t("paper.answerFailed"));
    } finally {
      answerInFlight.current = false;
      setPendingChoice("");
      setBusy(false);
    }
  }

  async function next() {
    if (view.kind !== "quiz" || busy) return;
    const remaining = view.questions.findIndex((item, index) => index > view.index && !item.answered);
    if (remaining !== -1) { setView({ ...view, index: remaining, feedback: null }); return; }
    const unanswered = view.questions.findIndex((item) => !item.answered);
    if (unanswered !== -1) { setView({ ...view, index: unanswered, feedback: null }); return; }
    setBusy(true);
    try {
      const payload = await focusApi.submitManagedActiveStudy(run.id, view.attemptId);
      onRunChange(payload.run);
      setView({ kind: "result", quizKind: view.quizKind, result: payload.result });
    } catch (requestError) {
      onNotice(requestError?.message || t("paper.submitFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function act(action, { reload = false, notice = "" } = {}) {
    if (busy) return;
    setBusy(true);
    try {
      const payload = await focusApi.managedActiveStudyAction(run.id, action);
      onRunChange(payload.run);
      if (reload) { setView({ kind: "loading" }); await loadQuestions(payload.run); }
      else { if (notice) onNotice(notice); onClose(); }
    } catch (requestError) {
      onNotice(requestError?.message || t("paper.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  // Answers are saved on the server as each one is chosen, so keeping them is
  // simply closing: reopening resumes at the first unanswered question.
  function exitAndSave() {
    setConfirming("");
    onClose();
  }

  /** Clears only this unsubmitted attempt; completed parts stay completed. */
  async function discardAttempt({ restart }) {
    if (busy) return;
    setBusy(true);
    try {
      const payload = await focusApi.managedActiveStudyAction(run.id, "discard-attempt");
      onRunChange(payload.run);
      // Keep the current card and its header anchored during a restart. A
      // short loading-only dialog would recenter and jump back when data arrives.
      if (restart) await loadQuestions(payload.run);
      setConfirming("");
      if (!restart) onClose();
    } catch (requestError) {
      onNotice(requestError?.message || t("checkpoint.resetFailed"));
    } finally {
      setBusy(false);
    }
  }

  const question = view.kind === "quiz" ? view.questions[view.index] : null;
  const answeredCount = view.kind === "quiz" ? view.questions.filter((item) => item.answered).length : 0;

  return (
    <div className="paper-scrim">
      <button className="paper-scrim-dismiss" type="button" tabIndex={-1} aria-label={t("common.close")} disabled={busy} onClick={requestClose} />
      <div className="paper-dialog" role="dialog" aria-modal="true" aria-labelledby="paper-dialog-title" aria-busy={busy} ref={dialogRef} tabIndex={-1}>
        <div className="paper-dialog-top">
          <span className="paper-chip is-gold"><Icon name="flag" size={14} />{t("paper.activeStudy")}</span>
          <span className="paper-chip">{t(`paper.difficulty.${difficulty}`)}</span>
          {inQuiz && <button type="button" className="paper-ghost paper-dialog-restart" onClick={() => setConfirming("restart")} disabled={busy}><Icon name="reset" size={15} />{t("checkpoint.restart")}</button>}
          <button type="button" className="paper-round paper-dialog-close" onClick={requestClose} disabled={busy} aria-label={t("common.close")}><Icon name="x" size={18} /></button>
        </div>

        {view.kind === "loading" && <div className="paper-dialog-state" id="paper-dialog-title">{t("paper.loading")}</div>}
        {view.kind === "error" && <div className="paper-dialog-state" role="alert" id="paper-dialog-title" dir="auto">{view.message}</div>}

        {question && (
          <section className="question-player paper-checkpoint-player" data-travel="forward" aria-label={t("questions.sheetQuestionsLabel")}>
            <header className="question-progress">
              <div className="question-progress-meta">
                <strong className="paper-quiz-count" aria-live="polite">{t("paper.questionCount", { current: view.index + 1, total: view.questions.length })}</strong>
                <span className="muted">{view.quizKind === "final" ? t("paper.final") : t("activeStudy.pageRange", { start: run.current_page_range?.start_page, end: run.current_page_range?.end_page })}</span>
              </div>
              <div className="question-progress-track" role="progressbar" aria-label={t("questions.progressLabel")} aria-valuemin={0} aria-valuemax={view.questions.length} aria-valuenow={view.index + 1}>
                <span style={{ transform: `scaleX(${(view.index + 1) / view.questions.length})` }} />
                {view.questions.length <= 60 && <span className="question-rail" aria-hidden="true">{view.questions.map((item, index) => <i key={item.position} data-state={item.answered ? (item.correct === true ? "correct" : item.correct === false ? "wrong" : "answered") : "open"} data-current={index === view.index ? "" : undefined} />)}</span>}
              </div>
            </header>
            <QuestionPlayerCard
              key={question.position}
              question={{ prompt: question.prompt, choices: question.options, difficulty }}
              answer={view.feedback ? { selected_choice_ids: [view.feedback.selected], correct_choice_ids: [view.feedback.correctAnswer], is_correct: view.feedback.correct, xp_awarded: 0 } : null}
              selected={pendingChoice ? [pendingChoice] : question.answered ? [question.answered] : []}
              pending={Boolean(pendingChoice)}
              disabled={busy || Boolean(question.answered)}
              onChoose={answer}
              headingId="paper-dialog-title"
              noteRef={quizNoteRef}
              explanation={<QuestionExplanation explanation={view.feedback?.explanation} />}
            />
            <nav className="question-player-actions" aria-label={t("questions.navigationLabel")}>
              <button type="button" className="btn btn-primary" onClick={next} disabled={busy || !question.answered}>
                {answeredCount === view.questions.length ? t("paper.seeResult") : t("paper.next")}
                <Icon name="chevron-right" size={17} />
              </button>
            </nav>
          </section>
        )}

        {view.kind === "result" && (
          <ResultView view={view} run={run} busy={busy} onClose={onClose} onAct={act} />
        )}
      </div>
      <CheckpointExitDialog
        open={confirming === "exit"}
        busy={busy}
        onSave={exitAndSave}
        onDiscard={() => discardAttempt({ restart: false })}
        onCancel={() => setConfirming("")}
      />
      <CheckpointRestartDialog
        bottomSheet
        open={confirming === "restart"}
        busy={busy}
        onConfirm={() => discardAttempt({ restart: true })}
        onCancel={() => setConfirming("")}
      />
    </div>
  );
}

function ResultView({ view, run, busy, onClose, onAct }) {
  const { t } = useI18n();
  const { result, quizKind } = view;
  const passed = Boolean(result?.passed);
  const final = quizKind === "final";
  const title = final
    ? (passed ? t("paper.finalPassed") : t("paper.finalFailed"))
    : (passed ? t("paper.checkpointPassed", { part: Math.max(1, (run.completed_parts || []).slice(-1)[0] || run.current_part) }) : t("paper.checkpointFailed"));

  return (
    <div className={`paper-result-view${passed ? " is-passed" : ""}`}>
      <span className="paper-result-icon"><Icon name={passed ? "check" : "reset"} size={32} strokeWidth={2.2} /></span>
      <h2 id="paper-dialog-title" dir="auto">{title}</h2>
      {typeof result?.score === "number" && (
        <p className="paper-score">{result.score}{result.total ? <small> / {result.total}</small> : null}</p>
      )}
      {passed && result?.xp_awarded ? <p className="paper-chip is-gold">{t("paper.xpEarned", { xp: result.xp_awarded })}</p> : null}
      {!passed && <p className="paper-result-text" dir="auto">{final ? t("paper.finalFailedText") : t("paper.checkpointFailedText")}</p>}
      <div className="paper-result-actions">
        {passed && <button type="button" className="paper-primary is-compact" onClick={onClose}>{t("paper.continue")}</button>}
        {!passed && !final && (
          <>
            <button type="button" className="paper-ghost" disabled={busy} onClick={() => onAct("continue", { notice: t("paper.movedOn") })}>{t("paper.continueAnyway")}</button>
            <button type="button" className="paper-primary is-compact" disabled={busy} onClick={() => onAct("study-again", { notice: t("paper.studyAgainNotice") })}>{t("paper.studyAgain")}</button>
          </>
        )}
        {!passed && final && (
          <>
            <button type="button" className="paper-ghost" disabled={busy} onClick={onClose}>{t("paper.later")}</button>
            <button type="button" className="paper-primary is-compact" disabled={busy} onClick={() => onAct("retry-final", { reload: true })}>{t("paper.retryFinal")}</button>
          </>
        )}
      </div>
    </div>
  );
}
