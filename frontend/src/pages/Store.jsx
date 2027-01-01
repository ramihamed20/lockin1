import { Icon } from "../lib/icons.jsx";
/* global __E2E_CATALOG_MATERIALS__ */
import "../styles/store-themes.css";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { storeApi } from "../api/store.js";
import { useI18n } from "../components/I18nProvider.jsx";
import LockCoinIcon from "../components/store/LockCoinIcon.jsx";
import { LockCoinHeroArt, PurchaseSuccessArt } from "../components/store/StoreArt.jsx";
import ThemePreviewCard from "../components/store/ThemePreviewCard.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import {
  applyStoreThemeToDocument,
  deriveThemeCssVars,
  writeAccountThemeCache
} from "../lib/themes/storeThemeEngine.js";

const FIXTURE_PREVIEW = typeof __E2E_CATALOG_MATERIALS__ !== "undefined" && __E2E_CATALOG_MATERIALS__ !== null;
const STAGING_PREVIEW = import.meta.env.VITE_COSMETICS_PREVIEW === "true" &&
  /^staging-[0-9a-f]{40}$/.test(import.meta.env.VITE_APP_VERSION || "");
const PublishedThemeGallery = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/PublishedThemeGallery.jsx")) : null;
const StorePreview = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/StorePreview.jsx")) : null;
const ThemePreviewGallery = STAGING_PREVIEW || FIXTURE_PREVIEW || import.meta.env.DEV
  ? lazyWithRecovery(() => import("./cosmetics/ThemePreviewGallery.jsx")) : null;

function makeIdempotencyKey(productId) {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return `store-${productId}-${globalThis.crypto.randomUUID()}`;
  }
  return `store-${productId}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function sourceLabel(source, isAr) {
  const labels = {
    daily_login: isAr ? "تسجيل الدخول اليومي" : "Daily sign-in",
    reading_task: isAr ? "مهمة قراءة / Active Study" : "Reading / Active Study task",
    practice_task: isAr ? "مهمة أسئلة أو مراجعة" : "Practice / review task",
    off_plan_practice: isAr ? "جلسة أسئلة خارج الخطة" : "Off-plan practice session",
    off_plan_review: isAr ? "مراجعة مستحقة خارج الخطة" : "Off-plan due review",
    daily_goal: isAr ? "تحقيق هدف الدراسة اليومي" : "Daily study goal",
    weekly_5day: isAr ? "مكافأة 5 أيام دراسة في الأسبوع" : "5-day weekly study bonus",
    theme_purchase: isAr ? "شراء ثيم من المتجر" : "Store theme purchase",
    admin_grant: isAr ? "منحة إدارية" : "Admin grant",
    demo_seed: isAr ? "نشاط دراسي" : "Study activity"
  };
  return labels[source] || source;
}

export default function Store(props) {
  const { t } = useI18n();
  const { search } = useLocation();
  const preview = new URLSearchParams(search).get("preview");
  const showPublished = PublishedThemeGallery && preview === "published-themes";
  const showStore = StorePreview && preview === "decorations";
  const showPreview = ThemePreviewGallery && (preview === "themes" || preview === "studio");
  if (showPublished || showStore || showPreview) {
    return (
      <Page title={t("nav.store")}>
        <Suspense fallback={<LoadingPanel routePending />}>
          {showPublished ? <PublishedThemeGallery /> : showStore ? <StorePreview allowInventory={STAGING_PREVIEW} initialCategory="decorations" /> : <ThemePreviewGallery allowStudio={STAGING_PREVIEW || preview === "studio"} />}
        </Suspense>
      </Page>
    );
  }
  return <StoreMain {...props} />;
}

function StoreMain({ user, onLockBalanceChange, onCartCountChange, onActiveThemeApplied }) {
  const { locale, t } = useI18n();
  const isAr = locale === "ar";
  const { search } = useLocation();
  const initialTab = new URLSearchParams(search).get("tab") || "themes";

  const [tab, setTab] = useState(initialTab);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState(null);
  const showSkeleton = loading && !catalog;
  const [summary, setSummary] = useState(null);
  const [rules, setRules] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [ledgerPage, setLedgerPage] = useState(1);

  const [previewTheme, setPreviewTheme] = useState(null);
  const [confirmTheme, setConfirmTheme] = useState(null);
  const [purchasedBanner, setPurchasedBanner] = useState(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState("");

  const savedActiveThemeRef = useRef(null);

  const loadStore = useCallback(async (signal) => {
    setLoading(true);
    setError("");
    try {
      const [themesRes, summaryRes] = await Promise.all([
        storeApi.themes(signal),
        storeApi.summary(signal)
      ]);
      if (signal?.aborted) return;
      setCatalog(themesRes);
      setSummary(summaryRes);
      savedActiveThemeRef.current = themesRes.active_theme;
      onLockBalanceChange?.(themesRes.balance ?? 0);
      onCartCountChange?.(0);
      if (user?.id) {
        writeAccountThemeCache(user.id, {
          activeTheme: themesRes.active_theme,
          ownedThemeCodes: summaryRes.owned_theme_codes || []
        });
      }
    } catch (err) {
      if (err?.name !== "AbortError") {
        setError(err?.message || (isAr ? "تعذّر تحميل المتجر." : "Could not load the store."));
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [isAr, onCartCountChange, onLockBalanceChange, user?.id]);

  useEffect(() => {
    const controller = new AbortController();
    void loadStore(controller.signal);
    return () => controller.abort();
  }, [loadStore]);

  useEffect(() => {
    if (tab !== "rules" || rules) return;
    const controller = new AbortController();
    storeApi.rules(controller.signal).then(setRules).catch(() => {});
    return () => controller.abort();
  }, [tab, rules]);

  useEffect(() => {
    if (tab !== "history") return;
    const controller = new AbortController();
    storeApi.ledger(ledgerPage, controller.signal).then(setLedger).catch(() => {});
    return () => controller.abort();
  }, [tab, ledgerPage]);

  // Restore previous theme automatically if user leaves Store while previewing
  useEffect(() => {
    return () => {
      if (savedActiveThemeRef.current) {
        applyStoreThemeToDocument(savedActiveThemeRef.current);
      }
    };
  }, []);

  // Close active modal on Escape key
  useEffect(() => {
    if (!confirmTheme && !purchasedBanner) return;
    const onKeyDown = (event) => {
      if (event.key !== "Escape" || actionBusy) return;
      if (confirmTheme) setConfirmTheme(null);
      else if (purchasedBanner) setPurchasedBanner(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [actionBusy, confirmTheme, purchasedBanner]);

  const stopPreview = useCallback(() => {
    setPreviewTheme(null);
    if (savedActiveThemeRef.current) {
      applyStoreThemeToDocument(savedActiveThemeRef.current);
    }
  }, []);

  const handlePreviewToggle = useCallback((theme) => {
    if (previewTheme?.code === theme.code) {
      stopPreview();
      return;
    }
    setPreviewTheme(theme);
    applyStoreThemeToDocument(theme);
  }, [previewTheme?.code, stopPreview]);

  const handleConfirmPurchase = useCallback(async () => {
    if (!confirmTheme || actionBusy) return;
    setActionBusy(true);
    setActionError("");
    try {
      const idemKey = makeIdempotencyKey(confirmTheme.id);
      const res = await storeApi.purchaseTheme(confirmTheme.id, idemKey);
      // Do NOT auto-apply after purchase; restore previous theme if previewing
      stopPreview();
      const boughtTheme = confirmTheme;
      setConfirmTheme(null);
      setPurchasedBanner({
        code: res.code,
        title: res.title_en,
        balance: res.balance,
        palette: boughtTheme.palette,
        color_scheme: boughtTheme.color_scheme
      });
      await loadStore();
      setLedger(null);
    } catch (err) {
      setActionError(err?.message || (isAr ? "تعذّر إتمام الشراء." : "Could not complete purchase."));
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, confirmTheme, isAr, loadStore, stopPreview]);

  const handleApplyTheme = useCallback(async (themeCode) => {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError("");
    try {
      const res = await storeApi.applyTheme(themeCode, false);
      savedActiveThemeRef.current = res.active_theme;
      setPreviewTheme(null);
      setPurchasedBanner(null);
      applyStoreThemeToDocument(res.active_theme);
      onActiveThemeApplied?.(res.active_theme);
      if (user?.id) {
        writeAccountThemeCache(user.id, { activeTheme: res.active_theme });
      }
      await loadStore();
    } catch (err) {
      setActionError(err?.message || (isAr ? "تعذّر تطبيق الثيم." : "Could not apply theme."));
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, isAr, loadStore, onActiveThemeApplied, user?.id]);

  const balance = catalog?.balance ?? summary?.balance ?? 0;
  const themes = catalog?.themes ?? [];
  const storeEnabled = catalog?.store_v1_enabled !== false;
  const paidEnabled = catalog?.paid_themes_enabled !== false;
  const formatCoins = (value) => Number(value || 0).toLocaleString(isAr ? "ar-EG" : "en-US");

  const confirmPreviewVars = confirmTheme
    ? deriveThemeCssVars(confirmTheme.palette, confirmTheme.color_scheme)
    : null;

  return (
    <Page title={t("nav.store")}>
      {showSkeleton ? (
        <LoadingPanel variant="store" routePending />
      ) : error && !catalog ? (
        <ErrorPanel message={error} onRetry={() => void loadStore()} />
      ) : (
        <div className="store-v1-root store-v2">
          {/* Lock Coin Balance Hero Card */}
          <section className="store-v1-header" aria-label={isAr ? "رصيد Lock Coin" : "Lock Coin balance"}>
            <div className="store-v1-balance-group">
              <span className="store-v1-balance-label">
                {isAr ? "نقاط الدراسة" : "Study points"}
              </span>
              <div className="store-v1-balance-value" data-testid="store-coin-balance">
                <strong dir="ltr">{formatCoins(balance)}</strong>
                <span className="store-v1-balance-unit">Lock Coin</span>
              </div>
            </div>
            <div className="store-hero-art-wrap" aria-hidden="true">
              <LockCoinHeroArt className="store-hero-coin-art" />
            </div>
          </section>

          <p className="store-v1-points-info">{isAr ? "Lock Coin نقاط تعليمية غير نقدية تُكتسب من نشاط الدراسة وتُستخدم لتخصيص المظهر، وليست رصيدًا ماليًا أو وسيلة تحويل أو سحب الأموال." : "Lock Coin is a non-monetary study reward used for appearance customization, not a financial balance or a means of transferring or withdrawing money."}</p>

          {/* Segmented Navigation Tabs */}
          <div className="store-v1-tabs" role="tablist" aria-label={t("nav.store")}>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "themes"}
              className={`store-v1-tab ${tab === "themes" ? "is-active" : ""}`}
              onClick={() => setTab("themes")}
            >
              <Icon name="palette" size={17} />
              <span>{isAr ? `الثيمات (${themes.length})` : `Themes (${themes.length})`}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              className={`store-v1-tab ${tab === "history" ? "is-active" : ""}`}
              onClick={() => setTab("history")}
            >
              <Icon name="clock" size={17} />
              <span>{isAr ? "السجل" : "History"}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rules"}
              className={`store-v1-tab ${tab === "rules" ? "is-active" : ""}`}
              onClick={() => setTab("rules")}
            >
              <Icon name="gift" size={17} />
              <span>{isAr ? "المكافآت" : "Earn"}</span>
            </button>
          </div>

          {actionError && <ErrorPanel message={actionError} />}

          {/* TAB 1: Store Themes Grid */}
          {tab === "themes" && (
            !storeEnabled && themes.length === 0 ? (
              <EmptyState
                title={isAr ? "المتجر غير متاح حاليًا" : "Store is currently unavailable"}
                text={isAr ? "رصيدك والثيمات التي تمتلكها محفوظة بأمان." : "Your balance and owned themes remain safely preserved."}
              />
            ) : (
              <div className="store-v1-grid" data-testid="store-themes-grid">
                {themes.map((theme) => (
                  <ThemePreviewCard
                    key={theme.id}
                    theme={theme}
                    locale={locale}
                    isPreviewing={previewTheme?.code === theme.code}
                    canPurchase={storeEnabled && paidEnabled}
                    busy={actionBusy}
                    onPreview={handlePreviewToggle}
                    onBuy={(item) => {
                      setActionError("");
                      setConfirmTheme(item);
                    }}
                    onApply={(item) => void handleApplyTheme(item.code)}
                  />
                ))}
              </div>
            )
          )}

          {/* TAB 2: Simplified Lock Coin History */}
          {tab === "history" && (
            <section className="store-panel" aria-label={isAr ? "سجل حركة Lock Coin" : "Lock Coin history"}>
              {!ledger ? (
                <LoadingPanel variant="list" />
              ) : ledger.results?.length ? (
                <>
                  <div className="store-list">
                    {ledger.results.map((entry) => (
                      <div key={entry.id} className="store-ledger-row">
                        <div className="store-row-copy">
                          <strong className="store-row-title">{sourceLabel(entry.source, isAr)}</strong>
                          <span className="store-row-meta" dir="ltr">{entry.study_date}</span>
                        </div>
                        <div className="store-ledger-values">
                          <span
                            className={`store-ledger-amount ${entry.amount > 0 ? "is-positive" : "is-negative"}`}
                            dir="ltr"
                          >
                            {entry.amount > 0 ? `+${entry.amount}` : entry.amount}
                          </span>
                          <span className="store-row-meta" dir="ltr">
                            {isAr ? `الرصيد ${formatCoins(entry.balance_after)}` : `Bal. ${formatCoins(entry.balance_after)}`}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  {(ledgerPage > 1 || ledger.next) && (
                    <div className="store-pagination">
                      <button
                        type="button"
                        className="store-btn store-btn-secondary"
                        disabled={ledgerPage <= 1}
                        onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                      >
                        {isAr ? "السابق" : "Previous"}
                      </button>
                      <button
                        type="button"
                        className="store-btn store-btn-secondary"
                        disabled={!ledger.next}
                        onClick={() => setLedgerPage((p) => p + 1)}
                      >
                        {isAr ? "التالي" : "Next"}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <EmptyState
                  title={isAr ? "لا توجد حركات بعد" : "No transactions yet"}
                  text={isAr ? "أكمل دراستك اليومية لكسب Lock Coin." : "Complete study milestones to earn Lock Coin."}
                />
              )}
            </section>
          )}

          {/* TAB 3: Simplified Earn Rules */}
          {tab === "rules" && (
            <section className="store-panel" aria-label={isAr ? "كيف تكسب Lock Coin؟" : "How to earn Lock Coin"}>
              {!rules ? (
                <LoadingPanel variant="list" />
              ) : (
                <>
                  <div className="store-earn-caps">
                    <div className="store-earn-cap-pill">
                      <span className="store-row-meta">{isAr ? "الحد اليومي" : "Daily cap"}</span>
                      <strong dir="ltr">{rules.daily_cap} Lock Coin</strong>
                    </div>
                    <div className="store-earn-cap-pill">
                      <span className="store-row-meta">{isAr ? "مكافأة الأسبوع" : "Weekly bonus"}</span>
                      <strong dir="ltr">+{rules.weekly_5day_reward} Lock Coin</strong>
                    </div>
                  </div>
                  <div className="store-list">
                    {rules.rules?.map((rule) => (
                      <div key={rule.source} className="store-rule-row">
                        <div className="store-row-copy">
                          <strong className="store-row-title">{isAr ? rule.title_ar : rule.title_en}</strong>
                          <span className="store-row-meta">{isAr ? rule.limit_ar : rule.limit_en}</span>
                        </div>
                        <span className="store-earn-badge" dir="ltr">
                          <LockCoinIcon size={15} />
                          <span>+{rule.amount}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </section>
          )}

          {/* Redesigned Live Theme Preview Dock */}
          {previewTheme && (
            <div
              className="store-preview-bar"
              role="region"
              aria-label={isAr ? "معاينة مؤقتة للثيم" : "Temporary theme preview"}
              data-testid="store-preview-bar"
            >
              <div className="store-preview-bar-info">
                <span className="store-preview-dots" aria-hidden="true">
                  {[previewTheme.palette?.bg, previewTheme.palette?.accent].filter(Boolean).map((hex, i) => (
                    <span key={i} style={{ backgroundColor: hex }} />
                  ))}
                </span>
                <div className="store-preview-bar-copy">
                  <span className="store-preview-bar-kicker">
                    {isAr ? "معاينة مؤقتة" : "Live preview"}
                  </span>
                  <strong lang="en" dir="ltr">{previewTheme.title_en}</strong>
                </div>
              </div>
              <div className="store-preview-bar-actions">
                <button type="button" className="store-btn store-btn-secondary" onClick={stopPreview}>
                  {isAr ? "إنهاء المعاينة" : "Exit preview"}
                </button>
                {previewTheme.owned && !previewTheme.active && (
                  <button
                    type="button"
                    className="store-btn store-btn-primary"
                    disabled={actionBusy}
                    onClick={() => void handleApplyTheme(previewTheme.code)}
                  >
                    {isAr ? "تطبيق" : "Apply"}
                  </button>
                )}
                {!previewTheme.owned && storeEnabled && paidEnabled && previewTheme.can_afford && (
                  <button
                    type="button"
                    className="store-btn store-btn-primary"
                    onClick={() => setConfirmTheme(previewTheme)}
                  >
                    <span>{isAr ? "شراء" : "Buy"}</span>
                    <span className="store-price-chip" dir="ltr">
                      <LockCoinIcon size={15} />
                      <span>{previewTheme.price_coins}</span>
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Redesigned Purchase Confirmation Modal */}
          {confirmTheme && (
            <div
              className="store-modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="store-confirm-title"
            >
              <button
                type="button"
                aria-label={isAr ? "إغلاق النافذة" : "Dismiss dialog"}
                disabled={actionBusy}
                style={{ position: "absolute", inset: 0, zIndex: -1, background: "transparent", border: 0 }}
                onClick={() => setConfirmTheme(null)}
              />
              <div className="store-modal">
                {confirmPreviewVars && (
                  <div
                    className="store-modal-preview"
                    style={/** @type {import("react").CSSProperties} */ (confirmPreviewVars)}
                    aria-hidden="true"
                  >
                    <div className="store-theme-mockup-bar">
                      <span className="store-theme-mockup-dot" />
                      <span className="store-theme-mockup-title">{confirmTheme.title_en}</span>
                      <span className="store-theme-mockup-pill">
                        {confirmTheme.color_scheme === "dark" ? (isAr ? "داكن" : "Dark") : (isAr ? "فاتح" : "Light")}
                      </span>
                    </div>
                  </div>
                )}

                <h2 id="store-confirm-title" className="store-modal-title">
                  {isAr ? "تأكيد شراء الثيم" : "Confirm theme purchase"}
                </h2>

                <div className="store-modal-summary">
                  <div className="store-modal-row">
                    <span>{isAr ? "الثيم" : "Theme"}</span>
                    <strong lang="en" dir="ltr">{confirmTheme.title_en}</strong>
                  </div>
                  <div className="store-modal-row">
                    <span>{isAr ? "السعر" : "Price"}</span>
                    <strong dir="ltr">{formatCoins(confirmTheme.price_coins)} Lock Coin</strong>
                  </div>
                  <div className="store-modal-row">
                    <span>{isAr ? "الرصيد بعد الشراء" : "Balance after purchase"}</span>
                    <strong dir="ltr">{formatCoins(Math.max(0, balance - confirmTheme.price_coins))} Lock Coin</strong>
                  </div>
                </div>

                <div className="store-modal-actions">
                  <button
                    type="button"
                    className="store-btn store-btn-secondary"
                    disabled={actionBusy}
                    onClick={() => setConfirmTheme(null)}
                  >
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                  <button
                    type="button"
                    className="store-btn store-btn-primary"
                    disabled={actionBusy}
                    onClick={() => void handleConfirmPurchase()}
                    data-testid="store-confirm-buy-btn"
                  >
                    {actionBusy
                      ? (isAr ? "جارٍ الشراء..." : "Purchasing...")
                      : (isAr ? "تأكيد الشراء" : "Confirm purchase")}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Redesigned Purchase Result Modal (never auto-applies) */}
          {purchasedBanner && (
            <div
              className="store-modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-labelledby="store-result-title"
              data-testid="store-purchase-success"
            >
              <button
                type="button"
                aria-label={isAr ? "إغلاق النافذة" : "Dismiss dialog"}
                disabled={actionBusy}
                style={{ position: "absolute", inset: 0, zIndex: -1, background: "transparent", border: 0 }}
                onClick={() => setPurchasedBanner(null)}
              />
              <div className="store-modal store-modal--result">
                <div className="store-result-art">
                  <PurchaseSuccessArt />
                </div>
                <h2 id="store-result-title" className="store-modal-title store-modal-title--center">
                  {isAr ? "أصبح الثيم ملكك" : "Theme is now yours"}
                </h2>
                <div className="store-modal-summary">
                  <div className="store-modal-row">
                    <span>{isAr ? "الثيم" : "Theme"}</span>
                    <strong lang="en" dir="ltr">{purchasedBanner.title}</strong>
                  </div>
                  <div className="store-modal-row">
                    <span>{isAr ? "الرصيد الحالي" : "Current balance"}</span>
                    <strong dir="ltr">{formatCoins(purchasedBanner.balance ?? balance)} Lock Coin</strong>
                  </div>
                </div>
                <div className="store-modal-actions">
                  <button
                    type="button"
                    className="store-btn store-btn-secondary"
                    disabled={actionBusy}
                    onClick={() => setPurchasedBanner(null)}
                  >
                    {isAr ? "لاحقًا" : "Later"}
                  </button>
                  <button
                    type="button"
                    className="store-btn store-btn-primary"
                    disabled={actionBusy}
                    onClick={() => void handleApplyTheme(purchasedBanner.code)}
                  >
                    {isAr ? "تطبيق الآن" : "Apply now"}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </Page>
  );
}
