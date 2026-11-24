import { useEffect, useMemo, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData } from "../../hooks/useAsyncData.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { AdminBadge, AdminCard, AdminSubTabs } from "../components/AdminUi.jsx";
import { createAdmin3Translator } from "../lib/admin3I18n.js";
import { FormButton, Notice, Pager, humanize, shortDate } from "./shared.jsx";

function SystemStatusPanel() {
  const data = useAsyncData(() => adminControlApi.systemHealth(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const health = data.data;
  return (
    <section className="operations-workspace">
      <div className="creator-page-tools">
        <div>
          <p>Platform health</p>
          <h2>{health.status === "ok" ? "All core systems operational" : "Some systems need attention"}</h2>
          <span>Checked {shortDate(health.checked_at)}. Infrastructure details are intentionally redacted.</span>
        </div>
        <span className={`creator-health-summary is-${health.status}`}>
          <Icon name={health.status === "ok" ? "check" : "alert-triangle"} size={18} />
          {humanize(health.status)}
        </span>
      </div>
      <section className="creator-health-grid">
        {health.components.map((component) => (
          <article className="creator-panel" key={component.code}>
            <span className={`creator-component-icon is-${component.status}`}>
              <Icon name={component.status === "ok" || component.status === "configured" ? "check" : component.status === "unavailable" ? "alert-triangle" : "activity"} size={19} />
            </span>
            <div>
              <h3>{humanize(component.code)}</h3>
              <p>{component.freshness ? `Fresh as of ${shortDate(component.freshness)}` : component.status === "not_configured" ? "Optional provider not configured" : "Safe operational check"}</p>
            </div>
            <span className={`creator-badge is-${component.status}`}>{humanize(component.status)}</span>
          </article>
        ))}
      </section>
    </section>
  );
}

function AuditLogPanel() {
  const [page, setPage] = useState(1);
  const [domain, setDomain] = useState("");
  const data = useAsyncData(() => adminControlApi.audit({ page, domain }), [page, domain]);
  if (data.loading) return <LoadingPanel variant="admin-list" />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  return (
    <section className="operations-workspace">
      <div className="creator-page-tools">
        <div><p>Immutable history</p><h2>Administrative activity</h2><span>Reasons and actors are recorded.</span></div>
        <label className="field">
          <span>Domain</span>
          <select value={domain} onChange={(event) => { setDomain(event.target.value); setPage(1); }}>
            <option value="">All domains</option>
            {["accounts", "subscriptions", "payments", "content", "notifications", "configuration", "automation"].map((value) => (
              <option value={value} key={value}>{humanize(value)}</option>
            ))}
          </select>
        </label>
      </div>
      <section className="creator-panel list-panel">
        <div className="creator-panel-heading"><div><p>Audit log</p><h2>Recorded actions</h2></div><span>{formatNumber(data.data.count)} records</span></div>
        {data.data.results.length ? data.data.results.map((record) => (
          <article className="list-row" key={record.id}>
            <span className="stat-icon"><Icon name="activity" /></span>
            <div><h2>{humanize(record.action)}</h2><p>{record.actor_name || "System"} · {record.reason} · {shortDate(record.occurred_at)}</p></div>
            <span className="pill">{record.domain}</span>
          </article>
        )) : <EmptyState title="No audit records" text="No audit event is visible for this filter and permission." />}
      </section>
      <Pager page={page} count={data.data.count} onPage={setPage} />
    </section>
  );
}

function RolesMatrixPanel() {
  const data = useAsyncData(() => adminControlApi.roleCatalog(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const roles = data.data.operational_roles || [];
  return (
    <AdminCard title="Operational Roles & Capabilities" subtitle="Server-enforced least-privilege matrix">
      <div className="a3-table-wrap">
        <table className="a3-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Code</th>
              <th>Capabilities</th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.code}>
                <td><strong>{role.name}</strong></td>
                <td><code>{role.code}</code></td>
                <td>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                    {(role.capabilities || []).map((cap) => (
                      <AdminBadge key={cap} tone="accent">{cap}</AdminBadge>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminCard>
  );
}

function ConfigurationEditor({ entry, onSaved }) {
  const [value, setValue] = useState(entry.value);
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => { setValue(entry.value); }, [entry.value, entry.version]);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await adminControlApi.updateConfiguration(entry.key, { value, expectedVersion: entry.version, changeReason: reason });
      setReason("");
      setConfirm(false);
      onSaved();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  const control = entry.value_type === "boolean"
    ? <label className="check-row"><input type="checkbox" checked={Boolean(value)} onChange={(event) => setValue(event.target.checked)} /> Enabled</label>
    : <input type={entry.value_type === "integer" ? "number" : "text"} value={value ?? ""} min={entry.minimum ?? undefined} max={entry.maximum ?? undefined} onChange={(event) => setValue(entry.value_type === "integer" ? Number(event.target.value) : event.target.value)} />;

  return (
    <details className="operations-setting" key={entry.key}>
      <summary>
        <span><strong>{entry.name || entry.key}</strong><small>Version {entry.version}{entry.updated_at ? ` · Updated ${shortDate(entry.updated_at)}` : ""}</small></span>
        <Icon name="chevron-right" size={18} />
      </summary>
      <div className="operations-setting-detail">
        <p>{entry.description || entry.key}</p>
        <form className="operations-setting-form" onSubmit={(event) => { event.preventDefault(); setConfirm(true); }}>
          <label className="field"><span>Value</span>{control}</label>
          <label className="field"><span>Administrative reason</span><input minLength={8} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} required /></label>
          <Notice error={error} />
          <FormButton pending={pending} className="btn btn-soft compact">Save</FormButton>
        </form>
      </div>
      <ConfirmDialog busy={Boolean(pending)} open={confirm} title="Confirm platform setting" message="Lock-in will validate this typed setting, reject a stale version, and create an immutable audit record." confirmLabel={pending ? "Saving…" : "Save setting"} onCancel={() => setConfirm(false)} onConfirm={save} />
    </details>
  );
}

function SettingsPanel({ operationsSession }) {
  const data = useAsyncData(() => adminControlApi.configurations(), []);
  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;
  const entries = data.data.results || data.data;
  const canManage = hasOperationalCapability(operationsSession, "configuration.manage");
  return (
    <section className="panel list-panel">
      <div className="panel-title"><h2>Platform settings</h2><span>{canManage ? "Controlled changes" : "Read only"}</span></div>
      {Array.isArray(entries) && entries.length ? entries.map((entry) => (
        canManage
          ? <ConfigurationEditor key={entry.key} entry={entry} onSaved={data.reload} />
          : <article className="list-row" key={entry.key}><span className="stat-icon"><Icon name="settings" /></span><div><h2>{entry.name || entry.key}</h2><p>{entry.description || entry.key}</p></div><span className="pill">{String(entry.value)}</span></article>
      )) : <EmptyState title="No settings available" text="No non-secret configuration entries are available for this role." />}
    </section>
  );
}

function ExportsPanel() {
  const data = useAsyncData(() => adminControlApi.reports(), []);
  const [status, setStatus] = useState("");
  const [error, setError] = useState(null);

  async function download(report, format) {
    setStatus(`${report.code}:${format}`);
    setError(null);
    try {
      const preview = await adminControlApi.previewReport(report.code, {}, format);
      const blob = await adminControlApi.executeReport(preview.id, preview.confirmation_token);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${report.code}.${format}`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setStatus("");
    }
  }

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  return (
    <section className="panel list-panel">
      <div className="panel-title"><h2>Secure exports</h2><span>CSV or Excel</span></div>
      <Notice error={error} />
      {data.data.results?.length ? data.data.results.map((report) => (
        <article className="list-row" key={report.code}>
          <span className="stat-icon"><Icon name="file" /></span>
          <div><h2>{report.name}</h2><p>{report.description}</p></div>
          <div className="operations-actions">
            <button className="btn btn-soft compact" type="button" disabled={Boolean(status)} onClick={() => download(report, "csv")}>{status === `${report.code}:csv` ? "Preparing…" : "CSV"}</button>
            <button className="btn btn-outline compact" type="button" disabled={Boolean(status)} onClick={() => download(report, "xlsx")}>{status === `${report.code}:xlsx` ? "Preparing…" : "Excel"}</button>
          </div>
        </article>
      )) : <EmptyState title="No exports available" text="No export report is granted to this operational role." />}
    </section>
  );
}

export default function SystemSecurityFeature({ operationsSession, initialTab = "health" }) {
  const { locale } = useI18n();
  const tr = useMemo(() => createAdmin3Translator(locale), [locale]);
  const canHealth = hasOperationalCapability(operationsSession, "system_health.view");
  const canAudit = hasOperationalCapability(operationsSession, "audit.view");
  const canRoles = hasOperationalCapability(operationsSession, "operational_roles.manage");
  const canConfig = hasOperationalCapability(operationsSession, "configuration.view");
  const canExports = hasOperationalCapability(operationsSession, "reports.export");

  const tabs = useMemo(() => [
    ...(canHealth ? [{ key: "health", label: tr("tabSysHealth"), icon: "activity" }] : []),
    ...(canAudit ? [{ key: "audit", label: tr("tabSysAudit"), icon: "activity" }] : []),
    ...(canRoles ? [{ key: "roles", label: tr("tabSysRoles"), icon: "user" }] : []),
    ...(canConfig ? [{ key: "config", label: tr("tabSysConfig"), icon: "settings" }] : []),
    ...(canExports ? [{ key: "exports", label: tr("tabSysExports"), icon: "file" }] : [])
  ], [canHealth, canAudit, canRoles, canConfig, canExports, tr]);

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    if (initialTab && tabs.some((item) => item.key === initialTab)) setTab(initialTab);
  }, [initialTab, tabs]);

  const active = tabs.some((item) => item.key === tab) ? tab : tabs[0]?.key || "health";

  return (
    <div className="a3-stack">
      <AdminSubTabs label={tr("secSystem")} tabs={tabs} active={active} onChange={setTab} />
      {active === "health" && <SystemStatusPanel />}
      {active === "audit" && <AuditLogPanel />}
      {active === "roles" && <RolesMatrixPanel />}
      {active === "config" && <SettingsPanel operationsSession={operationsSession} />}
      {active === "exports" && <ExportsPanel />}
    </div>
  );
}
