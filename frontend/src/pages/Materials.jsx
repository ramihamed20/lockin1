import "../styles/route-workspace.css";
import "../styles/study-flow.css";
import { useEffect, useState } from "react";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { progressApi } from "../api/progress.js";
import { learnFromOthersApi } from "../api/learnFromOthers.js";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { Icon } from "../lib/icons.jsx";
import { rememberLastOpenedCatalogSheet, resolveSheetEdition } from "../lib/materialCatalog.js";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { preloadCatalogDocument } from "../hooks/useCatalogDocument.js";
import { LoadingPanel, EmptyState, ErrorPanel, Page, RouteLoadingPage } from "../components/ui/index.jsx";
import { CatalogSheetCard } from "../components/learning/CatalogSheetCard.jsx";
import { CurriculumSwitch } from "../components/learning/CurriculumSwitch.jsx";
import { SubjectBanner } from "../components/learning/SubjectBanner.jsx";
import { sheetCoverTone } from "../lib/sheetPresentation.js";
import { useI18n } from "../components/I18nProvider.jsx";
import OfflineSheetAction from "../offline/OfflineSheetAction.jsx";
import { PersonalSheetsBranch } from "../components/learning/PersonalSheets.jsx";
import { canAddSubjects } from "../components/learning/AddedSubjectsSettings.jsx";
import { SmartSheetProgressBar } from "../components/learning/SmartSheetProgressBar.jsx";
import { useSmartSheetOpen } from "../hooks/useSmartSheetOpen.js";
import { useMaterialTransition } from "../hooks/useMaterialTransition.js";
import { useOriginNavigate } from "../lib/originTransition.js";
import { getAdaptivePolicy } from "../lib/adaptivePerformance.js";
import { buildSheetKey } from "../offline/smartSheetLoader.js";

export { PersonalSheetsPage } from "../components/learning/PersonalSheets.jsx";

function pilotMaterialsPath(destination) {
  return `/materials?curriculum=${encodeURIComponent(destination)}`;
}

export default function Materials({ user = null }) {
  const { t, direction } = useI18n();
  const [params] = useSearchParams();
  const options = useAsyncData(
    signal => user?.id ? learnFromOthersApi.options(signal) : Promise.resolve(null), [user?.id]
  );
  const destination = options.data?.selected?.sheets ? options.data.selected : null;
  const showingPilot = params.has("curriculum");
  const validPilot = destination && params.get("curriculum") === destination.id;
  const university = direction === "rtl" ? destination?.program_name_ar : destination?.program_name_en;
  return <Page width="sheets" title={t("route.materials")} headingHandled>
    {showingPilot ? (
      <section className="catalog-directory catalog-sheet-directory" aria-labelledby="cohort-materials-heading">
        <CatalogDirectoryHeader id="cohort-materials-heading" title={validPilot ? university : t("route.materials")} />
        {validPilot && <CurriculumSwitch university={university} to="/materials" showingPilot />}
        {options.loading ? <LoadingPanel /> : validPilot
          ? <PilotMaterials key={`${user.id}/${destination.id}`} destination={destination} />
          : <ErrorPanel message={t("pilot.unavailable")} />}
      </section>
    ) : (
      <PrimaryMaterials user={user} destination={destination} university={university} />
    )}
  </Page>;
}

function PilotMaterials({ destination }) {
  const { t } = useI18n();
  const { data, loading, error } = useAsyncData(
    signal => destination.sheets ? learnFromOthersApi.sheets(destination.id, signal) : Promise.resolve(null),
    [destination.id, destination.sheets]
  );
  return <>
    {destination.question_sources.length > 0 && <Link className="btn btn-soft" to={`/questions?curriculum=${destination.id}`}>{t("route.questions")}</Link>}
    {destination.sheets && (loading ? <LoadingPanel variant="sheet-library" /> : error ? <ErrorPanel message={error} />
      : data.results.length ? data.results.map(subject => <section key={subject.slug}>
        <h2 dir="auto">{subject.title}</h2>
        <div className="sheet-grid catalog-sheet-grid">
          {subject.sheets.map(sheet => <Link className="sheet-card catalog-sheet-card" key={sheet.id} to={`/materials/extra/${destination.id}/${sheet.id}/workspace`}>
            <strong dir="auto">{sheet.title}</strong>
            <span>{t(sheet.edition === "lockin" ? "materials.lockinEdition" : "materials.edition.university")}</span>
          </Link>)}
        </div>
      </section>) : <EmptyState title={t("materials.noSheetsTitle")} text={t("materials.noSheetsText")} />)}
  </>;
}

function PrimaryMaterials({ user, destination = null, university = "" }) {
  const { t } = useI18n();
  const { materials, loading, error, reload, refresh } = useCatalogMaterials(user);

  // A directory that has not arrived is not a directory that is empty. Telling a
  // student "you have no subjects" while the request is still in flight -- or
  // because it failed -- is how a transient error reads as lost content.
  if (loading) return <LoadingPanel variant="sheet-library" routePending />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <section className="catalog-directory catalog-sheet-directory" aria-labelledby="cohort-materials-heading">
      <CatalogDirectoryHeader id="cohort-materials-heading" title={t("route.materials")} />
      {destination && <CurriculumSwitch university={university} to={pilotMaterialsPath(destination.id)} showingPilot={false} />}
      {materials.length === 0
        ? <EmptyState icon="study" title={t("materials.noCohortMaterialsTitle")} text={t("materials.noCohortMaterialsText")} />
        : (
          <section className="sheet-grid catalog-sheet-grid" aria-label={t("materials.catalogLabel")}>
            {materials.map((material) => <CatalogMaterialCard key={material.slug} material={material} />)}
          </section>
        )}
      {canAddSubjects(user) && <AddFirstYearSubject onChange={refresh} />}
    </section>
  );
}

function CatalogMaterialCard({ material }) {
  const { t } = useI18n();
  const to = `/materials/catalog/${material.slug}`;
  const materialTransition = useMaterialTransition(material.slug, to);
  const originClick = useOriginNavigate();
  const handleClick = (event) => {
    materialTransition(event);
    if (!event.defaultPrevented) originClick(to)(event);
  };
  const count = t("materials.sheetCount", { count: material.sheets.length });
  const meta = material.added ? `${t("materials.addedFromFirstYear")} · ${count}` : count;
  return (
    <Link className="sheet-card catalog-sheet-card sheet-library-card" to={to} onClick={handleClick}>
      <span className="sheet-library-cover subject-banner" data-tone={sheetCoverTone(material)} aria-hidden="true">
        <SubjectBanner material={material} />
      </span>
      <span className="sheet-library-body">
        <strong className="sheet-library-title" dir="auto" data-material-transition-title={material.slug}>{material.title}</strong>
        <span className="sheet-library-footer">
          <span className="sheet-library-detail"><Icon name="layers" size={16} aria-hidden="true" /><span dir="auto">{meta}</span></span>
          <span className="sheet-library-open" aria-hidden="true"><span>{t("materials.openMaterial")}</span><Icon name="chevron-right" size={17} /></span>
        </span>
      </span>
    </Link>
  );
}

/** The "+" under a Second Year student's subjects: add up to two First Year subjects. */
function AddFirstYearSubject({ onChange }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    catalogWorkspaceApi.addedSubjects()
      .then((payload) => { if (active) setState(payload); })
      .catch(() => { if (active) setState(null); });
    return () => { active = false; };
  }, []);

  const [confirming, setConfirming] = useState("");

  // Choices are final, so once both are chosen the "+" goes away. A change is
  // a request from Settings.
  if (!state?.eligible || !state.available?.length || state.added.length >= state.limit) return null;

  const addedCount = state.added.length;

  async function add(subject) {
    // The first tap asks; the second commits, since a choice cannot be undone here.
    if (confirming !== subject.slug) {
      setConfirming(subject.slug);
      return;
    }
    setBusy(subject.slug);
    setError("");
    try {
      setState(await catalogWorkspaceApi.addSubject(subject.slug));
      setConfirming("");
      onChange();
    } catch {
      setError(t("materials.addSubjectFailed"));
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="catalog-add-subject" aria-label={t("materials.addSubject")}>
      <button type="button" className="catalog-add-subject__toggle" aria-expanded={open} aria-controls="catalog-add-subject-panel" onClick={() => setOpen((value) => !value)}>
        <span className="catalog-add-subject__icon" aria-hidden="true"><Icon name={open ? "x" : "plus"} size={20} /></span>
        <span className="catalog-add-subject__copy">
          <strong dir="auto">{t("materials.addSubject")}</strong>
          <small dir="auto">{t("materials.addSubjectCount", { count: addedCount, limit: state.limit })}</small>
        </span>
      </button>
      {open && (
        <div id="catalog-add-subject-panel" className="catalog-add-subject__panel">
          <p dir="auto" className="catalog-add-subject__hint">{t("materials.addSubjectHint", { limit: state.limit })}</p>
          <ul className="catalog-add-subject__list">
            {state.available.map((subject) => {
              if (subject.added) {
                return (
                  <li key={subject.slug} className="is-added">
                    <span dir="auto">{subject.title}</span>
                    <span className="catalog-add-subject__added"><Icon name="check" size={16} aria-hidden="true" />{t("materials.addedSubject")}</span>
                  </li>
                );
              }
              const asking = confirming === subject.slug;
              const label = asking ? t("materials.confirmAddSubject") : t("materials.addSubjectAction");
              return (
                <li key={subject.slug}>
                  <span dir="auto">{subject.title}</span>
                  <button type="button" className={asking ? "btn btn-primary compact" : "btn btn-soft compact"} disabled={Boolean(busy)} aria-busy={busy === subject.slug} aria-label={`${label} ${subject.title}`} onClick={() => add(subject)}>
                    <Icon name={asking ? "check" : "plus"} size={16} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p dir="auto" className="catalog-add-subject__hint">{t("materials.addSubjectFinal")} <Link to="/settings?section=subjects">{t("materials.changeSubjectsLink")}</Link></p>
          {error && <p role="alert" className="catalog-add-subject__error" dir="auto">{error}</p>}
        </div>
      )}
    </section>
  );
}

function CatalogDirectoryHeader({ id, title, subtitle = "", backTo = "", backLabel = "", breadcrumb = null, onBackClick = undefined, materialSlug = undefined }) {
  return (
    <header className={!backTo && !breadcrumb ? "visually-hidden" : "catalog-directory-header"}>
      {backTo && <Link className="catalog-back-link" to={backTo} onClick={onBackClick}><Icon name="arrow-left" size={18} aria-hidden="true" /><span dir="auto">{backLabel}</span></Link>}
      {breadcrumb}
      <div className="catalog-directory-title" data-p2-route-unit data-motion-exit><h1 id={id} className={!backTo && !breadcrumb ? "visually-hidden" : undefined} dir="auto" data-material-transition-title={materialSlug}>{title}</h1>{subtitle && <p dir="auto">{subtitle}</p>}</div>
    </header>
  );
}

export function CatalogMaterialSheets({ user = null }) {
  const { materialSlug } = useParams();
  const { t } = useI18n();
  const backTransition = useMaterialTransition(materialSlug || "", "/materials");
  const { materials, loading, error, reload } = useCatalogMaterials(user);
  const material = materials.find((item) => item.slug === materialSlug) || null;
  const recentStudy = useAsyncData(signal => progressApi.recentCatalogStudy({ signal }), [user?.id], { cacheKey: `dashboard-recent:${user?.id || ""}` });
  const history = Array.isArray(recentStudy.data?.results) ? recentStudy.data.results : [];
  const readingFor = sheet => history.find(entry => entry.material_slug === materialSlug && (entry.sheet_slug === sheet.slug || sheet.editions?.some(edition => edition.slug === entry.sheet_slug)));


  if (loading) return <LoadingPanel variant="sheet-library" routePending />;
  if (error) return <Page width="reading" title={t("materials.notFoundTitle")}><ErrorPanel message={error} onRetry={reload} /></Page>;
  if (!material) return <Page width="reading" title={t("materials.notFoundTitle")}><ErrorPanel message={t("materials.notFoundText")} /></Page>;

  return (
    <Page width="sheets" title={material.title} headingHandled motionStage="content">
      <section className="catalog-directory catalog-sheet-directory" aria-labelledby="catalog-subject-heading">
        <CatalogDirectoryHeader id="catalog-subject-heading" title={material.title} backTo="/materials" backLabel={t("route.materials")} onBackClick={backTransition} materialSlug={material.slug} />
        {/* The student's own sheets are a branch of every subject, so the
            subject is never a dead end even before anything is published. */}
        <PersonalSheetsBranch material={material} user={user} />
        {material.sheets.length
          ? (
            <section className="sheet-grid catalog-sheet-grid" aria-label={t("materials.sheetsOf", { name: material.title })}>
              {material.sheets.map((sheet) => {
                const entry = readingFor(sheet);
                return <CatalogSheetCard key={sheet.slug} material={material} sheet={sheet} readingEntry={entry ? { currentPage: entry.current_page, pageCount: entry.page_count } : null} to={`/materials/catalog/${material.slug}/sheets/${sheet.slug}`} />;
              })}
            </section>
          )
          : <EmptyState icon="study" title={t("materials.noSheetsTitle")} text={t("materials.noSheetsText")} />}
      </section>
    </Page>
  );
}

export function CatalogSheetStudy({ user = null }) {
  const { materialSlug, sheetSlug } = useParams();
  const location = useLocation();
  const { t, locale } = useI18n();
  const { materials, loading, error, reload } = useCatalogMaterials(user);
  const material = materials.find((item) => item.slug === materialSlug) || null;
  const { sheet, edition, editions } = resolveSheetEdition(material, sheetSlug);

  useEffect(() => {
    if (edition?.deliverable !== false) rememberLastOpenedCatalogSheet(materialSlug, sheetSlug, { material, sheet }, user?.id);
  }, [materialSlug, edition?.deliverable, sheetSlug, material, sheet, user?.id]);

  useEffect(() => {
    if (!material || !editions.length) return;
    const policy = getAdaptivePolicy();
    if (!policy.allowRoutePrefetch) return;
    // Focus is the primary action from this page. Warm its route and each
    // available edition's protected-document resolution while the student is
    // reading the choices, so Open does not begin from two cold loads.
    void import("./CatalogFocusWorkspace.jsx");
    editions.forEach((item) => { void preloadCatalogDocument(material.slug, item.slug, "", user?.id || ""); });
  }, [editions, material, user?.id]);

  if (loading) return <RouteLoadingPage />;
  if (error) return <Page width="reading" title={t("materials.sheetNotFoundTitle")}><ErrorPanel message={error} onRetry={reload} /></Page>;
  if (!material || !sheet || !edition) return <Page width="reading" title={t("materials.sheetNotFoundTitle")}><ErrorPanel message={t("materials.sheetNotFoundText")} /></Page>;
  if (edition.deliverable === false) return <Page width="reading" title={sheet.title}><ErrorPanel message={t("materials.sheetNotFoundText")} /></Page>;

  const navigationState = { returnTo: location.pathname, scrollY: window.scrollY };

  return (
    <Page width="reading" title={sheet.title} headingHandled motionStage="route">
      <section className="catalog-sheet-entry" aria-labelledby="catalog-sheet-heading">
        <CatalogDirectoryHeader
          id="catalog-sheet-heading"
          title={sheet.title}
          subtitle={material.title}
          backTo={`/materials/catalog/${material.slug}`}
          backLabel={material.title}
          breadcrumb={<nav className="catalog-sheet-breadcrumb" aria-label={t("materials.breadcrumbs")}><Link to="/materials">{t("route.materials")}</Link><Icon name="chevron-right" size={14} aria-hidden="true" /><Link to={`/materials/catalog/${material.slug}`} dir="auto">{material.title}</Link><Icon name="chevron-right" size={14} aria-hidden="true" /><span dir="auto" aria-current="page">{sheet.title}</span></nav>}
        />
        <SheetEditionChooser material={material} editions={editions} navigationState={navigationState} userId={user?.id || ""} />
        {sheet.writtenQuestions && <div className="catalog-action-list">
          <Link className="catalog-action-row" to={`/questions/categories/written?${new URLSearchParams({ subject: sheet.writtenQuestions.subjectId, sheet: sheet.learningObjectId })}`}>
            <span className="catalog-action-icon"><Icon name="file-question" size={20} aria-hidden="true" /></span>
            <span><strong>{locale === "ar" ? "الأسئلة الكتابية" : "Written Questions"}</strong>
              <small>{t("questions.questionCount", { count: sheet.writtenQuestions.count })}</small></span>
            <Icon name="chevron-right" size={18} aria-hidden="true" />
          </Link>
        </div>}
        {edition.summaryPdf?.viewUrl && <section className="catalog-sheet-section" aria-labelledby="catalog-resources-heading">
          <div className="catalog-sheet-section-heading"><h2 id="catalog-resources-heading">{t("materials.resourcesSection")}</h2></div>
          <div className="catalog-action-list"><Link className="catalog-action-row" to={`/materials/catalog/${material.slug}/sheets/${edition.slug}/summary`}><span className="catalog-action-icon"><Icon name="file" size={20} /></span><span><strong>{t("materials.sheetSummary")}</strong><small>{t("materials.summaryDescription")}</small></span><Icon name="chevron-right" size={18} aria-hidden="true" /></Link></div>
        </section>}
      </section>
    </Page>
  );
}

/** Each available edition opens its Focus Workspace directly via Smart Sheet Loading. */
function SheetEditionChooser({ material, editions, navigationState, userId }) {
  const { t } = useI18n();
  const { openSheet, cancelSheet, openWithoutSaving, snapshotFor, isCached } = useSmartSheetOpen(userId);
  if (!editions.length) return null;
  return (
    <section className={`catalog-edition-chooser ${editions.length > 1 ? "has-choice" : "is-single"}`} aria-label={t("materials.editionLabel")}>
      {/* "Choose" is only printed when there is a choice to make. */}
      {editions.length > 1 && <div className="catalog-sheet-section-heading"><h2>{t("materials.editionLabel")}</h2></div>}
      <div className="catalog-edition-options" role="group">
        {editions.map((item) => {
          const to = `/materials/catalog/${material.slug}/sheets/${item.slug}/workspace`;
          const routeState = { ...navigationState, studyMode: "normal" };
          const descriptor = {
            materialSlug: material.slug,
            sheetSlug: item.slug,
            edition: item.edition
          };
          const sheetKey = buildSheetKey(descriptor);
          const snapshot = snapshotFor(descriptor);
          const cached = isCached(descriptor);
          const triggerOpen = (triggerEl = null) => void openSheet({
            to,
            state: routeState,
            materialSlug: material.slug,
            sheetSlug: item.slug,
            edition: item.edition,
            title: item.title || t(`materials.edition.${item.edition}`),
            triggerEl
          });
          return (
            <div key={item.edition} className="smart-sheet-card-wrap">
              <div className="catalog-edition-offline-row">
                <Link
                  className="catalog-edition-option"
                  to={to}
                  state={routeState}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    event.preventDefault();
                    triggerOpen(event.currentTarget);
                  }}
                >
                  <Icon name={item.edition === "lockin" ? "lock" : "file"} size={17} />
                  <span>
                    <strong>
                      {t(`materials.edition.${item.edition}`)}
                      {cached && <span className="smart-sheet-cached-badge">{t("smartSheet.cachedBadge")}</span>}
                    </strong>
                    <small>{t(`materials.editionDescription.${item.edition}`)}{item.pageCount ? ` · ${t("materials.pageCount", { count: item.pageCount })}` : ""}</small>
                  </span>
                  <span className="catalog-edition-open">{t("common.open")}</span>
                </Link>
                <OfflineSheetAction userId={userId} materialSlug={material.slug} sheetSlug={item.slug} edition={item.edition} />
              </div>
              <SmartSheetProgressBar
                snapshot={snapshot}
                onCancel={() => cancelSheet(sheetKey)}
                onRetry={triggerOpen}
                onStreamFallback={() => openWithoutSaving(to, routeState, sheetKey)}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
