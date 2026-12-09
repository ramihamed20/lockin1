/**
 * Admin console for Lock-in promotional and free-subscription codes.
 *
 * Supports creating 25%, 50%, and 75% discount codes as well as free
 * subscription codes tied to any active plan (with optional custom duration),
 * inspecting redemptions, and disabling/re-enabling codes.
 */
import { useCallback, useState } from "react";
import { adminControlApi } from "../../api/adminControl.js";
import { useAsyncData, useDebouncedValue } from "../../hooks/useAsyncData.js";
import { formatDateTime, formatNumber } from "../../lib/i18n.js";
import { Icon } from "../../lib/icons.jsx";
import { ConfirmDialog } from "../../components/shared/ConfirmDialog.jsx";
import { EmptyState, ErrorPanel, LoadingPanel } from "../../components/ui/index.jsx";
import { QueueDetail } from "./QueueDetail.jsx";
import { QueueRefreshStatus, QueueSkeleton } from "./QueueLoading.jsx";

const PRESETS = [
  { id: "discount_25", label: "25% Discount", kind: "discount", discountPercent: 25 },
  { id: "discount_50", label: "50% Discount", kind: "discount", discountPercent: 50 },
  { id: "discount_75", label: "75% Discount", kind: "discount", discountPercent: 75 },
  { id: "free_subscription", label: "Free Subscription", kind: "free_subscription", discountPercent: null }
];

const KIND_FILTERS = [
  ["", "All types"],
  ["discount", "Discount"],
  ["free_subscription", "Free subscription"]
];

const STATUS_FILTERS = [
  ["", "All statuses"],
  ["active", "Active"],
  ["disabled", "Disabled"]
];

function stateTone(state) {
  if (state === "active") return "approved";
  if (state === "disabled" || state === "expired") return "rejected";
  return "pending";
}

function stateLabel(state) {
  return {
    active: "Active",
    disabled: "Disabled",
    expired: "Expired",
    exhausted: "Used up"
  }[state] || state || "—";
}

function benefitLabel(item) {
  if (item.kind === "discount") {
    const scope = item.plan_title ? ` · ${item.plan_title}` : " · Any plan";
    return `${item.discount_percent}% off${scope}`;
  }
  const duration = item.duration_days ? ` (${item.duration_days}d)` : "";
  return `Free: ${item.plan_title || item.plan_code || "Plan"}${duration}`;
}

function copyText(text) {
  if (navigator?.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => {});
  }
  return Promise.resolve();
}

function Metric({ label, value, hint = "", tone = "neutral", icon }) {
  return (
    <article className={`ops-metric is-${tone}`}>
      <span className="ops-metric-icon"><Icon name={icon} size={18} /></span>
      <div>
        <p>{label}</p>
        <strong>{value}</strong>
        {hint && <small>{hint}</small>}
      </div>
    </article>
  );
}

function planOptionLabel(plan) {
  const current = plan.versions?.find((version) => version.id === plan.current_version_id);
  const title = current?.title || plan.code;
  const fixedEnd = current?.terms?.fixed_period_ends_at;
  const activePrice = (current?.prices || []).find((price) => price.status === "active") || current?.prices?.[0];
  const parts = [title];
  if (plan.product?.title) parts.push(plan.product.title);
  if (fixedEnd) {
    parts.push(`until ${String(fixedEnd).slice(0, 10)}`);
  } else if (activePrice) {
    parts.push(`${activePrice.interval_count} ${activePrice.interval}`);
  }
  return parts.join(" · ");
}

function CodeCreateForm({ plans, plansLoading = false, onCreated }) {
  const activePlans = (plans || []).filter((plan) => plan.status === "active" && plan.current_version_id);
  const [preset, setPreset] = useState("discount_25");
  const [planId, setPlanId] = useState("");
  const [durationDays, setDurationDays] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [maxUses, setMaxUses] = useState("1");
  const [expiresAt, setExpiresAt] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const [createdBatch, setCreatedBatch] = useState([]);
  const [copiedId, setCopiedId] = useState("");

  const activePreset = PRESETS.find((item) => item.id === preset) || PRESETS[0];
  const isFree = activePreset.kind === "free_subscription";
  const effectivePlanId = planId;
  const qtyNumber = Math.max(1, Math.min(100, Number(quantity) || 1));

  async function submit(event) {
    event.preventDefault();
    if (isFree && !effectivePlanId) {
      setError({ message: "Select which free subscription plan this code will grant." });
      return;
    }
    setPending(true);
    setError(null);
    try {
      const body = {
        kind: activePreset.kind,
        discount_percent: activePreset.discountPercent,
        plan_id: effectivePlanId || null,
        duration_days: isFree && durationDays.trim() ? Number(durationDays) : null,
        code: qtyNumber === 1 ? customCode.trim() : "",
        quantity: qtyNumber,
        max_uses: Math.max(1, Number(maxUses) || 1),
        expires_at: expiresAt ? new Date(expiresAt).toISOString() : null,
        note: note.trim(),
        reason: reason.trim()
      };
      const response = await adminControlApi.createLockinCodes(body);
      setCreatedBatch(response.results || []);
      setCustomCode("");
      setNote("");
      setReason("");
      onCreated?.();
    } catch (requestError) {
      setError(requestError);
    } finally {
      setPending(false);
    }
  }

  function handleCopy(value, id) {
    void copyText(value);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((current) => (current === id ? "" : current)), 1600);
  }

  return (
    <form className="panel operations-form" onSubmit={submit}>
      <div className="panel-title">
        <div>
          <p className="eyebrow">Create Lock-in codes</p>
          <h2>Discount &amp; free subscription codes</h2>
        </div>
        <span>25% · 50% · 75% · Free</span>
      </div>

      <div className="ops-filter-tabs" role="radiogroup" aria-label="Lock-in code type">
        {PRESETS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`ops-filter-tab${preset === item.id ? " is-active" : ""}`}
            aria-pressed={preset === item.id}
            onClick={() => {
              setPreset(item.id);
              setError(null);
              if (item.kind === "discount") {
                setPlanId("");
                setDurationDays("");
              }
            }}
          >
            <strong>{item.label}</strong>
          </button>
        ))}
      </div>

      <div className="operations-detail-grid">
        <label className="field">
          <span>{isFree ? "Choose free subscription plan (required)" : "Plan restriction (optional)"}</span>
          <select
            value={effectivePlanId}
            onChange={(event) => setPlanId(event.target.value)}
            required={isFree}
            disabled={plansLoading}
          >
            <option value="">
              {plansLoading
                ? "Loading plans…"
                : isFree
                  ? "— Select a free plan —"
                  : "Any eligible plan"}
            </option>
            {activePlans.map((plan) => (
              <option value={plan.id} key={plan.id}>
                {planOptionLabel(plan)}
              </option>
            ))}
          </select>
        </label>

        {isFree && (
          <label className="field">
            <span>Custom duration in days (optional)</span>
            <input
              type="number"
              min="1"
              max="730"
              value={durationDays}
              onChange={(event) => setDurationDays(event.target.value)}
              placeholder="Leave blank for plan default"
            />
          </label>
        )}

        <label className="field">
          <span>Quantity (1–100)</span>
          <input
            type="number"
            min="1"
            max="100"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            required
          />
        </label>

        <label className="field">
          <span>Max uses per code</span>
          <input
            type="number"
            min="1"
            max="10000"
            value={maxUses}
            onChange={(event) => setMaxUses(event.target.value)}
            required
          />
        </label>

        {qtyNumber === 1 && (
          <label className="field">
            <span>Custom code (optional)</span>
            <input
              type="text"
              maxLength={40}
              dir="ltr"
              value={customCode}
              onChange={(event) => setCustomCode(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))}
              placeholder="Auto-generated if blank (e.g. LOCKIN50)"
            />
          </label>
        )}

        <label className="field">
          <span>Expiration date (optional)</span>
          <input
            type="datetime-local"
            value={expiresAt}
            onChange={(event) => setExpiresAt(event.target.value)}
          />
        </label>

        <label className="field">
          <span>Note / campaign label (optional)</span>
          <input
            type="text"
            maxLength={240}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="e.g. Top students giveaway"
          />
        </label>
      </div>

      <label className="field">
        <span>Administrative reason</span>
        <input
          type="text"
          minLength={8}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          placeholder="Why are these Lock-in codes being issued?"
          required
        />
      </label>

      {error && (
        <p className="form-alert error" role="alert">
          {error.message || "Could not create Lock-in codes."}
        </p>
      )}

      <div className="ops-actions">
        <button className="btn btn-primary" type="submit" disabled={pending || (isFree && !effectivePlanId)}>
          {pending ? "Creating…" : qtyNumber > 1 ? `Generate ${qtyNumber} codes` : "Create Lock-in code"}
        </button>
      </div>

      {createdBatch.length > 0 && (
        <div className="form-alert success" role="status">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <strong>Created {createdBatch.length} Lock-in code{createdBatch.length === 1 ? "" : "s"}</strong>
            <button
              type="button"
              className="btn btn-soft compact"
              onClick={() => handleCopy(createdBatch.map((item) => item.code).join("\n"), "batch-all")}
            >
              {copiedId === "batch-all" ? "Copied all" : "Copy all"}
            </button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" }}>
            {createdBatch.map((item) => (
              <button
                key={item.id}
                type="button"
                className="btn btn-soft compact"
                dir="ltr"
                onClick={() => handleCopy(item.code, item.id)}
              >
                <code>{item.code}</code> · {copiedId === item.id ? "Copied" : "Copy"}
              </button>
            ))}
          </div>
        </div>
      )}
    </form>
  );
}

function CodeDetail({ codeId, canManage, onChanged, onClose }) {
  const data = useAsyncData(() => adminControlApi.lockinCode(codeId), [codeId]);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState("");

  if (data.loading) return <QueueDetail label="Lock-in code detail"><LoadingPanel /></QueueDetail>;
  if (data.error) return <QueueDetail label="Lock-in code detail"><ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} /></QueueDetail>;

  const item = data.data;
  const nextAction = item.status === "active" ? "disable" : "enable";
  const actionLabel = nextAction === "disable" ? "Disable code" : "Re-enable code";

  async function mutate() {
    setPending(true);
    setError(null);
    setSuccess("");
    try {
      await adminControlApi.lockinCodeAction(codeId, { action: nextAction, reason });
      setSuccess(nextAction === "disable" ? "Code disabled." : "Code re-enabled.");
      setReason("");
      setConfirm(false);
      data.reload();
      onChanged?.();
    } catch (requestError) {
      setError(requestError);
      setConfirm(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <QueueDetail label="Lock-in code detail">
      <div className="ops-panel-head">
        <div>
          <p className="eyebrow">Lock-in code</p>
          <h2 dir="ltr">{item.code}</h2>
        </div>
        <div className="ops-actions">
          <span className={`ops-badge is-${stateTone(item.effective_state)}`}>{stateLabel(item.effective_state)}</span>
          <button className="btn btn-soft compact" type="button" onClick={() => void copyText(item.code)}>Copy</button>
          <button className="btn btn-soft compact" type="button" onClick={onClose}>Close</button>
        </div>
      </div>

      {success && <p className="form-alert success" role="status">{success}</p>}
      {error && <p className="form-alert error" role="alert">{error.message}</p>}

      <dl className="ops-facts">
        <div><dt>Benefit</dt><dd>{benefitLabel(item)}</dd></div>
        <div><dt>Usage</dt><dd>{item.uses_count} / {item.max_uses}</dd></div>
        <div><dt>Expires</dt><dd>{item.expires_at ? formatDateTime(item.expires_at) : "No expiry"}</dd></div>
        <div><dt>Created</dt><dd>{formatDateTime(item.created_at)}</dd></div>
        <div><dt>Created by</dt><dd>{item.created_by_name || "—"}</dd></div>
        <div><dt>Note</dt><dd>{item.note || "—"}</dd></div>
      </dl>

      {canManage && (
        <form className="operations-form" onSubmit={(event) => { event.preventDefault(); setConfirm(true); }}>
          <label className="field">
            <span>Administrative reason</span>
            <input
              minLength={8}
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={`Why are you ${nextAction === "disable" ? "disabling" : "re-enabling"} this code?`}
              required
            />
          </label>
          <button className="btn btn-soft" type="submit" disabled={pending || reason.trim().length < 8}>
            {actionLabel}
          </button>
          <ConfirmDialog
            busy={pending}
            open={confirm}
            title={actionLabel}
            message={nextAction === "disable"
              ? "Students will no longer be able to redeem this code. Existing subscriptions already granted by it are not affected."
              : "Students will be able to redeem this code again if uses remain and it has not expired."}
            confirmLabel={pending ? "Saving…" : actionLabel}
            onCancel={() => setConfirm(false)}
            onConfirm={mutate}
          />
        </form>
      )}

      <section className="ops-subpanel">
        <h3>Redemptions ({item.redemptions?.length || 0})</h3>
        {item.redemptions?.length ? (
          <div className="ops-table-wrap">
            <table className="ops-table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Status</th>
                  <th>Plan</th>
                  <th>Redeemed</th>
                </tr>
              </thead>
              <tbody>
                {item.redemptions.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <strong>{entry.user?.full_name || "—"}</strong>
                      <small>{entry.user?.email || ""}</small>
                    </td>
                    <td>{entry.status}</td>
                    <td>{entry.plan_title || "—"}</td>
                    <td>{formatDateTime(entry.redeemed_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No student has redeemed this code yet.</p>
        )}
      </section>
    </QueueDetail>
  );
}

export default function LockinCodesConsole({ canManage }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState("");
  const [copiedId, setCopiedId] = useState("");
  const debouncedQuery = useDebouncedValue(query, 250);

  const plansData = useAsyncData(() => adminControlApi.plans(), []);
  const fetchCodes = useCallback(
    (signal) => adminControlApi.lockinCodes({ page, query: debouncedQuery, kind, status: statusFilter, signal }),
    [page, debouncedQuery, kind, statusFilter]
  );
  const data = useAsyncData(fetchCodes, [fetchCodes], { keepPreviousData: true });

  const summary = data.data?.summary || {};
  const results = data.data?.results || [];
  const count = data.data?.count || 0;

  return (
    <section className="ops-console operations-workspace">
      <div className="ops-metrics">
        <Metric label="Total codes" value={formatNumber(summary.total || 0)} icon="layers" />
        <Metric label="Active" value={formatNumber(summary.active || 0)} tone="approved" icon="check" />
        <Metric label="Discount codes" value={formatNumber(summary.discount || 0)} hint="25% / 50% / 75%" icon="coins" />
        <Metric label="Free subscription" value={formatNumber(summary.free_subscription || 0)} icon="user" />
        <Metric label="Total redemptions" value={formatNumber(summary.total_redemptions || 0)} icon="activity" />
      </div>

      {canManage && (
        <CodeCreateForm
          plans={plansData.data?.results || []}
          plansLoading={plansData.loading}
          onCreated={() => {
            setPage(1);
            data.reload();
          }}
        />
      )}

      <div className="ops-toolbar">
        <input
          type="search"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setPage(1); }}
          placeholder="Search by code or note…"
          aria-label="Search Lock-in codes"
        />
        <select value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }} aria-label="Filter by type">
          {KIND_FILTERS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        <select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(1); }} aria-label="Filter by status">
          {STATUS_FILTERS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
        <QueueRefreshStatus refreshing={data.refreshing} />
      </div>

      {data.loading && !data.data ? (
        <QueueSkeleton />
      ) : data.error ? (
        <ErrorPanel message={data.errorDetails || data.error} onRetry={data.reload} />
      ) : results.length ? (
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Code</th>
                <th>Benefit</th>
                <th>Uses</th>
                <th>Status</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {results.map((item) => (
                <tr key={item.id} className={selectedId === item.id ? "is-selected" : ""}>
                  <td>
                    <strong dir="ltr">{item.code}</strong>
                    {item.note && <small>{item.note}</small>}
                  </td>
                  <td>{benefitLabel(item)}</td>
                  <td>{item.uses_count} / {item.max_uses}</td>
                  <td>
                    <span className={`ops-badge is-${stateTone(item.effective_state)}`}>
                      {stateLabel(item.effective_state)}
                    </span>
                  </td>
                  <td>{item.expires_at ? formatDateTime(item.expires_at) : "—"}</td>
                  <td>
                    <div className="ops-actions">
                      <button
                        type="button"
                        className="btn btn-soft compact"
                        onClick={() => {
                          void copyText(item.code);
                          setCopiedId(item.id);
                          window.setTimeout(() => setCopiedId((current) => (current === item.id ? "" : current)), 1400);
                        }}
                      >
                        {copiedId === item.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-soft compact"
                        onClick={() => setSelectedId(item.id)}
                      >
                        Details
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No Lock-in codes" text="Create a 25%, 50%, 75% discount code or a free subscription code above." />
      )}

      {count > 25 && (
        <div className="operations-pager">
          <span>{count} Lock-in code{count === 1 ? "" : "s"}</span>
          <div>
            <button className="btn btn-soft compact" type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <button className="btn btn-soft compact" type="button" disabled={page * 25 >= count} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        </div>
      )}

      {selectedId && (
        <CodeDetail
          codeId={selectedId}
          canManage={canManage}
          onChanged={data.reload}
          onClose={() => setSelectedId("")}
        />
      )}
    </section>
  );
}
