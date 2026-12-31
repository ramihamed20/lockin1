import "../styles/route-workspace.css";
import "../styles/route-questions.css";
import "../styles/study-flow.css";
import { Suspense, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { focusApi } from "../api/focus.js";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { ActiveStudyCustomization, validStudyCustomization, changesSavedCustomization } from "../components/shared/ActiveStudyCustomization.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { Icon } from "../lib/icons.jsx";
import { cssVars } from "../lib/utils.js";
import { buildPaperGroups } from "../workspace/paper/sheetGroups.js";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { PaperSetupArt } from "../components/focus/FocusArt.jsx";
import { DIFFICULTIES, SESSION_MINUTES, DEFAULT_MINUTES, readStorage, writeStorage } from "./paper-workspace-preferences.js";
import "./paper-workspace.css";
import "./paper-workspace-017.css";

/**
 * Paper Workspace: the screen a student keeps open while studying from a
 * printed sheet. Setup picks the sheet and the Active Study difficulty; the
 * session shows a focus timer, a quiet video area and the run's progress.
 *
 * Active Study progress is owned by the server (the managed run). This page
 * only keeps per-device conveniences locally: the last setup choice and notes.
 */

const SETUP_KEY = "lock-in.paper-workspace.setup";
const loadPaperSession = () => import("./PaperSession.jsx");
const PaperSession = lazyWithRecovery(loadPaperSession);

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
  const { materials, loading, error, reload } = useCatalogMaterials(user, { paper: true });
  const [session, setSession] = useState(null);

  const groups = useMemo(() => buildPaperGroups(materials), [materials]);

  // Keep one page identity and one loading surface across the code/data
  // handoff. A resolved catalogue never goes back to a full-page skeleton.
  return (
    <Page title={t("route.paperWorkspace")} motionStage={loading ? "pending" : "ready"}>
      {loading ? <LoadingPanel routePending /> : error ? <ErrorPanel message={error} onRetry={reload} /> : session
        ? <Suspense fallback={<LoadingPanel variant="paper-session" />}>
          <PaperSession session={session} onSessionChange={setSession} onEnd={() => setSession(null)} />
        </Suspense>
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

  const selectedSheetId = sheet?.learningObjectId;
  const selectedEdition = editionFor(sheet);
  useEffect(() => {
    if (!selectedSheetId) return undefined;
    const controller = new AbortController();
    setAvailability("loading");
    setStartError("");
    focusApi.getManagedActiveStudyAvailability(selectedSheetId, selectedEdition, { signal: controller.signal })
      .then((/** @type {any} */ payload) => {
        if (controller.signal.aborted) return;
        setAvailability(payload);
        const ready = DIFFICULTIES.filter((key) => payload?.difficulties?.some((row) => row.difficulty === key && row.status === "ready"));
        setDifficulty((current) => (ready.includes(current) || !ready.length ? current : ready[0]));
      })
      .catch(() => { if (!controller.signal.aborted) setAvailability("failed"); });
    return () => { controller.abort(); };
  }, [selectedSheetId, selectedEdition]);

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
    void loadPaperSession().catch(() => undefined);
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

  const stepStage = sheet ? 3 : subject ? 2 : 1;

  return (
    <div className="paper-setup paper-017">
      <header className="paper-setup-head paper-setup-hero">
        <div className="paper-setup-hero-copy">
          <span className="paper-setup-kicker">{t("route.paperWorkspace")}</span>
          <h2 dir="auto">{t("paper.setupTitle")}</h2>
          <div className="paper-setup-progress" aria-hidden="true">
            <span className={stepStage >= 1 ? "is-on" : ""} />
            <span className={stepStage >= 2 ? "is-on" : ""} />
            <span className={stepStage >= 3 ? "is-on" : ""} />
          </div>
        </div>
        <div className="paper-setup-hero-art" aria-hidden="true">
          <PaperSetupArt />
        </div>
      </header>

      <section className={`paper-panel${subject ? " is-picked" : ""}`} aria-labelledby="paper-subject-label">
        <h3 className="paper-label" id="paper-subject-label">{t("paper.subject")}</h3>
        {subject ? (
          <div className="paper-picked">
            <span className="paper-subject-art-wrap" aria-hidden="true">
              <SubjectCardArt material={subject} className="paper-subject-art" />
            </span>
            <strong dir="auto">{subject.title}</strong>
            {groups.length > 1 && <button type="button" className="paper-change" onClick={() => { setSubjectSlug(""); setSheetId(""); }}>{t("paper.changeSheet")}</button>}
          </div>
        ) : (
          <div className="paper-sheet-list">
            {groups.map((group, index) => (
              <button key={group.slug} type="button" className="paper-sheet paper-subject-card paper-stagger" style={cssVars({ "--paper-i": Math.min(index, 8) })} onClick={() => chooseSubject(group.slug)}>
                <span className="paper-subject-art-wrap" aria-hidden="true">
                  <SubjectCardArt material={group} className="paper-subject-art" />
                </span>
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
            {subject.sheets.map((item, index) => (
              <button key={item.learningObjectId} type="button" role="radio" aria-checked={item.learningObjectId === sheetId} aria-disabled={!item.ready || undefined} disabled={!item.ready} className={`paper-sheet paper-stagger${item.ready ? "" : " is-pending"}`} style={cssVars({ "--paper-i": Math.min(index, 8) })} onClick={() => setSheetId(item.learningObjectId)}>
                <span className="paper-sheet-glyph"><Icon name="file" size={20} /></span>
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
        <div className="paper-config-stack paper-step-in">
          <div className="paper-config-grid">
            <section className="paper-panel" aria-labelledby="paper-difficulty-label">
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

            <section className="paper-panel" aria-labelledby="paper-length-label">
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
          </div>

          <ActiveStudyCustomization availability={selectedAvailability} value={customization} onChange={(value) => { setCustomization(value); setConfirmCustom(false); }} disabled={busy} />
          {confirmCustom && (
            <div className="paper-panel paper-confirm-bar">
              <p dir="auto">{t("activeStudy.replaceCustom")}</p>
              <div className="paper-confirm-actions">
                <button type="button" className="paper-ghost" onClick={() => setConfirmCustom(false)}>{t("common.cancel")}</button>
                <button type="button" className="paper-primary is-compact" onClick={() => start(true)}>{t("activeStudy.newCustom")}</button>
              </div>
            </div>
          )}
          {unavailable && <p className="paper-error" role="alert" dir="auto">{t("paper.sheetUnavailable")}</p>}
          {startError && <p className="paper-error" role="alert" dir="auto">{startError}</p>}
          <button type="button" className="paper-primary" onClick={() => start(false)} disabled={busy || !isReady(difficulty) || !validStudyCustomization(customization, selectedAvailability)}>
            <span>{busy ? t("paper.starting") : availability === "loading" ? t("paper.checking") : t("paper.start")}</span>
            <Icon name="chevron-right" size={20} className="paper-primary-chevron" />
          </button>
        </div>
      )}
    </div>
  );
}
