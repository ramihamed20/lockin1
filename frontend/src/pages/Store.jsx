/* global __E2E_CATALOG_MATERIALS__ */
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import { EmptyState, Page } from "../components/ui/index.jsx";
import { useI18n } from "../components/I18nProvider.jsx";

// Ordinary deployable builds retain the existing coming-soon storefront.
const FIXTURE_PREVIEW = typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && __E2E_CATALOG_MATERIALS__ !== null;
const ThemePreviewGallery = FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/ThemePreviewGallery.jsx")) : null;

/** The storefront is withheld until commerce launches. The props stay in place
 * so the shell keeps its cart/balance contract, and both are reset on mount. */
export default function Store({ onLockBalanceChange, onCartCountChange }) {
  const { t } = useI18n();
  const { search } = useLocation();
  const showPreview = ThemePreviewGallery && new URLSearchParams(search).get("preview") === "themes";

  useEffect(() => {
    onCartCountChange?.(0);
    onLockBalanceChange?.(0);
  }, [onCartCountChange, onLockBalanceChange]);

  return (
    <Page title={t("nav.store")} subtitle={t("store.subtitle")}>
      {showPreview ? <ThemePreviewGallery /> : <EmptyState title={t("store.comingSoon")} text={t("store.comingSoonBody")} />}
    </Page>
  );
}
