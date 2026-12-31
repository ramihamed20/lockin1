import "../styles/route-workspace.css";
import "../styles/study-flow.css";
import "../styles/material-library.css";
import { memo, useMemo, useState } from "react";
import { hasProductRole } from "../lib/authz.js";
import { PRODUCT_ROLES } from "../api/contracts.js";
import { groupMaterialYears, materialYearLabel, materialYearPath } from "../lib/materialYears.js";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { learnFromOthersApi } from "../api/learnFromOthers.js";
import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { Link, useSearchParams } from "react-router-dom";
import { Icon } from "../lib/icons.jsx";
import { preloadCatalogSubject, useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { useNavigationCache } from "../hooks/navigationData.js";
import { LoadingPanel, EmptyState, ErrorPanel, Page } from "../components/ui/index.jsx";
import { CurriculumSwitch } from "../components/learning/CurriculumSwitch.jsx";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { subjectCardStyle } from "../lib/subjectCards.js";
import { useI18n } from "../components/I18nProvider.jsx";
import { canAddSubjects } from "../components/learning/AddedSubjectsSettings.jsx";

function pilotMaterialsPath(destination) {
  return `/materials?curriculum=${encodeURIComponent(destination)}`;
}

export default function Materials({ user = null }) {
  const { t, direction } = useI18n();
  const [params] = useSearchParams();
  const options = useAsyncData(
    signal => user?.id ? learnFromOthersApi.options(signal) : Promise.resolve(null), [user?.id], { cacheKey: "curriculum:options" }
  );
  const selectedCurricula = (options.data?.results ?? []).filter(
    (item) => item.sheets && (item.selected || options.data?.selected?.id === item.id)
  );
  const requestedId = params.get("curriculum");
  const destination = (requestedId
    ? selectedCurricula.find((item) => item.id === requestedId)
    : selectedCurricula[0]) || (options.data?.selected?.sheets ? options.data.selected : null);
  const showingPilot = params.has("curriculum");
  const validPilot = Boolean(destination && requestedId === destination.id);
  const university = destination
    ? [
        direction === "rtl" ? destination.program_name_ar : destination.program_name_en,
        direction === "rtl" ? destination.year_label_ar : destination.year_label_en
      ].filter(Boolean).join(" · ")
    : "";
  return <Page width="sheets" title={t("route.materials")} headingHandled>
    {showingPilot ? (
      <section className="catalog-directory catalog-sheet-directory library-index" aria-labelledby="cohort-materials-heading">
        <header className="visually-hidden"><h1 id="cohort-materials-heading" className="visually-hidden" dir="auto">{validPilot ? university : t("route.materials")}</h1></header>
        {validPilot && <CurriculumSwitch university={university} to="/materials" showingPilot />}
        {options.loading ? <LoadingPanel routePending /> : validPilot
          ? <PilotMaterials key={`${user.id}/${destination.id}`} destination={destination} />
          : <ErrorPanel message={t("pilot.unavailable")} />}
      </section>
    ) : (
      <PrimaryMaterials user={user} destination={destination} university={university} selectedCurricula={selectedCurricula} />
    )}
  </Page>;
}

function PilotMaterials({ destination }) {
  const { t } = useI18n();
  const { data, loading, error } = useAsyncData(
    signal => destination.sheets ? learnFromOthersApi.sheets(destination.id, signal) : Promise.resolve(null),
    [destination.id, destination.sheets], { cacheKey: `curriculum:sheets:${destination.id}`, freshMs: 0 }
  );
  return <>
    {destination.question_sources.length > 0 && <Link className="btn btn-soft" to={`/questions?curriculum=${destination.id}`}>{t("route.questions")}</Link>}
    {destination.sheets && (loading ? <LoadingPanel variant="sheet-library" routePending /> : error ? <ErrorPanel message={error} />
      : data.results.length ? data.results.map(subject => <section className="library-pilot" style={subjectCardStyle(subject)} key={subject.slug}>
        <h2 dir="auto">{subject.title}</h2>
        <div className="sheet-grid catalog-sheet-grid">
          {subject.sheets.map(sheet => <Link className="sheet-card catalog-sheet-card" key={sheet.id} to={`/materials/extra/${destination.id}/${sheet.id}/workspace`}>
            <Icon name="file" size={22} aria-hidden="true" /><strong dir="auto">{sheet.title}</strong>
            <span>{t(sheet.edition === "lockin" ? "materials.lockinEdition" : "materials.edition.university")}</span>
          </Link>)}
        </div>
      </section>) : <EmptyState title={t("materials.noSheetsTitle")} text={t("materials.noSheetsText")} />)}
  </>;
}

function PrimaryMaterials({ user, destination = null, university = "", selectedCurricula = [] }) {
  const { t, direction } = useI18n();
  const [params] = useSearchParams();
  const admin = hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR);
  const { materials, loading, error, reload } = useCatalogMaterials(user, { summary: true });
  const years = useMemo(() => admin ? groupMaterialYears(materials) : [], [admin, materials]);
  const selectedYear = admin ? years.find(year => year.key === params.get("year")) : undefined;
  const ar = direction === "rtl";
  const visibleMaterials = admin ? selectedYear?.materials || [] : materials;

  // A directory that has not arrived is not a directory that is empty. Telling a
  // student "you have no subjects" while the request is still in flight -- or
  // because it failed -- is how a transient error reads as lost content.
  if (loading) return <LoadingPanel variant="sheet-library" routePending />;
  if (error) return <ErrorPanel message={error} onRetry={reload} />;

  return (
    <section className="catalog-directory catalog-sheet-directory library-index" aria-labelledby="cohort-materials-heading">
      <header className={admin ? "catalog-directory-header" : "visually-hidden"}>
        {selectedYear && <Link className="catalog-back-link" to="/materials"><Icon name="arrow-left" size={18} aria-hidden="true" /><span>{ar ? "كل السنوات" : "All years"}</span></Link>}
        <div className="catalog-directory-title"><h1 id="cohort-materials-heading" className={admin ? undefined : "visually-hidden"} dir="auto">{admin ? selectedYear ? materialYearLabel(selectedYear.cohort, ar) : ar ? "اختر السنة الدراسية" : "Choose academic year" : t("route.materials")}</h1></div>
      </header>
      {!admin && <ContextualIntelligenceStrip surface="materials" limit={1} compact />}
      {!admin && selectedCurricula.length <= 1 && destination && (
        <CurriculumSwitch university={university} to={pilotMaterialsPath(destination.id)} showingPilot={false} />
      )}
      {!admin && selectedCurricula.length > 1 && (
        <div className="curriculum-switch" style={{ flexWrap: "wrap" }} aria-label={ar ? "مناهج الكليات الأخرى" : "Other colleges' curricula"}>
          <span>{ar ? "مناهج الكليات الأخرى" : "Other colleges' curricula"}</span>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.45rem" }}>
            {selectedCurricula.map((item) => {
              const label = [
                ar ? item.program_name_ar : item.program_name_en,
                ar ? item.year_label_ar : item.year_label_en
              ].filter(Boolean).join(" · ");
              return (
                <Link key={item.id} className="btn btn-soft" to={pilotMaterialsPath(item.id)}>
                  {label}
                </Link>
              );
            })}
          </div>
        </div>
      )}
      {materials.length === 0
        ? <EmptyState icon="study" title={t("materials.noCohortMaterialsTitle")} text={t("materials.noCohortMaterialsText")} />
        : (
          <section className="sheet-grid catalog-sheet-grid" data-materials-render-grid aria-label={t("materials.catalogLabel")}>
            {admin && !selectedYear ? years.map(year => <AcademicYearCard key={year.key} year={year} ar={ar} />) : visibleMaterials.map((material) => <CatalogMaterialCard key={material.slug} material={material} userId={user?.id || ""} />)}
          </section>
        )}
      {!admin && canAddSubjects(user) && <AddFirstYearSubject />}
    </section>
  );
}

function AcademicYearCard({ year, ar }) {
  const count = year.materials.length;
  return (
    <Link className="sheet-card catalog-sheet-card sheet-library-card admin-year-card" to={materialYearPath(year.materials[0])}>
      <span className="sheet-library-cover admin-year-cover" aria-hidden="true"><Icon name="book-open" size={40} /></span>
      <span className="sheet-library-body">
        <strong className="sheet-library-title" dir="auto">{materialYearLabel(year.cohort, ar)}</strong>
        <span className="sheet-library-footer">
          <span className="sheet-library-detail"><Icon name="layers" size={16} aria-hidden="true" />{new Intl.NumberFormat(ar ? "ar" : "en").format(count)} {ar ? "مقرر" : count === 1 ? "subject" : "subjects"}</span>
          <span className="sheet-library-open" aria-hidden="true">{ar ? "فتح" : "Open"}<Icon name="chevron-right" size={17} /></span>
        </span>
      </span>
    </Link>
  );
}

const CatalogMaterialCard = memo(
  /** @param {{ material: any, userId?: string }} props */
  function CatalogMaterialCard({ material, userId = "" }) {
  const { t, locale } = useI18n();
  const cache = useNavigationCache();
  const to = `/materials/catalog/${material.slug}`;
  const total = Number(material.sheetCount ?? material.sheet_count ?? material.sheets?.length ?? 0);
  const done = Number(material.completedSheets ?? material.completed_sheets ?? 0);
  const pct = Number.isFinite(material.progressPercent)
    ? Math.round(material.progressPercent)
    : (total > 0 ? Math.round((done / total) * 100) : 0);
  const count = t("materials.sheetCount", { count: total });
  const meta = material.added ? `${t("materials.addedFromFirstYear")} · ${count}` : count;
  const pctLabel = new Intl.NumberFormat(locale === "ar" ? "ar" : "en").format(pct);
  const warmSubject = () => {
    void import("./Materials.jsx");
    preloadCatalogSubject(cache, userId, material.slug);
  };
  return (
    <Link
      className="sheet-card catalog-sheet-card sheet-library-card subject-library-card--colorful"
      to={to}
      state={{ subjectSummary: { slug: material.slug, title: material.title, sheetCount: total, cohort: material.cohort } }}
      style={subjectCardStyle(material)}
      onPointerEnter={warmSubject}
      onFocus={warmSubject}
    >
      <span className="subject-library-head">
        <span className="subject-library-art-well" aria-hidden="true">
          <SubjectCardArt material={material} className="subject-library-art" />
        </span>
        <span className="sheet-library-open" aria-hidden="true"><Icon name="chevron-right" size={16} /></span>
      </span>
      <span className="sheet-library-body">
        <strong className="sheet-library-title" dir="auto">{material.title}</strong>
        <span className="sheet-library-detail"><Icon name="file" size={14} aria-hidden="true" /><span dir="auto">{meta}</span></span>
      </span>
      <span className="subject-library-progress">
        <span className="subject-library-bar" aria-hidden="true">
          <span style={{ width: `${pct > 0 ? Math.min(100, Math.max(8, pct)) : 0}%` }} />
        </span>
        <span className="subject-library-pct" dir="ltr">{pctLabel}%</span>
      </span>
    </Link>
  );
});

/** The "+" under a Second Year student's subjects: add up to two First Year subjects. */
function AddFirstYearSubject() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const eligibility = useAsyncData(signal => catalogWorkspaceApi.addedSubjects({ signal }), [], { cacheKey: "catalog:added" });
  const state = eligibility.data;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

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
      await catalogWorkspaceApi.addSubject(subject.slug);
      setConfirming("");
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

