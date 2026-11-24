import { useEffect, useMemo, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import FeedbackInbox from "../../pages/admin/FeedbackInbox.jsx";
import SubjectRequestsInbox from "../../pages/admin/SubjectRequestsInbox.jsx";
import { AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";
import { FormButton, Notice, Pager, humanize } from "./shared.jsx";

function CampaignForm({ onSaved }) {
  const [form, setForm] = useState({ audience: "all_users", title: "", body: "", send_in_app: true, send_email: false, scheduled_for: "", user_id: "", user_ids: "", plan_code: "", reason: "" });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);

  function update(key, value) { setForm((current) => ({ ...current, [key]: value })); }

  function audienceFilter() {
    if (form.audience === "user") return { user_id: form.user_id.trim() };
    if (form.audience === "selected_users") return { user_ids: form.user_ids.split(/[\s,]+/).filter(Boolean) };
    if (form.audience === "plan_users") return { plan_code: form.plan_code.trim() };
    return {};
  }

  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await adminControlApi.createCampaign({
        audience: form.audience,
        title: form.title,
        body: form.body,
        send_in_app: form.send_in_app,
        send_email: form.send_email,
        reason: form.reason,
        scheduled_for: form.scheduled_for ? new Date(form.scheduled_for).toISOString() : null,
        audience_filter: audienceFilter()
      });
      onSaved();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="panel operations-form" onSubmit={submit}>
      <div className="panel-title"><h2>New campaign</h2><span>Real recipients only</span></div>
      <label className="field">
        <span>Audience</span>
        <select value={form.audience} onChange={(event) => update("audience", event.target.value)}>
          {[["all_users", "All active users"], ["active_subscribers", "Active subscribers"], ["expired_subscribers", "Expired subscribers"], ["trial_users", "Trial users"], ["creators", "Creators"], ["user", "One user"], ["selected_users", "Selected users"], ["plan_users", "Users on a plan"]].map(([value, label]) => (
            <option value={value} key={value}>{label}</option>
          ))}
        </select>
      </label>
      {form.audience === "user" && <label className="field"><span>User UUID</span><input value={form.user_id} onChange={(event) => update("user_id", event.target.value)} required /></label>}
      {form.audience === "selected_users" && <label className="field"><span>User UUIDs</span><textarea value={form.user_ids} onChange={(event) => update("user_ids", event.target.value)} placeholder="One UUID per line or comma-separated" required /></label>}
      {form.audience === "plan_users" && <label className="field"><span>Plan code</span><input value={form.plan_code} onChange={(event) => update("plan_code", event.target.value)} required /></label>}
      <label className="field"><span>Title</span><input maxLength={160} value={form.title} onChange={(event) => update("title", event.target.value)} required /></label>
      <label className="field"><span>Message</span><textarea maxLength={320} value={form.body} onChange={(event) => update("body", event.target.value)} required /></label>
      <label className="field"><span>Scheduled delivery (optional)</span><input type="datetime-local" value={form.scheduled_for} onChange={(event) => update("scheduled_for", event.target.value)} /></label>
      <label className="check-row"><input type="checkbox" checked={form.send_in_app} onChange={(event) => update("send_in_app", event.target.checked)} /> In-app notification</label>
      <label className="check-row"><input type="checkbox" checked={form.send_email} onChange={(event) => update("send_email", event.target.checked)} /> Email where configured</label>
      <label className="field"><span>Administrative reason</span><input minLength={8} value={form.reason} onChange={(event) => update("reason", event.target.value)} required /></label>
      <Notice error={error} />
      <FormButton pending={pending}>Save campaign</FormButton>
    </form>
  );
}

function CampaignRow({ campaign, canManage, onChanged }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState("");
  const [audience, setAudience] = useState(null);

  async function preview() {
    setPending("preview");
    setError(null);
    try {
      setAudience(await adminControlApi.campaignAudience(campaign.id));
    } catch (failure) {
      setError(failure);
    } finally {
      setPending("");
    }
  }

  async function dispatch() {
    if (!audience) return;
    setPending("dispatch");
    setError(null);
    try {
      await adminControlApi.dispatchCampaign(campaign.id, reason, audience.recipient_count);
      onChanged();
    } catch (failure) {
      setError(failure);
    } finally {
      setPending("");
      setAudience(null);
    }
  }

  return (
    <article className="operations-campaign">
      <div>
        <h3>{campaign.title}</h3>
        <p>{humanize(campaign.audience)} · {humanize(campaign.status)} · {campaign.delivered_count} delivered · {campaign.failed_count} failed</p>
        <small>{campaign.body}</small>
      </div>
      {canManage && ["draft", "scheduled"].includes(campaign.status) && (
        <div>
          <input aria-label={`Reason to dispatch ${campaign.title}`} minLength={8} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Dispatch reason" />
          <button className="btn btn-soft compact" type="button" disabled={reason.trim().length < 8 || Boolean(pending)} onClick={preview}>
            {pending === "preview" ? "Checking audience…" : "Preview and dispatch"}
          </button>
          <Notice error={error} />
        </div>
      )}
      <ConfirmDialog
        busy={Boolean(pending)}
        open={Boolean(audience)}
        title="Dispatch campaign"
        message={`This campaign currently targets ${audience?.recipient_count ?? 0} recipients. Lock-in will record the dispatch and track each delivery.`}
        confirmLabel={pending === "dispatch" ? "Dispatching…" : "Dispatch"}
        onCancel={() => setAudience(null)}
        onConfirm={dispatch}
      />
    </article>
  );
}

function CampaignsPanel({ operationsSession }) {
  const [page, setPage] = useState(1);
  const [compose, setCompose] = useState(false);
  const data = useAsyncData(() => adminControlApi.campaigns({ page }), [page]);
  const canManage = hasOperationalCapability(operationsSession, "notifications.manage");

  return (
    <section className="operations-workspace">
      {canManage && (
        <button className="btn btn-primary" type="button" onClick={() => setCompose((open) => !open)}>
          <Icon name="megaphone" size={16} /> {compose ? "Close composer" : "Create campaign"}
        </button>
      )}
      {compose && <CampaignForm onSaved={() => { setCompose(false); data.reload(); }} />}
      {data.loading ? <LoadingPanel /> : data.error ? <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /> : (
        <>
          <section className="panel list-panel">
            <div className="panel-title"><h2>Notification campaigns</h2><span>{data.data.count}</span></div>
            {data.data.results.length ? data.data.results.map((campaign) => (
              <CampaignRow key={campaign.id} campaign={campaign} canManage={canManage} onChanged={data.reload} />
            )) : <EmptyState title="No campaigns" text="No administrative notification campaign has been created." />}
          </section>
          <Pager page={page} count={data.data.count} onPage={setPage} />
        </>
      )}
    </section>
  );
}

function ModerationReportDetail({ report, canManage, onClose, onUpdated }) {
  const [nextStatus, setNextStatus] = useState("triaged");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function transition() {
    setPending(true);
    setError(null);
    try {
      await adminControlApi.transitionModerationReport(report.id, { expected_revision: report.revision, status: nextStatus, resolution_notes: notes });
      setConfirm(false);
      onUpdated();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel operations-detail">
      <div className="panel-title">
        <h2>{report.target_label || humanize(report.target_type)}</h2>
        <button className="btn btn-soft compact" type="button" onClick={onClose}>Close</button>
      </div>
      <p>{report.description}</p>
      <p className="muted">Reported by {report.reporter_name} · {humanize(report.reason)} · {humanize(report.priority)}</p>
      {canManage && (
        <form className="operations-form" onSubmit={(event) => { event.preventDefault(); setConfirm(true); }}>
          <label className="field"><span>Moderation status</span><select value={nextStatus} onChange={(event) => setNextStatus(event.target.value)}>{["triaged", "in_progress", "resolved", "rejected"].map((value) => <option value={value} key={value}>{humanize(value)}</option>)}</select></label>
          <label className="field"><span>Resolution note</span><textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={4000} /></label>
          <Notice error={error} />
          <FormButton pending={pending}>Apply moderation decision</FormButton>
        </form>
      )}
      <ConfirmDialog busy={Boolean(pending)} open={confirm} title="Confirm moderation decision" message="Lock-in will validate the report revision and authorization, record moderation history, and create a platform audit event." confirmLabel={pending ? "Applying…" : "Apply decision"} onCancel={() => setConfirm(false)} onConfirm={transition} />
    </section>
  );
}

function ReportsPanel({ operationsSession }) {
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState(null);
  const data = useAsyncData(() => adminControlApi.moderationReports({ status }), [status]);
  const canManage = hasOperationalCapability(operationsSession, "moderation.manage");
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  return (
    <section className="operations-workspace">
      <label className="field">
        <span>Report status</span>
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {["open", "triaged", "in_progress", "resolved", "rejected", "duplicate"].map((value) => (
            <option value={value} key={value}>{humanize(value)}</option>
          ))}
        </select>
      </label>
      <section className="panel list-panel">
        <div className="panel-title"><h2>Reports and moderation</h2><span>Cursor-paginated</span></div>
        {data.data.results?.length ? data.data.results.map((report) => (
          <button className="operations-row" type="button" key={report.id} onClick={() => setSelected(report)}>
            <span className="stat-icon"><Icon name="messages" /></span>
            <span><b>{report.target_label || humanize(report.target_type)}</b><small>{humanize(report.reason)} · {humanize(report.status)} · {humanize(report.priority)}</small></span>
            <Icon name="chevron-right" />
          </button>
        )) : <EmptyState title="No reports found" text="No report matches this server-side moderation filter." />}
      </section>
      {selected && <ModerationReportDetail report={selected} canManage={canManage} onClose={() => setSelected(null)} onUpdated={() => { setSelected(null); data.reload(); }} />}
    </section>
  );
}

export default function CommunicationFeature({ operationsSession, initialTab = "campaigns" }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const canNotifications = hasOperationalCapability(operationsSession, "notifications.view");
  const canModeration = hasOperationalCapability(operationsSession, "moderation.view");
  const canManageMod = hasOperationalCapability(operationsSession, "moderation.manage");

  const tabs = useMemo(() => [
    ...(canNotifications ? [{ key: "campaigns", label: tr("tabCommCampaigns"), icon: "bell" }] : []),
    ...(canModeration ? [{ key: "suggestions", label: tr("tabCommSuggestions"), icon: "messages" }] : []),
    ...(canModeration ? [{ key: "reports", label: tr("tabCommReports"), icon: "alert-triangle" }] : [])
  ], [canNotifications, canModeration, tr]);

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab && tabs.some((item) => item.key === initialTab)) setTab(initialTab);
  }, [initialTab, tabs]);

  const active = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key || "campaigns";

  return (
    <div className="a3-stack">
      <AdminSubTabs label={tr("secCommunication")} tabs={tabs} active={active} onChange={setTab} />
      {active === "campaigns" && <CampaignsPanel operationsSession={operationsSession} />}
      {active === "suggestions" && (
        <div className="a3-stack">
          <SubjectRequestsInbox canManage={canManageMod} />
          <FeedbackInbox canManage={canManageMod} />
        </div>
      )}
      {active === "reports" && <ReportsPanel operationsSession={operationsSession} />}
    </div>
  );
}
