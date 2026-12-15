import "../styles/route-workspace.css";
import "../styles/study-flow.css";
import "../styles/material-details.css";
import { useEffect } from "react";
import { hasProductRole } from "../lib/authz.js";
import { PRODUCT_ROLES } from "../api/contracts.js";
import { materialYearPath } from "../lib/materialYears.js";
import { ContextualIntelligenceStrip } from "../components/intelligence/ContextualIntelligenceStrip.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { progressApi } from "../api/progress.js";
import { Link, useLocation, useParams } from "react-router-dom";
import { Icon } from "../lib/icons.jsx";
import { rememberLastOpenedCatalogSheet, resolveSheetEdition } from "../lib/materialCatalog.js";
import { useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { preloadCatalogDocument } from "../hooks/useCatalogDocument.js";
import { setOfflinePriorityContext } from "../offline/coordinator.js";
import { LoadingPanel, EmptyState, ErrorPanel, Page, RouteLoadingPage } from "../components/ui/index.jsx";
import { CatalogSheetCard } from "../components/learning/CatalogSheetCard.jsx";
import { SubjectBanner } from "../components/learning/SubjectBanner.jsx";
import { sheetCoverTone } from "../lib/sheetPresentation.js";
import { useI18n } from "../components/I18nProvider.jsx";
import OfflineSheetAction from "../offline/OfflineSheetAction.jsx";
import { PersonalSheetsBranch } from "../components/learning/PersonalSheets.jsx";

export { PersonalSheetsPage } from "../components/learning/PersonalSheets.jsx";

function CatalogDirectoryHeader({ id, title, subtitle = "", backTo = "", backLabel = "", breadcrumb = null, artwork = null, detailVariant = "" }) {
  return (
    <header className={!backTo && !breadcrumb ? "visually-hidden" : `catalog-directory-header${detailVariant ? ` catalog-detail-header catalog-detail-header--${detailVariant}` : ""}`}>
      {backTo && <Link className="catalog-back-link" to={backTo}><Icon name="arrow-left" size={18} aria-hidden="true" /><span dir="auto">{backLabel}</span></Link>}
      {breadcrumb}
      {detailVariant ? <div className="catalog-detail-heading">
        <div className="catalog-directory-title" data-p2-route-unit><h1 id={id} dir="auto">{title}</h1>{subtitle && <p dir="auto">{subtitle}</p>}</div>
        {artwork}
      </div> : <div className="catalog-directory-title" data-p2-route-unit><h1 id={id} className={!backTo && !breadcrumb ? "visually-hidden" : undefined} dir="auto">{title}</h1>{subtitle && <p dir="auto">{subtitle}</p>}</div>}
    </header>
  );
}

export function CatalogMaterialSheets({ user = null }) {
  const { materialSlug } = useParams();
  const { t } = useI18n();
  const { materials, loading, error, reload } = useCatalogMaterials(user, { materialSlug });
  const material = materials.find((item) => item.slug === materialSlug) || null;
  const recentStudy = useAsyncData(signal => progressApi.recentCatalogStudy({ signal }), [user?.id], { cacheKey: "progress:recent" });
  const history = Array.isArray(recentStudy.data?.results) ? recentStudy.data.results : [];
  const readingFor = sheet => history.find(entry => entry.material_slug === materialSlug && (entry.sheet_slug === sheet.slug || sheet.editions?.some(edition => edition.slug === entry.sheet_slug)));

  useEffect(() => {
    if (user?.id && materialSlug) {
      setOfflinePriorityContext(user.id, { activeMaterialSlug: materialSlug });
    }
  }, [user?.id, materialSlug]);

  const prepareSheetHover = (sheet) => {
    if (!material || !sheet) return;
    const primaryEdition = sheet.editions?.[0] || sheet;
    if (primaryEdition?.deliverable === false) return;
    void import("./CatalogFocusWorkspace.jsx");
    void preloadCatalogDocument(material.slug, primaryEdition.slug || sheet.slug, "", user?.id || "", { prepareReader: true });
  };

  if (loading) return <LoadingPanel variant="sheet-library" routePending />;
  if (error) return <Page width="reading" title={t("materials.notFoundTitle")}><ErrorPanel message={error} onRetry={reload} /></Page>;
  if (!material) return <Page width="reading" title={t("materials.notFoundTitle")}><ErrorPanel message={t("materials.notFoundText")} /></Page>;

  return (
    <Page width="sheets" title={material.title} headingHandled motionStage="content">
      <section className="catalog-directory catalog-sheet-directory catalog-material-detail" aria-labelledby="catalog-subject-heading">
        <CatalogDirectoryHeader
          id="catalog-subject-heading"
          title={material.title}
          subtitle={t("materials.sheetCount", { count: material.sheets.length })}
          backTo={hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR) ? materialYearPath(material) : "/materials"}
          backLabel={t("route.materials")}

          detailVariant="subject"
          artwork={<div className="sheet-library-cover subject-banner catalog-detail-art" data-tone={sheetCoverTone(material)} aria-hidden="true">
            <SubjectBanner material={material} variant="cover" />
          </div>}
        />
        {/* The student's own sheets are a branch of every subject, so the
            subject is never a dead end even before anything is published. */}
        <PersonalSheetsBranch material={material} user={user} />
        <h2 className="catalog-detail-section-title">{t("materials.sheetsOf", { name: material.title })}</h2>
        {material.sheets.length
          ? (
            <section className="sheet-grid catalog-sheet-grid" aria-label={t("materials.sheetsOf", { name: material.title })}>
              {material.sheets.map((sheet) => {
                const entry = readingFor(sheet);
                return (
                  <div
                    className="sheet-library-card-slot"
                    key={sheet.slug}
                    onPointerEnter={() => prepareSheetHover(sheet)}
                    onFocus={() => prepareSheetHover(sheet)}
                  >
                    <CatalogSheetCard material={material} sheet={sheet} readingEntry={entry ? { currentPage: entry.current_page, pageCount: entry.page_count } : null} to={`/materials/catalog/${material.slug}/sheets/${sheet.slug}`} />
                  </div>
                );
              })}
            </section>
          )
          : <div className="catalog-detail-empty"><EmptyState icon="study" title={t("materials.noSheetsTitle")} text={t("materials.noSheetsText")} /></div>}
      </section>
    </Page>
  );
}

export function CatalogSheetStudy({ user = null }) {
  const { materialSlug, sheetSlug } = useParams();
  const location = useLocation();
  const { t, locale } = useI18n();
  const { materials, loading, error, reload } = useCatalogMaterials(user, { materialSlug });
  const material = materials.find((item) => item.slug === materialSlug) || null;
  const { sheet, edition, editions } = resolveSheetEdition(material, sheetSlug);

  useEffect(() => {
    if (edition?.deliverable !== false) rememberLastOpenedCatalogSheet(materialSlug, sheetSlug, { material, sheet }, user?.id);
  }, [materialSlug, edition?.deliverable, sheetSlug, material, sheet, user?.id]);

  useEffect(() => {
    if (!material || !editions.length) return;
    // Focus is the primary action from this page. Warm its route and each
    // available edition's protected-document resolution while the student is
    // reading the choices, and prepare the primary edition in the single slot.
    void import("./CatalogFocusWorkspace.jsx");
    editions.forEach((item, index) => {
      void preloadCatalogDocument(material.slug, item.slug, "", user?.id || "", { prepareReader: index === 0 });
    });
  }, [editions, material, user?.id]);

  if (loading) return <RouteLoadingPage />;
  if (error) return <Page width="reading" title={t("materials.sheetNotFoundTitle")}><ErrorPanel message={error} onRetry={reload} /></Page>;
  if (!material || !sheet || !edition) return <Page width="reading" title={t("materials.sheetNotFoundTitle")}><ErrorPanel message={t("materials.sheetNotFoundText")} /></Page>;
  if (edition.deliverable === false) return <Page width="reading" title={sheet.title}><ErrorPanel message={t("materials.sheetNotFoundText")} /></Page>;

  const navigationState = { returnTo: location.pathname, scrollY: window.scrollY };

  return (
    <Page width="reading" title={sheet.title} headingHandled motionStage="route">
      <section className="catalog-sheet-entry catalog-sheet-detail" aria-labelledby="catalog-sheet-heading">
        <CatalogDirectoryHeader
          id="catalog-sheet-heading"
          title={sheet.title}
          subtitle={material.title}
          backTo={`/materials/catalog/${material.slug}`}
          backLabel={material.title}
          detailVariant="sheet"
          artwork={<div className="catalog-detail-file" data-tone={sheetCoverTone(material)} aria-hidden="true">
            <Icon name="file" size={29} />
          </div>}
          breadcrumb={<nav className="catalog-sheet-breadcrumb" aria-label={t("materials.breadcrumbs")}><Link to={hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR) ? materialYearPath(material) : "/materials"}>{t("route.materials")}</Link><Icon name="chevron-right" size={14} aria-hidden="true" /><Link to={`/materials/catalog/${material.slug}`} dir="auto">{material.title}</Link><Icon name="chevron-right" size={14} aria-hidden="true" /><span dir="auto" aria-current="page">{sheet.title}</span></nav>}
        />
        <SheetEditionChooser material={material} editions={editions} navigationState={navigationState} userId={user?.id || ""} />
        <ContextualIntelligenceStrip surface="sheet_detail" sheetId={sheet.learningObjectId || ""} limit={1} compact />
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

/** Each available edition opens its Focus Workspace directly. */
function SheetEditionChooser({ material, editions, navigationState, userId }) {
  const { t } = useI18n();
  if (!editions.length) return null;
  const prepareEdition = (item) => {
    void import("./CatalogFocusWorkspace.jsx");
    void preloadCatalogDocument(material.slug, item.slug, "", userId, { prepareReader: true });
  };
  return (
    <section className={`catalog-edition-chooser ${editions.length > 1 ? "has-choice" : "is-single"}`} aria-label={t("materials.editionLabel")}>
      {/* "Choose" is only printed when there is a choice to make. */}
      {editions.length > 1 && <div className="catalog-sheet-section-heading"><h2>{t("materials.editionLabel")}</h2></div>}
      <div className="catalog-edition-options" role="group">
        {editions.map((item) => {
          return (
            <div key={item.edition} className="catalog-edition-offline-row">
            <Link
              className="catalog-edition-option"
              to={`/materials/catalog/${material.slug}/sheets/${item.slug}/workspace`}
              state={{ ...navigationState, studyMode: "normal" }}
              onPointerEnter={() => prepareEdition(item)}
              onFocus={() => prepareEdition(item)}
            >
              <Icon name={item.edition === "lockin" ? "lock" : "file"} size={17} />
              <span>
                <strong>{t(`materials.edition.${item.edition}`)}</strong>
                <small>{t(`materials.editionDescription.${item.edition}`)}{item.pageCount ? ` · ${t("materials.pageCount", { count: item.pageCount })}` : ""}</small>
              </span>
              <span className="catalog-edition-open"><Icon name="book-open" size={17} aria-hidden="true" /><span>{t("common.open")}</span></span>
            </Link>
            <OfflineSheetAction userId={userId} materialSlug={material.slug} sheetSlug={item.slug} edition={item.edition} />
            </div>
          );
        })}
      </div>
    </section>
  );
}
