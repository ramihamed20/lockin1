/* global __E2E_CATALOG_MATERIALS__ */
import "../styles/store-themes.css";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { storeApi } from "../api/store.js";
import { useI18n } from "../components/I18nProvider.jsx";
import LockCoinIcon from "../components/store/LockCoinIcon.jsx";
import ThemePreviewCard from "../components/store/ThemePreviewCard.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Page } from "../components/ui/index.jsx";
import { lazyWithRecovery } from "../lib/lazyWithRecovery.js";
import {
  applyStoreThemeToDocument,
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
      <Page title={t("nav.store")} subtitle={t("store.subtitle")}>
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
      setLoading(false);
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
      setConfirmTheme(null);
      setPurchasedBanner({
        code: res.code,
        title: res.title_en,
        balance: res.balance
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

  return (
    <Page
      title={t("nav.store")}
      subtitle={isAr ? "استبدل Lock Coin بثيمات مخصصة لواجهة Lock-in" : "Redeem Lock Coin for custom Lock-in themes"}
    >
      {loading && !catalog ? (
        <LoadingPanel />
      ) : error && !catalog ? (
        <ErrorPanel message={error} onRetry={() => void loadStore()} />
      ) : (
        <div className="store-v1-root">
          {/* Top Lock Coin Balance Header */}
          <section className="store-v1-header" aria-label={isAr ? "رصيد Lock Coin" : "Lock Coin balance"}>
            <div className="store-v1-balance-group">
              <span className="store-v1-coin-badge">
                <LockCoinIcon size={24} />
              </span>
              <div>
                <span className="store-v1-balance-label">
                  {isAr ? "رصيدك الحالي" : "Your balance"}
                </span>
                <div className="store-v1-balance-value" data-testid="store-coin-balance">
                  <span dir="ltr">{balance.toLocaleString(isAr ? "ar-EG" : "en-US")}</span>
                  <span className="store-v1-balance-unit">Lock Coin</span>
                </div>
              </div>
            </div>

            <div className="store-v1-header-actions">
              <button
                type="button"
                className={`btn btn-soft ${tab === "history" ? "is-selected" : ""}`}
                onClick={() => setTab("history")}
              >
                {isAr ? "سجل الحركة" : "History"}
              </button>
              <button
                type="button"
                className={`btn btn-soft ${tab === "rules" ? "is-selected" : ""}`}
                onClick={() => setTab("rules")}
              >
                {isAr ? "كيف تكسب Lock Coin؟" : "How to earn Lock Coin?"}
              </button>
            </div>
          </section>

          {/* Navigation tabs */}
          <div className="store-v1-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "themes"}
              className={`store-v1-tab ${tab === "themes" ? "is-active" : ""}`}
              onClick={() => setTab("themes")}
            >
              {isAr ? `الثيمات (${themes.length})` : `Themes (${themes.length})`}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "history"}
              className={`store-v1-tab ${tab === "history" ? "is-active" : ""}`}
              onClick={() => setTab("history")}
            >
              {isAr ? "سجل الحركة" : "History"}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "rules"}
              className={`store-v1-tab ${tab === "rules" ? "is-active" : ""}`}
              onClick={() => setTab("rules")}
            >
              {isAr ? "كيف تكسب Lock Coin؟" : "How to earn"}
            </button>
          </div>

          {/* Post-purchase success toast (never auto-applies) */}
          {purchasedBanner && (
            <div className="store-purchase-toast" role="status" data-testid="store-purchase-success">
              <div>
                <strong>{isAr ? "أصبح الثيم ملكك" : "Theme is now yours"}</strong>
                <span> — <bdi lang="en">{purchasedBanner.title}</bdi></span>
              </div>
              <div className="store-v1-header-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={actionBusy}
                  onClick={() => void handleApplyTheme(purchasedBanner.code)}
                >
                  {isAr ? "تطبيق الآن" : "Apply now"}
                </button>
                <button
                  type="button"
                  className="btn btn-soft"
                  onClick={() => setPurchasedBanner(null)}
                >
                  {isAr ? "لاحقًا" : "Later"}
                </button>
              </div>
            </div>
          )}

          {actionError && <ErrorPanel message={actionError} />}

          {/* TAB 1: 15 Store 1.0 Themes */}
          {tab === "themes" && (
            !storeEnabled && themes.length === 0 ? (
              <EmptyState
                title={isAr ? "المتجر غير متاح حاليًا" : "Store is currently unavailable"}
                text={isAr ? "رصيدك والثيمات التي تمتلكها محفوظة بأمان في حسابك." : "Your balance and owned themes remain safely preserved."}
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

          {/* TAB 2: Lock Coin Ledger History */}
          {tab === "history" && (
            <section className="store-panel" aria-label={isAr ? "سجل حركة Lock Coin" : "Lock Coin history"}>
              {!ledger ? (
                <LoadingPanel />
              ) : ledger.results?.length ? (
                <>
                  {ledger.results.map((entry) => (
                    <div key={entry.id} className="store-ledger-row">
                      <div>
                        <strong>{sourceLabel(entry.source, isAr)}</strong>
                        <div className="store-theme-desc">
                          {entry.study_date} · {isAr ? `السياسة v${entry.policy_version}` : `Policy v${entry.policy_version}`}
                        </div>
                      </div>
                      <div style={{ textAlign: "end" }}>
                        <div
                          className={`store-ledger-amount ${entry.amount > 0 ? "is-positive" : "is-negative"}`}
                          dir="ltr"
                        >
                          {entry.amount > 0 ? `+${entry.amount}` : entry.amount} Lock Coin
                        </div>
                        <div className="store-theme-desc" dir="ltr">
                          {isAr ? `الرصيد: ${entry.balance_after}` : `Balance: ${entry.balance_after}`}
                        </div>
                      </div>
                    </div>
                  ))}
                  <div className="store-v1-header-actions">
                    <button
                      type="button"
                      className="btn btn-soft"
                      disabled={ledgerPage <= 1}
                      onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                    >
                      {isAr ? "السابق" : "Previous"}
                    </button>
                    <button
                      type="button"
                      className="btn btn-soft"
                      disabled={!ledger.next}
                      onClick={() => setLedgerPage((p) => p + 1)}
                    >
                      {isAr ? "التالي" : "Next"}
                    </button>
                  </div>
                </>
              ) : (
                <EmptyState
                  title={isAr ? "لا توجد حركات بعد" : "No transactions yet"}
                  text={isAr ? "ابدأ الدراسة الموثقة لتكسب Lock Coin وتظهر حركاتك هنا." : "Complete verified study milestones to earn Lock Coin."}
                />
              )}
            </section>
          )}

          {/* TAB 3: How to earn Lock Coin? (Live server policy) */}
          {tab === "rules" && (
            <section className="store-panel" aria-label={isAr ? "كيف تكسب Lock Coin؟" : "How to earn Lock Coin?"}>
              {!rules ? (
                <LoadingPanel />
              ) : (
                <>
                  <p className="store-theme-desc" style={{ margin: 0 }}>
                    {isAr
                      ? `الحد اليومي العام: ${rules.daily_cap} Lock Coin يوميًا، إضافة إلى مكافأة الأسبوع (${rules.weekly_5day_reward} Lock Coin). Lock Coin نقاط دراسية غير قابلة للسحب أو التحويل ولا تنتهي صلاحيتها.`
                      : `Global daily cap: ${rules.daily_cap} Lock Coin/day, plus the weekly bonus (${rules.weekly_5day_reward} Lock Coin). Lock Coin are non-monetary study rewards that never expire.`}
                  </p>
                  {rules.rules?.map((rule) => (
                    <div key={rule.source} className="store-rule-row">
                      <div>
                        <strong>{isAr ? rule.title_ar : rule.title_en}</strong>
                        <div className="store-theme-desc">
                          {isAr ? rule.limit_ar : rule.limit_en}
                        </div>
                      </div>
                      <span className="store-price-chip" dir="ltr">
                        <LockCoinIcon size={16} />
                        <span>+{rule.amount}</span>
                      </span>
                    </div>
                  ))}
                  <p className="store-theme-desc" style={{ margin: 0 }}>
                    {isAr
                      ? `المنطقة الزمنية المعتمدة: ${rules.timezone} · إصدار السياسة: v${rules.policy_version}`
                      : `Canonical timezone: ${rules.timezone} · Policy version: v${rules.policy_version}`}
                  </p>
                </>
              )}
            </section>
          )}

          {/* Live Temporary Preview Bar */}
          {previewTheme && (
            <div className="store-preview-bar" role="region" aria-label={isAr ? "معاينة مؤقتة للثيم" : "Temporary theme preview"}>
              <div>
                <strong>
                  {isAr ? "معاينة مؤقتة: " : "Live preview: "}
                  <bdi lang="en">{previewTheme.title_en}</bdi>
                </strong>
              </div>
              <div className="store-v1-header-actions">
                <button type="button" className="btn btn-soft" onClick={stopPreview}>
                  {isAr ? "إنهاء المعاينة" : "Exit preview"}
                </button>
                {!previewTheme.owned && storeEnabled && paidEnabled && previewTheme.can_afford && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setConfirmTheme(previewTheme)}
                  >
                    {isAr ? `شراء · ${previewTheme.price_coins}` : `Buy · ${previewTheme.price_coins}`}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Purchase Confirmation Dialog */}
          {confirmTheme && (
            <div className="store-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="store-confirm-title">
              <div className="store-modal">
                <h2 id="store-confirm-title" style={{ margin: 0 }}>
                  {isAr ? "تأكيد شراء الثيم" : "Confirm theme purchase"}
                </h2>
                <div className="store-modal-summary">
                  <div className="store-modal-row">
                    <span>{isAr ? "الثيم" : "Theme"}</span>
                    <strong lang="en" dir="ltr">{confirmTheme.title_en}</strong>
                  </div>
                  <div className="store-modal-row">
                    <span>{isAr ? "السعر" : "Price"}</span>
                    <strong dir="ltr">{confirmTheme.price_coins} Lock Coin</strong>
                  </div>
                  <div className="store-modal-row">
                    <span>{isAr ? "الرصيد بعد الشراء" : "Balance after purchase"}</span>
                    <strong dir="ltr">{Math.max(0, balance - confirmTheme.price_coins)} Lock Coin</strong>
                  </div>
                </div>
                <div className="store-modal-actions">
                  <button
                    type="button"
                    className="btn btn-soft"
                    disabled={actionBusy}
                    onClick={() => setConfirmTheme(null)}
                  >
                    {isAr ? "إلغاء" : "Cancel"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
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
        </div>
      )}
    </Page>
  );
}
