import "../styles/route-workspace.css";
import "../styles/study-flow.css";
import "../styles/material-library.css";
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
import { useCachedSubjectSummary, useCatalogMaterials } from "../hooks/useCatalogMaterials.js";
import { preloadCatalogDocument } from "../hooks/useCatalogDocument.js";
import { setOfflinePriorityContext } from "../offline/coordinator.js";
import { EmptyState, ErrorPanel, Page, RouteLoadingPage, Skeleton } from "../components/ui/index.jsx";
import { CatalogSheetCard } from "../components/learning/CatalogSheetCard.jsx";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { subjectCardStyle } from "../lib/subjectCards.js";
import { cssVars } from "../lib/utils.js";
import { useI18n } from "../components/I18nProvider.jsx";
import OfflineSheetAction from "../offline/OfflineSheetAction.jsx";
import { PersonalSheetsBranch } from "../components/learning/PersonalSheets.jsx";

export { PersonalSheetsPage } from "../components/learning/PersonalSheets.jsx";

function CatalogDirectoryHeader({ id, title, subtitle = "", backTo = "", backLabel = "", breadcrumb = null, artwork = null, detailVariant = "", loading = false }) {
  return (
    <header className={!backTo && !breadcrumb ? "visually-hidden" : `catalog-directory-header${detailVariant ? ` catalog-detail-header catalog-detail-header--${detailVariant}` : ""}`}>
      {backTo && <Link className="catalog-back-link" to={backTo}><Icon name="arrow-left" size={18} aria-hidden="true" /><span dir="auto">{backLabel}</span></Link>}
      {breadcrumb}
      {detailVariant ? <div className={`catalog-detail-heading${loading && !title ? " catalog-detail-heading--skeleton" : ""}`}>
        <div className="catalog-directory-title" data-p2-route-unit>
          {title ? <h1 id={id}><bdi>{title}</bdi></h1> : <>
            <h1 id={id} className="visually-hidden">{backLabel}</h1>
            <Skeleton className="catalog-header-skeleton-title" />
          </>}
          {subtitle ? <p><bdi>{subtitle}</bdi></p> : loading ? <Skeleton className="catalog-header-skeleton-sub" /> : null}
        </div>
        {artwork || (loading ? <Skeleton className="catalog-header-skeleton-art" /> : null)}
      </div> : <div className="catalog-directory-title" data-p2-route-unit><h1 id={id} className={!backTo && !breadcrumb ? "visually-hidden" : undefined} dir="auto">{title}</h1>{subtitle && <p><bdi>{subtitle}</bdi></p>}</div>}
    </header>
  );
}

function SubjectSheetsSkeleton({ count = 4, label }) {
  return (
    <section
      className="sheet-grid catalog-sheet-grid catalog-sheets-skeleton"
      data-materials-sheets-skeleton=""
      aria-busy="true"
      aria-label={label}
    >
      <span className="visually-hidden" role="status">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <article key={index} className="skeleton-card catalog-sheet-skeleton-card" aria-hidden="true">
          <div className="catalog-sheet-skeleton-card__top">
            <Skeleton className="catalog-sheet-skeleton-card__icon" />
            <div className="catalog-sheet-skeleton-card__lines">
              <Skeleton className="catalog-sheet-skeleton-card__title" />
              <Skeleton className="catalog-sheet-skeleton-card__meta" />
            </div>
          </div>
          <div className="catalog-sheet-skeleton-card__footer">
            <Skeleton className="catalog-sheet-skeleton-card__bar" />
            <Skeleton className="catalog-sheet-skeleton-card__cta" />
          </div>
        </article>
      ))}
    </section>
  );
}

export function CatalogMaterialSheets({ user = null }) {
  const { materialSlug } = useParams();
  const location = useLocation();
  const { t } = useI18n();
  const { materials, loading, error, reload } = useCatalogMaterials(user, { materialSlug });
  const material = materials.find((item) => item.slug === materialSlug) || null;
  const cachedSummary = useCachedSubjectSummary(materialSlug);
  const routeSummary = location.state?.subjectSummary?.slug === materialSlug ? location.state.subjectSummary : null;
  const headerMaterial = material || cachedSummary || routeSummary || null;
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

  const backTo = headerMaterial && hasProductRole(user, PRODUCT_ROLES.ADMINISTRATOR)
    ? materialYearPath(headerMaterial)
    : "/materials";
  const showSkeleton = loading && !material;
  const skeletonCount = Math.min(6, Math.max(4, Number(headerMaterial?.sheetCount ?? headerMaterial?.sheet_count ?? 4) || 4));
  const subtitle = material
    ? t("materials.sheetCount", { count: material.sheets.length })
    : (Number.isFinite(Number(headerMaterial?.sheetCount ?? headerMaterial?.sheet_count))
      ? t("materials.sheetCount", { count: Number(headerMaterial.sheetCount ?? headerMaterial.sheet_count) })
      : "");

  return (
    <Page width="sheets" title={headerMaterial?.title || t("route.materials")} headingHandled motionStage="content">
      <section
        className="catalog-directory catalog-sheet-directory catalog-material-detail"
        data-materials-subject-view=""
        data-subject-slug={materialSlug || ""}
        data-loading-state={showSkeleton ? "skeleton" : error ? "error" : material ? "ready" : "missing"}
        style={headerMaterial ? subjectCardStyle(headerMaterial) : undefined}
        aria-labelledby="catalog-subject-heading"
        aria-busy={showSkeleton}
      >
        <CatalogDirectoryHeader
          id="catalog-subject-heading"
          title={headerMaterial?.title || ""}
          subtitle={subtitle}
          backTo={backTo}
          backLabel={t("route.materials")}
          detailVariant="subject"
          loading={showSkeleton}
          artwork={headerMaterial ? <SubjectCardArt material={headerMaterial} className="library-hero-art" /> : null}
        />
        {showSkeleton ? (
          <SubjectSheetsSkeleton count={skeletonCount} label={t("common.loading")} />
        ) : error ? (
          <ErrorPanel message={error} onRetry={reload} />
        ) : !material ? (
          <ErrorPanel message={t("materials.notFoundText")} />
        ) : (
          <>
            {/* The student's own sheets are a branch of every subject, so the
                subject is never a dead end even before anything is published. */}
            <PersonalSheetsBranch material={material} user={user} />
            {material.sheets.length
              ? (
                <section
                  key={material.slug}
                  className="sheet-grid catalog-sheet-grid catalog-sheet-grid--reveal"
                  aria-label={t("materials.sheetsOf", { name: material.title })}
                >
                  {material.sheets.map((sheet, index) => {
                    const entry = readingFor(sheet);
                    return (
                      <div
                        key={sheet.slug}
                        style={cssVars({ "--sheet-index": index })}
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
          </>
        )}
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
      <section className="catalog-sheet-entry catalog-sheet-detail" style={subjectCardStyle(material)} aria-labelledby="catalog-sheet-heading">
        <CatalogDirectoryHeader
          id="catalog-sheet-heading"
          title={sheet.title}
          subtitle={material.title}
          backTo={`/materials/catalog/${material.slug}`}
          backLabel={material.title}
          detailVariant="sheet"
          artwork={<SubjectCardArt material={material} className="library-hero-art" />}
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
            <div key={item.edition} className="catalog-edition-offline-row" data-edition={item.edition}>
            <Link
              className="catalog-edition-option"
              to={`/materials/catalog/${material.slug}/sheets/${item.slug}/workspace`}
              state={{ ...navigationState, studyMode: "normal" }}
              onPointerEnter={() => prepareEdition(item)}
              onFocus={() => prepareEdition(item)}
            >
              <Icon name={item.edition === "lockin" ? "book-open" : "file"} size={17} />
              <span>
                <strong>{t(`materials.edition.${item.edition}`)}</strong>
                <small>
                  <bdi>{t(`materials.editionDescription.${item.edition}`)}</bdi>
                  {item.pageCount ? <>{" · "}<bdi>{t("materials.pageCount", { count: item.pageCount })}</bdi></> : ""}
                </small>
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
