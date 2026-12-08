/* global __E2E_CATALOG_MATERIALS__ */
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { EmptyState, Page } from "../components/ui/index.jsx";
import { useI18n } from "../components/I18nProvider.jsx";

// Staging builds may show the draft gallery; commerce and published API remain closed.
const FIXTURE_PREVIEW = typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && __E2E_CATALOG_MATERIALS__ !== null;
const STAGING_PREVIEW = import.meta.env.VITE_COSMETICS_PREVIEW === "true" &&
  /^staging-[0-9a-f]{40}$/.test(import.meta.env.VITE_APP_VERSION || "");
const PublishedThemeGallery = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/PublishedThemeGallery.jsx")) : null;
const StorePreview = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/StorePreview.jsx")) : null;
const ThemePreviewGallery = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/ThemePreviewGallery.jsx")) : null;

/** Preview does not enable commerce. The props stay in place
 * so the shell keeps its cart/balance contract, and both are reset on mount. */
export default function Store({ onLockBalanceChange, onCartCountChange }) {
  const { t } = useI18n();
  const { search } = useLocation();
  const preview = new URLSearchParams(search).get("preview");
  const showPreview = ThemePreviewGallery && (STAGING_PREVIEW || preview === "themes" || preview === "studio");
  const showPublished = PublishedThemeGallery && preview === "published-themes";
  const showStore = StorePreview && (STAGING_PREVIEW || preview === "decorations");

  useEffect(() => {
    onCartCountChange?.(0);
    onLockBalanceChange?.(0);
  }, [onCartCountChange, onLockBalanceChange]);

  return (
    <Page title={t("nav.store")} subtitle={t("store.subtitle")}>
      {showPublished ? <PublishedThemeGallery /> : showStore ? <StorePreview allowInventory={STAGING_PREVIEW} initialCategory={preview === "decorations" ? "decorations" : "themes"} /> : showPreview ? <ThemePreviewGallery allowStudio={STAGING_PREVIEW || preview === "studio"} /> : <EmptyState title={t("store.comingSoon")} text={t("store.comingSoonBody")} />}
    </Page>
  );
}
