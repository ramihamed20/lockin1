import { useEffect, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { hasOperationalCapability } from "../../lib/authz.js";
import { Icon } from "../../lib/icons.jsx";
import { useAsyncData, useDebouncedValue } from "../../hooks/useAsyncData.js";
import { AdminDrawer } from "../../components/shared/AdminDrawer.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel, Tab, TabList } from "../../components/ui/index.jsx";
import { formatNumber } from "../../lib/i18n.js";
import { FormButton, Notice, Pager, SearchBar, humanize, money, shortDate } from "./shared.jsx";

function RoleAccessManager({ user, onUpdated }) {
  const data = useAsyncData(
    () => Promise.all([adminControlApi.roleCatalog(), adminControlApi.userCapabilities(user.id)]).then(([catalog, capabilities]) => ({ catalog, capabilities })),
    [user.id]
  );
  const [selectedRoles, setSelectedRoles] = useState(user.operational_roles || []);
  const [selectedCapabilities, setSelectedCapabilities] = useState([]);
  const [selectedProductRoles, setSelectedProductRoles] = useState(user.product_roles || []);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(null);

  useEffect(() => {
    if (data.data) {
      setSelectedCapabilities(data.data.capabilities.direct_capabilities.map((item) => item.code));
      setSelectedRoles(user.operational_roles || []);
      setSelectedProductRoles(user.product_roles || []);
    }
  }, [data.data, user.operational_roles, user.product_roles]);

  function toggle(value, values, setValues) {
    setValues(values.includes(value) ? values.filter((item) => item !== value) : [...values, value]);
  }

  async function save(kind) {
    setPending(kind);
    setError(null);
    try {
      if (kind === "operational") await adminControlApi.updateOperationalRoles(user.id, selectedRoles, reason);
      if (kind === "capabilities") await adminControlApi.updateUserCapabilities(user.id, selectedCapabilities, reason);
      if (kind === "product") await adminControlApi.userAction(user.id, { action: "replace_product_roles", roles: selectedProductRoles.filter((role) => role !== "student"), reason });
      setConfirm(null);
      onUpdated();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending("");
    }
  }

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  return (
    <section className="operations-inline-panel operations-role-manager">
      <h3>Roles and direct capabilities</h3>
      <p>Role bundles and exceptional direct grants are both enforced. Unknown permissions are denied by default.</p>
      <label className="field">
        <span>Reason for access change</span>
        <input minLength={8} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Why is this access required?" />
      </label>
      <Notice error={error} />
      <div className="operations-check-grid">
        <fieldset>
          <legend>Operational roles</legend>
          {data.data.catalog.operational_roles.map((role) => (
            <label className="check-row" key={role.code}>
              <input type="checkbox" checked={selectedRoles.includes(role.code)} onChange={() => toggle(role.code, selectedRoles, setSelectedRoles)} /> {role.name}
            </label>
          ))}
          <button className="btn btn-soft compact" type="button" disabled={reason.trim().length < 8 || Boolean(pending)} onClick={() => setConfirm("operational")}>Save operational roles</button>
        </fieldset>
        <fieldset>
          <legend>Product roles</legend>
          {data.data.catalog.product_roles.filter((role) => role !== "student").map((role) => (
            <label className="check-row" key={role}>
              <input type="checkbox" checked={selectedProductRoles.includes(role)} onChange={() => toggle(role, selectedProductRoles, setSelectedProductRoles)} /> {humanize(role)}
            </label>
          ))}
          <button className="btn btn-soft compact" type="button" disabled={reason.trim().length < 8 || Boolean(pending)} onClick={() => setConfirm("product")}>Save product roles</button>
        </fieldset>
      </div>
      <details>
        <summary>Exceptional direct capabilities ({selectedCapabilities.length})</summary>
        <div className="operations-check-grid">
          {data.data.capabilities.catalog.map((capability) => (
            <label className="check-row" key={capability.code}>
              <input type="checkbox" checked={selectedCapabilities.includes(capability.code)} onChange={() => toggle(capability.code, selectedCapabilities, setSelectedCapabilities)} /> {capability.name}
            </label>
          ))}
        </div>
        <button className="btn btn-soft compact" type="button" disabled={reason.trim().length < 8 || Boolean(pending)} onClick={() => setConfirm("capabilities")}>Save direct capabilities</button>
      </details>
      <ConfirmDialog
        busy={Boolean(pending)}
        open={Boolean(confirm)}
        title="Confirm access change"
        message="Lock-in will validate the role or capability assignment, protect the final platform administrator, and write an immutable audit record."
        confirmLabel={pending ? "Saving…" : "Confirm"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => save(confirm)}
      />
    </section>
  );
}

function EntitlementInspector({ userId, canManage }) {
  const data = useAsyncData(() => adminControlApi.userEntitlements(userId), [userId]);
  const [entitlementCode, setEntitlementCode] = useState("focus.workspace");
  const [endsAt, setEndsAt] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);

  async function grant() {
    setPending(true);
    setError(null);
    try {
      await adminControlApi.grantEntitlement(userId, {
        entitlement_code: entitlementCode,
        ends_at: endsAt ? new Date(endsAt).toISOString() : null,
        reason
      });
      setReason("");
      setConfirm(false);
      data.reload();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  if (data.loading) return <LoadingPanel />;
  if (data.error) return <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />;

  return (
    <section className="operations-inline-panel">
      <div className="panel-title"><h3>Focus and entitlement inspector</h3><span>Server authority</span></div>
      {data.data.effective_permissions.map((entry) => (
        <p key={entry.code}><b>{entry.code}</b>: {entry.allowed ? "Allowed" : "Denied"} · {entry.reason}{entry.expires_at ? ` · ends ${shortDate(entry.expires_at)}` : ""}</p>
      ))}
      <details>
        <summary>Active and historical grants ({data.data.grants.length})</summary>
        {data.data.grants.map((grantItem) => (
          <p key={grantItem.id}>{grantItem.entitlement?.code || grantItem.entitlement_code} · {humanize(grantItem.status)} · {humanize(grantItem.source_type)}{grantItem.ends_at ? ` · ends ${shortDate(grantItem.ends_at)}` : ""}</p>
        ))}
      </details>
      {canManage && (
        <form className="operations-form" onSubmit={(event) => { event.preventDefault(); setConfirm(true); }}>
          <label className="field"><span>Entitlement code</span><input value={entitlementCode} onChange={(event) => setEntitlementCode(event.target.value)} required /></label>
          <label className="field"><span>Expiry (optional)</span><input type="datetime-local" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} /></label>
          <label className="field"><span>Administrative reason</span><input minLength={8} value={reason} onChange={(event) => setReason(event.target.value)} required /></label>
          <Notice error={error} />
          <FormButton pending={pending}>Grant entitlement</FormButton>
        </form>
      )}
      <ConfirmDialog
        busy={Boolean(pending)}
        open={confirm}
        title="Confirm entitlement grant"
        message="Lock-in will validate the entitlement definition, calculate effective access, and record an immutable audit event."
        confirmLabel={pending ? "Working…" : "Grant access"}
        onCancel={() => setConfirm(false)}
        onConfirm={grant}
      />
    </section>
  );
}

function UserDetail({ userId, operationsSession, onClose }) {
  const detail = useAsyncData(() => adminControlApi.user(userId), [userId]);
  const [section, setSection] = useState("profile");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const [confirm, setConfirm] = useState(null);

  async function run(action, extra = {}) {
    if (pending) return;
    setPending(action);
    setError(null);
    try {
      await adminControlApi.userAction(userId, { action, reason, ...extra });
      detail.reload();
      setConfirm(null);
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(null);
    }
  }

  if (detail.loading || detail.error) {
    return (
      <AdminDrawer onClose={onClose} labelledBy="student-detail-title">
        <header>
          <h2 id="student-detail-title">Student details</h2>
          <button className="btn btn-soft" type="button" onClick={onClose}>Close</button>
        </header>
        {detail.loading ? <LoadingPanel variant="admin-detail" /> : <ErrorPanel message={detail.errorDetails || detail.error} onRetry={detail.reload} />}
      </AdminDrawer>
    );
  }

  const user = detail.data;
  const canManage = hasOperationalCapability(operationsSession, "users.manage");
  const canManageRoles = hasOperationalCapability(operationsSession, "operational_roles.manage");
  const actionReady = canManage && !pending && reason.trim().length >= 8;

  return (
    <AdminDrawer onClose={onClose} busy={Boolean(pending)} labelledBy="student-detail-title">
      <header>
        <div>
          <span className={`creator-badge is-${user.status}`}>{humanize(user.status)}</span>
          <h2 id="student-detail-title">{user.full_name || user.email}</h2>
          <p>{user.email}</p>
        </div>
        <button className="btn btn-soft compact" type="button" onClick={onClose}><Icon name="x" size={17} />Close</button>
      </header>
      <TabList className="creator-detail-tabs" label="Student details" variant="tint" value={section} onChange={setSection}>
        {[["profile", "Profile"], ["subscriptions", "Subscription"], ["usage", "Usage"], ["access", "Access"]].map(([key, label]) => (
          <Tab key={key} value={key}>{label}</Tab>
        ))}
      </TabList>
      <Notice error={error} />

      {section === "profile" && (
        <div className="creator-detail-section">
          <div className="operations-detail-grid">
            <div>
              <h3>Identity</h3>
              <p>{user.email_verified ? "Verified email" : "Unverified email"}</p>
              <p>{user.cohort?.title || "No cohort assigned"}</p>
              <p>Joined {shortDate(user.date_joined)}</p>
            </div>
            <div>
              <h3>Account</h3>
              <p>{humanize(user.preferred_language)} language</p>
              <p>{user.sessions.length} recorded sessions</p>
              <p>{user.product_roles.join(", ") || "student"}</p>
            </div>
          </div>
          {user.sessions.length > 0 && (
            <section className="operations-inline-panel">
              <h3>Sessions</h3>
              {user.sessions.slice(0, 6).map((session) => (
                <div className="creator-session-row" key={session.id}>
                  <span><strong>{session.device_label}</strong><small>Seen {shortDate(session.last_seen_at)}</small></span>
                  {canManage && <button className="btn btn-soft compact" type="button" disabled={!actionReady} onClick={() => setConfirm({ action: "logout_session", extra: { session_id: session.id } })}>Log out</button>}
                </div>
              ))}
            </section>
          )}
          {canManage && (
            <section className="operations-inline-panel creator-account-actions">
              <h3>Account controls</h3>
              <label className="field">
                <span>Administrative reason</span>
                <input value={reason} minLength={8} maxLength={500} onChange={(event) => setReason(event.target.value)} placeholder="At least 8 characters; saved to audit history" />
              </label>
              <div className="operations-actions">
                <button className="btn btn-outline compact" type="button" disabled={!actionReady} onClick={() => setConfirm({ action: user.status === "active" ? "suspend" : "reactivate" })}>{user.status === "active" ? "Suspend" : "Restore"}</button>
                <button className="btn btn-soft compact" type="button" disabled={!actionReady} onClick={() => setConfirm({ action: user.email_verified ? "unverify_email" : "verify_email" })}>{user.email_verified ? "Unverify email" : "Verify email"}</button>
                <button className="btn btn-soft compact" type="button" disabled={!actionReady} onClick={() => setConfirm({ action: "password_reset" })}>Send password reset</button>
                <button className="btn btn-soft compact" type="button" disabled={!actionReady} onClick={() => setConfirm({ action: "logout_all" })}>Log out all</button>
                <button className="btn btn-danger compact" type="button" disabled={!actionReady || user.status === "deleted"} onClick={() => setConfirm({ action: "soft_delete" })}>Deactivate</button>
              </div>
            </section>
          )}
        </div>
      )}

      {section === "subscriptions" && (
        <div className="creator-detail-section">
          {user.subscriptions.length ? user.subscriptions.map((subscription) => (
            <article className="creator-detail-record" key={subscription.id}>
              <div><strong>{subscription.plan_title || subscription.plan_code}</strong><small>{humanize(subscription.status)}</small></div>
              <span>{subscription.remaining_days ?? "—"} days left</span>
            </article>
          )) : <EmptyState title="No subscriptions" text="This student has no subscription records." />}
          {user.purchases?.length > 0 && (
            <section className="operations-inline-panel">
              <h3>Recent purchases</h3>
              {user.purchases.slice(0, 5).map((purchase) => (
                <p key={purchase.id}>{money(purchase.amount_minor, purchase.currency, purchase.currency_exponent)} · {humanize(purchase.status)} · {shortDate(purchase.created_at)}</p>
              ))}
            </section>
          )}
        </div>
      )}

      {section === "usage" && (
        <div className="creator-detail-section">
          <div className="operations-detail-grid">
            <div><h3>Focus sessions</h3><strong>{formatNumber(user.learning_activity.focus_sessions.length)}</strong><p>Recent records available</p></div>
            <div><h3>Assessments</h3><strong>{formatNumber(user.assessments.attempts.length)}</strong><p>{formatNumber(user.assessments.results.length)} recent results</p></div>
          </div>
          {user.learning_activity.progress?.length ? (
            <section className="operations-inline-panel">
              <h3>Recent learning progress</h3>
              {user.learning_activity.progress.slice(0, 8).map((entry) => (
                <div className="creator-session-row" key={entry.learning_object_id}>
                  <span><strong>{entry.learning_object__published_version__title || "Learning material"}</strong><small>{humanize(entry.status)} · {entry.completion_percent}%</small></span>
                  <small>{shortDate(entry.updated_at)}</small>
                </div>
              ))}
            </section>
          ) : <EmptyState title="No recent learning activity" text="Usage will appear after the student studies published material." />}
        </div>
      )}

      {section === "access" && (
        <div className="creator-detail-section">
          <EntitlementInspector userId={userId} canManage={canManage} />
          {canManageRoles && <RoleAccessManager user={user} onUpdated={detail.reload} />}
        </div>
      )}

      <ConfirmDialog
        busy={Boolean(pending)}
        open={Boolean(confirm)}
        title="Confirm administrative action"
        message={`Lock-in will ${humanize(confirm?.action)} this account and record the stated reason in the immutable audit log.`}
        confirmLabel={pending ? "Working…" : "Confirm"}
        onCancel={() => setConfirm(null)}
        onConfirm={() => run(confirm.action, confirm.extra)}
      />
    </AdminDrawer>
  );
}

export default function StudentsFeature({ operationsSession, initialQuery = "" }) {
  const [query, setQuery] = useState(initialQuery);
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [ordering, setOrdering] = useState("-date_joined");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);

  useEffect(() => { setQuery(initialQuery); setPage(1); }, [initialQuery]);
  const searchQuery = useDebouncedValue(query.trim());
  const list = useAsyncData(
    (signal) => adminControlApi.users({ page, query: searchQuery, status, role, ordering, signal }),
    [page, searchQuery, status, role, ordering],
    { keepPreviousData: true, retainOnError: true }
  );

  return (
    <section className="operations-workspace">
      <div className="creator-filter-bar">
        <SearchBar label="Search students" value={query} onChange={(value) => { setQuery(value); setPage(1); }} placeholder="Name or email" />
        <label className="field">
          <span>Status</span>
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="deleted">Deactivated</option>
          </select>
        </label>
        <label className="field">
          <span>Role</span>
          <select value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}>
            <option value="">All roles</option>
            <option value="student">Student</option>
            <option value="creator">Creator</option>
            <option value="moderator">Moderator</option>
            <option value="administrator">Administrator</option>
          </select>
        </label>
        <label className="field">
          <span>Sort</span>
          <select value={ordering} onChange={(event) => { setOrdering(event.target.value); setPage(1); }}>
            <option value="-date_joined">Newest</option>
            <option value="date_joined">Oldest</option>
            <option value="full_name">Name</option>
            <option value="email">Email</option>
          </select>
        </label>
      </div>
      {list.loading ? <LoadingPanel variant="admin-list" /> : list.error && !list.data ? <ErrorPanel message={list.errorDetails || list.error} onRetry={list.reload} /> : (
        <>
          {list.error && <ErrorPanel message={list.errorDetails || list.error} onRetry={list.reload} />}
          <section className="creator-panel creator-table-panel">
            <div className="creator-panel-heading">
              <div><p>Directory</p><h2>Students</h2></div>
              <span>{formatNumber(list.data.count)} records</span>
            </div>
            {list.data.results.length ? (
              <div className={`creator-table-wrap${list.refreshing ? " is-refreshing" : ""}`} aria-busy={list.refreshing || undefined}>
                <table className="creator-table">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Status</th>
                      <th>Cohort</th>
                      <th>Roles</th>
                      <th>Joined</th>
                      <th><span className="visually-hidden">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.results.map((user) => (
                      <tr key={user.id}>
                        <td className="is-identity"><strong>{user.full_name || "Unnamed account"}</strong><small>{user.email}</small></td>
                        <td data-label="Status"><span className={`creator-badge is-${user.status}`}>{humanize(user.status)}</span></td>
                        <td data-label="Cohort">{user.cohort?.title || "—"}</td>
                        <td data-label="Roles">{user.product_roles.join(", ") || "Student"}</td>
                        <td data-label="Joined">{shortDate(user.date_joined)}</td>
                        <td className="is-actions">
                          <button className="btn btn-soft compact" type="button" onClick={(event) => { event.currentTarget.focus(); setSelected(user.id); }}>
                            View <Icon name="chevron-right" size={15} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <EmptyState title="No students found" text="No account matched these server-side filters." />}
          </section>
          <Pager page={page} count={list.data.count} onPage={setPage} />
        </>
      )}
      {selected && <UserDetail key={selected} userId={selected} operationsSession={operationsSession} onClose={() => setSelected(null)} />}
    </section>
  );
}
