import { useEffect, useMemo, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import PaymentsConsole from "../../pages/admin/PaymentsConsole.jsx";
import SubscriptionsConsole from "../../pages/admin/SubscriptionsConsole.jsx";
import { AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";
import { FormButton, Notice, humanize, money } from "./shared.jsx";

function PlanPriceEditor({ plans, onSaved }) {
  const configurablePlans = plans.filter((plan) => plan.versions?.some((version) => version.prices?.length));
  const [planId, setPlanId] = useState(configurablePlans[0]?.id || "");
  const [price, setPrice] = useState("10");
  const [duration, setDuration] = useState("30");
  const [enabled, setEnabled] = useState(true);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(false);

  const plan = plans.find((item) => item.id === planId);
  const current = plan?.versions?.find((version) => version.id === plan.current_version_id) || plan?.versions?.at(-1);
  const nextVersion = Math.max(0, ...(plan?.versions || []).map((version) => Number(version.version) || 0)) + 1;

  async function save() {
    if (!plan || !current) return;
    setPending(true);
    setError(null);
    try {
      const wholePrice = Number(price);
      const days = Number(duration);
      const amountMinor = Math.round(wholePrice * 1000);
      await adminControlApi.createPlanVersion({
        product_id: plan.product.id,
        plan_code: plan.code,
        title: current.title,
        description: current.description || "",
        audience: current.audience || "individual",
        trial_days: 0,
        grace_days: Number(current.grace_days || 7),
        terms: current.terms || {},
        prices: [{ code: `${plan.code}_v${nextVersion}_${amountMinor}`, amount_minor: amountMinor, currency: "LYD", currency_exponent: 3, interval: "day", interval_count: days, region_code: "LY" }],
        entitlements: (current.entitlements || []).map((item) => ({ entitlement_code: item.code, quantity_limit: item.quantity_limit, configuration: item.configuration || {} })),
        publish: enabled,
        reason
      });
      if (!enabled) await adminControlApi.planAction(plan.id, { action: "retire", reason });
      setConfirm(false);
      setReason("");
      onSaved();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  if (!configurablePlans.length) return null;

  return (
    <form className="panel operations-form plan-price-editor" onSubmit={(event) => { event.preventDefault(); setConfirm(true); }}>
      <div className="panel-title"><div><p className="eyebrow">Plan configuration</p><h2>Libyana price and duration</h2></div><span>LYD</span></div>
      <div className="operations-detail-grid">
        <label className="field"><span>Plan</span><select value={planId} onChange={(event) => setPlanId(event.target.value)}>{configurablePlans.map((item) => <option value={item.id} key={item.id}>{item.versions?.find((version) => version.id === item.current_version_id)?.title || item.code}</option>)}</select></label>
        <label className="field"><span>Price (LYD)</span><input type="number" min="1" max="10000" step="0.001" value={price} onChange={(event) => setPrice(event.target.value)} required /></label>
        <label className="field"><span>Duration (days)</span><input type="number" min="1" max="120" value={duration} onChange={(event) => setDuration(event.target.value)} required /></label>
        <label className="check-row"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Plan enabled</label>
      </div>
      <label className="field"><span>Administrative reason</span><input minLength={8} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this pricing changing?" required /></label>
      <Notice error={error} />
      <FormButton pending={pending}>Save new plan version</FormButton>
      <ConfirmDialog busy={Boolean(pending)} open={confirm} title="Publish subscription pricing" message="This creates an audited, immutable plan version. Existing subscriptions keep their recorded dates; new purchases use the new server price and duration." confirmLabel={pending ? "Saving…" : "Save pricing"} onCancel={() => setConfirm(false)} onConfirm={save} />
    </form>
  );
}

function PlansSection({ operationsSession }) {
  const data = useAsyncData(() => adminControlApi.plans(), []);
  const canManage = hasOperationalCapability(operationsSession, "subscriptions.manage");
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  return (
    <section className="operations-workspace">
      {canManage && <PlanPriceEditor plans={data.data.results || []} onSaved={data.reload} />}
      <section className="panel list-panel">
        <div className="panel-title"><h2>Subscription plans</h2><span>{canManage ? "Configurable" : "Read only"}</span></div>
        {data.data.results?.length ? data.data.results.map((plan) => {
          const current = plan.versions?.find((version) => version.id === plan.current_version_id);
          const price = current?.prices?.[0];
          return (
            <article className="list-row" key={plan.id}>
              <span className="stat-icon"><Icon name="layers" /></span>
              <div>
                <h2>{current?.title || plan.code}</h2>
                <p>{humanize(plan.status)} · {price ? money(price.amount_minor, price.currency, price.currency_exponent) : "No published price"} · {price ? `${price.interval_count} ${price.interval}` : `${current?.trial_days || 0} trial days`}</p>
              </div>
              <span className="pill">{plan.product?.title}</span>
            </article>
          );
        }) : <EmptyState title="No plans" text="No subscription plans are available." />}
      </section>
    </section>
  );
}

export default function FinanceFeature({ operationsSession, initialTab = "payments" }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const canPayments = hasOperationalCapability(operationsSession, "payments.view");
  const canSubs = hasOperationalCapability(operationsSession, "subscriptions.view");

  const tabs = useMemo(() => [
    ...(canPayments ? [{ key: "payments", label: tr("tabFinancePayments"), icon: "coins" }] : []),
    ...(canSubs ? [{ key: "subscriptions", label: tr("tabFinanceSubscriptions"), icon: "layers" }] : []),
    ...(canSubs ? [{ key: "plans", label: tr("tabFinancePlans"), icon: "settings" }] : [])
  ], [canPayments, canSubs, tr]);

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab && tabs.some((item) => item.key === initialTab)) setTab(initialTab);
  }, [initialTab, tabs]);

  const active = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key || "payments";

  return (
    <div className="a3-stack">
      <AdminSubTabs label={tr("secFinance")} tabs={tabs} active={active} onChange={setTab} />
      {active === "payments" && <PaymentsConsole canManage={hasOperationalCapability(operationsSession, "payments.manage")} />}
      {active === "subscriptions" && (
        <div className="a3-stack">
          <SubscriptionsConsole canManage={hasOperationalCapability(operationsSession, "subscriptions.manage")} />
          <PlansSection operationsSession={operationsSession} />
        </div>
      )}
      {active === "plans" && <PlansSection operationsSession={operationsSession} />}
    </div>
  );
}
