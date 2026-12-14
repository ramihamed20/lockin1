import { catalogWorkspaceApi } from "../api/catalogWorkspace.js";
import { withE2eFixtureSheets } from "../lib/materialCatalog.js";
import { offlineDatabase } from "../offline/database.js";
import { resolveContent } from "../offline/resolver.js";
import { currentOfflineUserId } from "../offline/sessionScope.js";
import { useAsyncData } from "./useAsyncData.js";

/* global __E2E_CATALOG_MATERIALS__ */
const E2E_FIXTURE_BUILD = typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && __E2E_CATALOG_MATERIALS__ !== null;
const NO_MATERIALS = Object.freeze([]);
const fixtureMaterials = E2E_FIXTURE_BUILD ? withE2eFixtureSheets([]) : NO_MATERIALS;

function materialKey({ summary = false, materialSlug = "", paper = false } = {}) {
  if (summary) return "catalog:subjects";
  if (paper) return "catalog:paper";
  return materialSlug ? `catalog:subject:${materialSlug}` : "catalog:full";
}

function selectMaterials(materials, materialSlug) {
  return materialSlug ? materials.filter(material => material.slug === materialSlug) : materials;
}

async function loadMaterials(userId, { summary = false, materialSlug = "", paper = false }, signal) {
  const fetchOnline = () => summary && !E2E_FIXTURE_BUILD
    ? catalogWorkspaceApi.materialSummaries({ signal })
    : catalogWorkspaceApi.materials({ materialSlug, paper, signal });
  const offlineOwner = currentOfflineUserId() === String(userId) ? userId : "";
  const payload = await resolveContent(offlineOwner, fetchOnline, () => offlineDatabase.get(userId, "materials"))
    .catch(error => {
      if (E2E_FIXTURE_BUILD && !signal?.aborted) return null;
      throw error;
    });
  const materials = withE2eFixtureSheets(Array.isArray(payload?.results) ? payload.results : []);
  return selectMaterials(materials, materialSlug);
}

// Speculation uses the same cache entry, resolver and permission context as
// the eventual page. Only subject metadata is warmed.
export function preloadCatalogMaterials(cache, userId) {
  if (!userId) return;
  const query = { summary: true };
  cache?.prefetch(materialKey(query), signal => loadMaterials(userId, query, signal));
}

export function useCatalogMaterials(user, { summary = false, materialSlug = "", paper = false } = {}) {
  const query = { summary, materialSlug, paper };
  const userId = user?.id || "";
  const key = materialKey(query);
  const { data, loading, error, reload } = useAsyncData(
    signal => loadMaterials(userId, query, signal),
    [userId, key, user?.cohort?.id],
    // Sheet metadata includes entitlement flags. Revalidate on every entry.
    summary ? { cacheKey: key } : { cacheKey: key, freshMs: 0, maxAge: 15_000 }
  );
  return { materials: data ?? fixtureMaterials, loading, error, reload, refresh: reload };
}
