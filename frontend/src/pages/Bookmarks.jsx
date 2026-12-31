import "../styles/route-workspace.css";
import "./bookmarks.css";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { progressApi } from "../api/progress.js";
import { Icon } from "../lib/icons.jsx";
import { useAsyncData } from "../hooks/useAsyncData.js";
import { ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { ConfirmDialog } from "../components/shared/ConfirmDialog.jsx";
import { PaginationControls } from "../components/learning/PaginationControls.jsx";
import { ProgressHeroArt } from "../components/learning/ProgressArt.jsx";
import { SubjectCardArt } from "../components/learning/SubjectCardArt.jsx";
import { subjectCardStyle } from "../lib/subjectCards.js";
import { formatNumber } from "../lib/i18n.js";
import { useI18n } from "../components/I18nProvider.jsx";

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function normalizeBookmark(item, t) {
  const learningObject = item.learning_object;
  const version = learningObject?.version;
  const catalogBookmark = Boolean(item.catalog_sheet_slug);
  const pos = item.position && typeof item.position === "object" ? item.position : {};

  const savedPage = parsePositiveInt(pos.page ?? pos.page_number ?? pos.pageNumber);
  const savedQuestion = parsePositiveInt(pos.question ?? pos.question_number ?? pos.questionNumber ?? pos.question_index);
  const rawType = String(pos.content_type || pos.type || version?.content_type || "").toLowerCase();

  let contentType = "material";
  if (savedQuestion || /question|quiz|mcq|exam/.test(rawType)) contentType = "question";
  else if (catalogBookmark || /sheet|pdf/.test(rawType)) contentType = "sheet";

  const title = catalogBookmark
    ? item.catalog_sheet_title
    : version?.title || pos.title || t("bookmarks.fallbackTitle");

  const subjectTitle = catalogBookmark
    ? item.catalog_material_title
    : pos.subject_title || pos.subject || version?.subject_title || version?.subject || "";

  const subjectSlug = catalogBookmark
    ? item.catalog_material_slug
    : pos.subject_slug || subjectTitle;

  const metaParts = [];
  if (subjectTitle) metaParts.push(subjectTitle);
  else if (!catalogBookmark) metaParts.push(version?.summary || t("bookmarks.fallbackMeta", { type: version?.content_type || t("bookmarks.fallbackType") }));

  if (savedPage) metaParts.push(t("common.pageNumber", { page: formatNumber(savedPage) }));
  if (savedQuestion) metaParts.push(t("bookmarks.questionNumber", { number: formatNumber(savedQuestion) }));

  let openPath = null;
  if (catalogBookmark) {
    const query = new URLSearchParams();
    if (savedPage) query.set("page", String(savedPage));
    if (savedQuestion) query.set("question", String(savedQuestion));
    const qs = query.toString();
    openPath = `/materials/catalog/${item.catalog_material_slug}/sheets/${item.catalog_sheet_slug}/workspace${qs ? `?${qs}` : ""}`;
  } else if (typeof pos.path === "string" && pos.path.startsWith("/")) {
    openPath = pos.path;
  } else if (pos.quiz_id) {
    openPath = `/questions/quizzes/${pos.quiz_id}${savedQuestion ? `?question=${savedQuestion}` : ""}`;
  } else if (pos.attempt_id) {
    openPath = `/questions/attempts/${pos.attempt_id}`;
  }

  return {
    raw: item,
    id: item.id,
    title,
    subjectTitle,
    subjectKey: subjectTitle || t("bookmarks.fallbackType"),
    material: { slug: subjectSlug, title: subjectTitle || title },
    contentType,
    savedPage,
    savedQuestion,
    meta: metaParts.join(" · "),
    openPath,
    searchText: `${title} ${subjectTitle} ${metaParts.join(" ")}`.toLowerCase(),
  };
}

function FilledBookmarkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M6.5 3h11A1.5 1.5 0 0 1 19 4.5v16.1a.6.6 0 0 1-.94.5L12 16.95 5.94 21.1a.6.6 0 0 1-.94-.5V4.5A1.5 1.5 0 0 1 6.5 3Z" />
    </svg>
  );
}

export default function Bookmarks() {
  const { t } = useI18n();
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [subjectFilter, setSubjectFilter] = useState("");
  const bookmarks = useAsyncData(signal => progressApi.listBookmarks({ page, signal }), [page], { cacheKey: `bookmarks:${page}` });
  const [confirmItem, setConfirmItem] = useState(null);
  const [mutationError, setMutationError] = useState(null);
  const [removing, setRemoving] = useState(false);

  const normalized = useMemo(
    () => (bookmarks.data?.results || []).map((item) => normalizeBookmark(item, t)),
    [bookmarks.data?.results, t]
  );

  const subjects = useMemo(() => {
    const unique = new Set();
    for (const item of normalized) {
      if (item.subjectTitle) unique.add(item.subjectTitle);
    }
    return [...unique].sort((a, b) => a.localeCompare(b));
  }, [normalized]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return normalized.filter((item) => {
      if (typeFilter !== "all" && item.contentType !== typeFilter) return false;
      if (subjectFilter && item.subjectTitle !== subjectFilter) return false;
      if (q && !item.searchText.includes(q)) return false;
      return true;
    });
  }, [normalized, query, typeFilter, subjectFilter]);

  const hasActiveFilters = Boolean(query.trim() || typeFilter !== "all" || subjectFilter);
  const totalCount = bookmarks.data?.count ?? normalized.length;

  async function removeBookmark(item) {
    const learningObjectId = item?.learning_object?.id;
    const materialSlug = item?.catalog_material_slug;
    const sheetSlug = item?.catalog_sheet_slug;
    if (!learningObjectId && (!materialSlug || !sheetSlug)) return;
    setRemoving(true);
    setMutationError(null);
    try {
      if (learningObjectId) await progressApi.removeBookmark(learningObjectId);
      else await progressApi.removeCatalogBookmark(materialSlug, sheetSlug);
      setConfirmItem(null);
      bookmarks.reload();
    } catch (requestError) {
      setMutationError(requestError);
    } finally {
      setRemoving(false);
    }
  }

  function clearFilters() {
    setQuery("");
    setTypeFilter("all");
    setSubjectFilter("");
  }

  if (bookmarks.loading) {
    return (
      <Page width="reading" title="Bookmarks" showHeading={false}>
        <div className="bookmarks-v2"><LoadingPanel variant="list" routePending /></div>
      </Page>
    );
  }

  if (bookmarks.error) {
    return (
      <Page width="reading" title="Bookmarks" showHeading={false}>
        <div className="bookmarks-v2"><ErrorPanel message={bookmarks.errorDetails || bookmarks.error} onRetry={bookmarks.reload} /></div>
      </Page>
    );
  }

  const typeOptions = [
    ["all", "bookmarks.typeAll"],
    ["sheet", "bookmarks.typeSheet"],
    ["question", "bookmarks.typeQuestion"],
    ["material", "bookmarks.typeMaterial"],
  ];

  return (
    <Page width="reading" title="Bookmarks" showHeading={false}>
      <div className="bookmarks-v2" data-testid="bookmarks-page">
        {mutationError && (
          <ErrorPanel
            message={mutationError.message}
            onRetry={() => confirmItem && void removeBookmark(confirmItem)}
          />
        )}

        {!normalized.length ? (
          <section className="bookmarks-empty" data-testid="bookmarks-empty-state">
            <div className="bookmarks-empty__art" aria-hidden="true">
              <ProgressHeroArt variant="bookmark-empty" />
            </div>
            <h2>{t("bookmarks.emptyTitle")}</h2>
            <p>{t("bookmarks.emptyText")}</p>
            <Link className="bookmarks-empty__cta" to="/materials">
              {t("dashboard.browseMaterials")}
            </Link>
          </section>
        ) : (
          <>
            <div className="bookmarks-header-bar">
              <strong className="bookmarks-count" data-testid="bookmarks-count">
                {hasActiveFilters
                  ? t("bookmarks.filteredCount", { shown: formatNumber(filtered.length), total: formatNumber(totalCount) })
                  : t("bookmarks.savedCount", { count: totalCount })}
              </strong>
            </div>

            <section className="bookmarks-controls" aria-label={t("bookmarks.filterTypeLabel")}>
              <div className="bookmarks-search-row">
                <div className="bookmarks-search-field">
                  <Icon name="search" size={17} className="bookmarks-search-icon" aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t("bookmarks.searchPlaceholder")}
                    aria-label={t("bookmarks.searchLabel")}
                    data-testid="bookmarks-search-input"
                  />
                  {query && (
                    <button
                      type="button"
                      className="bookmarks-search-clear"
                      onClick={() => setQuery("")}
                      aria-label={t("bookmarks.clearSearch")}
                    >
                      <Icon name="x" size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>

                {subjects.length > 0 && (
                  <select
                    className="bookmarks-subject-select"
                    value={subjectFilter}
                    onChange={(event) => setSubjectFilter(event.target.value)}
                    aria-label={t("bookmarks.filterSubjectLabel")}
                    data-testid="bookmarks-subject-filter"
                  >
                    <option value="">{t("bookmarks.allSubjects")}</option>
                    {subjects.map((subject) => (
                      <option key={subject} value={subject}>{subject}</option>
                    ))}
                  </select>
                )}
              </div>

              <div className="bookmarks-type-chips" role="group" aria-label={t("bookmarks.filterTypeLabel")}>
                {typeOptions.map(([key, labelKey]) => {
                  const active = typeFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      className={`bookmarks-type-chip${active ? " is-active" : ""}`}
                      aria-pressed={active}
                      onClick={() => setTypeFilter(key)}
                      data-testid={`bookmarks-type-${key}`}
                    >
                      {t(labelKey)}
                    </button>
                  );
                })}
              </div>
            </section>

            {filtered.length === 0 ? (
              <section className="bookmarks-empty bookmarks-empty--filtered" data-testid="bookmarks-no-matches">
                <div className="bookmarks-empty__art" aria-hidden="true">
                  <ProgressHeroArt variant="bookmark-empty" />
                </div>
                <h2>{t("bookmarks.noMatchesTitle")}</h2>
                <p>{t("bookmarks.noMatchesText")}</p>
                <button type="button" className="bookmarks-empty__cta" onClick={clearFilters}>
                  {t("bookmarks.clearFilters")}
                </button>
              </section>
            ) : (
              <ul className="bookmark-cards">
                {filtered.map((entry) => {
                  const contents = (
                    <>
                      <span
                        className="bookmark-card__well"
                        style={subjectCardStyle(entry.material)}
                        aria-hidden="true"
                      >
                        <SubjectCardArt material={entry.material} className="bookmark-card__art" />
                      </span>
                      <span className="bookmark-card__copy">
                        <strong dir="auto">{entry.title}</strong>
                        {entry.meta && <small dir="auto">{entry.meta}</small>}
                      </span>
                      {entry.openPath && (
                        <Icon className="bookmark-card__arrow" name="chevron-right" size={16} aria-hidden="true" />
                      )}
                    </>
                  );

                  return (
                    <li className="bookmark-card" key={entry.id}>
                      {entry.openPath ? (
                        <Link className="bookmark-card__main" to={entry.openPath}>{contents}</Link>
                      ) : (
                        <div className="bookmark-card__main">{contents}</div>
                      )}
                      <button
                        className="bookmark-card__remove"
                        type="button"
                        onClick={() => setConfirmItem(entry.raw)}
                        aria-label={t("bookmarks.removeNamed", { name: entry.title })}
                        title={t("common.remove")}
                      >
                        <FilledBookmarkIcon />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            <PaginationControls page={page} pageData={bookmarks.data} onPageChange={setPage} label={t("bookmarks.pages")} />
          </>
        )}

        <ConfirmDialog
          open={Boolean(confirmItem)}
          title={t("bookmarks.confirmTitle")}
          message={t("bookmarks.confirmMessage", {
            name: confirmItem?.catalog_sheet_title || confirmItem?.learning_object?.version?.title || t("bookmarks.thisMaterial")
          })}
          confirmLabel={removing ? t("bookmarks.removing") : t("common.remove")}
          onConfirm={() => void removeBookmark(confirmItem)}
          onCancel={() => !removing && setConfirmItem(null)}
        />
      </div>
    </Page>
  );
}
