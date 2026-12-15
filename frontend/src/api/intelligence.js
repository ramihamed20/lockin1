import { request } from "./client.js";
import { buildQueryString } from "./pagination.js";

/**
 * @typedef {{ signal?: AbortSignal }} SignalOpts
 * @typedef {{ domain?: string, status?: string, q?: string, page?: number, page_size?: number, signal?: AbortSignal }} ConceptFilterOpts
 * @typedef {{ status?: string, severity?: string, reason_code?: string, signal?: AbortSignal }} FlagFilterOpts
 * @typedef {{ subject_id?: string, unmapped_limit?: number, signal?: AbortSignal }} CoverageOpts
 */

/** P1 Lock-in Intelligence Student & Admin 3.0 API client. */
export const intelligenceApi = {
  // --- Student Learning Memory & Privacy ---
  /** @param {SignalOpts} [options] */
  status: (options = {}) => request("/intelligence/status", { signal: options.signal }),
  /** @param {ConceptFilterOpts} [options] */
  memory: (options = {}) =>
    request(
      `/intelligence/memory${buildQueryString({
        domain: options.domain,
        status: options.status,
        q: options.q,
        page: options.page,
        page_size: options.page_size,
      })}`,
      { signal: options.signal }
    ),
  /** @param {Record<string, unknown>} payload */
  updateProfile: (payload) =>
    request("/intelligence/memory/profile", { method: "PATCH", body: payload }),
  /** @param {SignalOpts} [options] */
  exportMemory: (options = {}) => request("/intelligence/memory/export", { signal: options.signal }),
  /** @param {string} [reason] */
  resetMemory: (reason = "student_requested_reset") =>
    request("/intelligence/memory/reset", { method: "POST", body: { reason } }),
  /**
   * @param {string} conceptId
   * @param {SignalOpts} [options]
   */
  conceptDetail: (conceptId, options = {}) =>
    request(`/intelligence/concepts/${encodeURIComponent(conceptId)}`, { signal: options.signal }),

  // --- Admin 3.0 Knowledge Graph & Content Mapping Assistance ---
  /** @param {ConceptFilterOpts} [options] */
  adminListConcepts: (options = {}) =>
    request(
      `/operations/admin/knowledge/concepts${buildQueryString({
        status: options.status,
        domain: options.domain,
        q: options.q,
      })}`,
      { signal: options.signal }
    ),
  /** @param {Record<string, unknown>} payload */
  adminCreateConcept: (payload) =>
    request("/operations/admin/knowledge/concepts", { method: "POST", body: payload }),
  /** @param {Record<string, unknown>} payload */
  adminBulkImportConcepts: (payload) =>
    request("/operations/admin/knowledge/concepts/bulk-import", { method: "POST", body: payload }),
  /**
   * @param {string} conceptId
   * @param {SignalOpts} [options]
   */
  adminConceptDetail: (conceptId, options = {}) =>
    request(`/operations/admin/knowledge/concepts/${encodeURIComponent(conceptId)}`, {
      signal: options.signal,
    }),
  /** @param {string} conceptId */
  adminPublishConcept: (conceptId) =>
    request(`/operations/admin/knowledge/concepts/${encodeURIComponent(conceptId)}/publish`, {
      method: "POST",
    }),
  /**
   * @param {string} conceptId
   * @param {string} targetConceptId
   */
  adminMergeConcept: (conceptId, targetConceptId) =>
    request(`/operations/admin/knowledge/concepts/${encodeURIComponent(conceptId)}/merge`, {
      method: "POST",
      body: { to_concept_id: targetConceptId },
    }),
  /**
   * @param {string} conceptId
   * @param {Record<string, unknown>} payload
   */
  adminAddAlias: (conceptId, payload) =>
    request(`/operations/admin/knowledge/concepts/${encodeURIComponent(conceptId)}/aliases`, {
      method: "POST",
      body: payload,
    }),
  /** @param {Record<string, unknown>} payload */
  adminCreateRelation: (payload) =>
    request("/operations/admin/knowledge/relations", { method: "POST", body: payload }),
  /** @param {string} relationId */
  adminApproveRelation: (relationId) =>
    request(`/operations/admin/knowledge/relations/${encodeURIComponent(relationId)}/approve`, {
      method: "POST",
    }),
  /** @param {string[]} relationIds */
  adminBulkApproveRelations: (relationIds) =>
    request("/operations/admin/knowledge/relations/bulk-approve", {
      method: "POST",
      body: { relation_ids: relationIds },
    }),
  /** @param {string} relationId */
  adminRejectRelation: (relationId) =>
    request(`/operations/admin/knowledge/relations/${encodeURIComponent(relationId)}/reject`, {
      method: "POST",
    }),
  /** @param {Record<string, unknown>} payload */
  adminCreateAnchor: (payload) =>
    request("/operations/admin/knowledge/anchors", { method: "POST", body: payload }),
  /** @param {Record<string, unknown>} [payload] */
  adminSuggestAnchors: (payload = {}) =>
    request("/operations/admin/knowledge/anchors/suggest", { method: "POST", body: payload }),
  /**
   * @param {string[]} anchorIds
   * @param {"approved"|"rejected"} reviewStatus
   */
  adminBulkReviewAnchors: (anchorIds, reviewStatus) =>
    request("/operations/admin/knowledge/anchors/bulk-review", {
      method: "POST",
      body: { anchor_ids: anchorIds, review_status: reviewStatus },
    }),
  /**
   * @param {string} anchorId
   * @param {Record<string, unknown>} payload
   */
  adminReviewAnchor: (anchorId, payload) =>
    request(`/operations/admin/knowledge/anchors/${encodeURIComponent(anchorId)}/review`, {
      method: "POST",
      body: payload,
    }),
  /** @param {CoverageOpts} [options] */
  adminMappingCoverage: (options = {}) =>
    request(
      `/operations/admin/knowledge/coverage${buildQueryString({
        subject_id: options.subject_id,
        unmapped_limit: options.unmapped_limit,
      })}`,
      { signal: options.signal }
    ),

  // --- Admin 3.0 Content Quality & Outbox Observability ---
  /** @param {SignalOpts} [options] */
  adminOverview: (options = {}) =>
    request("/operations/admin/intelligence/overview", { signal: options.signal }),
  /** @param {string} outboxId */
  adminRetryOutbox: (outboxId) =>
    request(`/operations/admin/intelligence/outbox/${encodeURIComponent(outboxId)}/retry`, {
      method: "POST",
    }),
  /** @param {FlagFilterOpts} [options] */
  adminListQualityFlags: (options = {}) =>
    request(
      `/operations/admin/intelligence/quality-flags${buildQueryString({
        status: options.status,
        severity: options.severity,
        reason_code: options.reason_code,
      })}`,
      { signal: options.signal }
    ),
  /** @param {Record<string, unknown>} payload */
  adminCreateQualityFlag: (payload) =>
    request("/operations/admin/intelligence/quality-flags", { method: "POST", body: payload }),
  /**
   * @param {string} flagId
   * @param {string} [notes]
   */
  adminQuarantineFlag: (flagId, notes = "") =>
    request(`/operations/admin/intelligence/quality-flags/${encodeURIComponent(flagId)}/quarantine`, {
      method: "POST",
      body: { notes },
    }),
  /**
   * @param {string} flagId
   * @param {Record<string, unknown>} [payload]
   */
  adminResolveFlag: (flagId, payload = {}) =>
    request(`/operations/admin/intelligence/quality-flags/${encodeURIComponent(flagId)}/resolve`, {
      method: "POST",
      body: payload,
    }),
  /**
   * @param {string} flagId
   * @param {string} [notes]
   */
  adminDismissFlag: (flagId, notes = "") =>
    request(`/operations/admin/intelligence/quality-flags/${encodeURIComponent(flagId)}/dismiss`, {
      method: "POST",
      body: { notes },
    }),
  /** @param {SignalOpts} [options] */
  adminListIssueReports: (options = {}) =>
    request("/operations/admin/intelligence/issue-reports", { signal: options.signal }),

  // --- P2 Student Recommendations, Strategy, PersonalBundle, Plan Patches & Unified Starmo ---
  /** @param {{ status?: string, evaluate?: boolean, subject_id?: string, sheet_id?: string, limit?: number, signal?: AbortSignal }} [options] */
  recommendations: (options = {}) =>
    request(
      `/intelligence/recommendations${buildQueryString({
        status: options.status,
        evaluate: options.evaluate ? "1" : undefined,
        subject_id: options.subject_id,
        sheet_id: options.sheet_id,
        limit: options.limit,
      })}`,
      { signal: options.signal }
    ),
  /**
   * @param {string} interventionId
   * @param {"accept"|"dismiss"|"snooze"|"complete"} action
   * @param {number} [snoozeHours]
   */
  respondRecommendation: (interventionId, action, snoozeHours = 24) =>
    request(`/intelligence/recommendations/${encodeURIComponent(interventionId)}/respond`, {
      method: "POST",
      body: { action, snooze_hours: snoozeHours },
    }),
  /** @param {SignalOpts} [options] */
  strategy: (options = {}) => request("/intelligence/strategy", { signal: options.signal }),
  resetStrategy: () => request("/intelligence/strategy/reset", { method: "POST" }),
  /** @param {SignalOpts} [options] */
  listPersonalBundles: (options = {}) =>
    request("/intelligence/personal-bundles", { signal: options.signal }),
  /** @param {Record<string, unknown>} payload */
  createPersonalBundle: (payload) =>
    request("/intelligence/personal-bundles", { method: "POST", body: payload }),
  /**
   * @param {string} bundleId
   * @param {SignalOpts} [options]
   */
  getPersonalBundle: (bundleId, options = {}) =>
    request(`/intelligence/personal-bundles/${encodeURIComponent(bundleId)}`, {
      signal: options.signal,
    }),
  /**
   * @param {string} bundleId
   * @param {string} itemId
   */
  completeBundleItem: (bundleId, itemId) =>
    request(
      `/intelligence/personal-bundles/${encodeURIComponent(bundleId)}/items/${encodeURIComponent(itemId)}/complete`,
      { method: "POST" }
    ),
  /** @param {SignalOpts} [options] */
  listPlanPatches: (options = {}) =>
    request("/intelligence/plan-patches", { signal: options.signal }),
  /** @param {Record<string, unknown>} payload */
  proposePlanPatch: (payload) =>
    request("/intelligence/plan-patches", { method: "POST", body: payload }),
  /**
   * @param {string} proposalId
   * @param {string} confirmToken
   * @param {number} [expectedRevision]
   */
  applyPlanPatch: (proposalId, confirmToken, expectedRevision) =>
    request(`/intelligence/plan-patches/${encodeURIComponent(proposalId)}/apply`, {
      method: "POST",
      body: {
        confirm_token: confirmToken,
        ...(expectedRevision !== undefined ? { expected_revision: expectedRevision } : {}),
      },
    }),
  /** @param {string} proposalId */
  rollbackPlanPatch: (proposalId) =>
    request(`/intelligence/plan-patches/${encodeURIComponent(proposalId)}/rollback`, {
      method: "POST",
    }),
  /** @param {{ active_activity?: string, document_id?: string, signal?: AbortSignal }} [options] */
  starmoContext: (options = {}) =>
    request(
      `/intelligence/starmo/context${buildQueryString({
        active_activity: options.active_activity,
        document_id: options.document_id,
      })}`,
      { signal: options.signal }
    ),
  /**
   * @param {string} action
   * @param {Record<string, unknown>} [args]
   */
  starmoAction: (action, args = {}) =>
    request("/intelligence/starmo/action", { method: "POST", body: { action, args } }),
  /**
   * @param {string} message
   * @param {{ document_id?: string, version_id?: string, file_id?: string, edition?: string, view?: string, page?: number, companion?: "starmo"|"starsea", language?: "ar"|"en", thread_token?: string, surface?: string, signal?: AbortSignal }} [options]
   */
  starmoMessage: (message, options = {}) =>
    request("/intelligence/starmo/message", {
      method: "POST",
      signal: options.signal,
      body: {
        message,
        ...(options.document_id ? { document_id: options.document_id } : {}),
        ...(options.version_id ? { version_id: options.version_id } : {}),
        ...(options.file_id ? { file_id: options.file_id } : {}),
        ...(options.edition ? { edition: options.edition } : {}),
        ...(options.view ? { view: options.view } : {}),
        ...(options.page ? { page: options.page } : {}),
        ...(options.companion ? { companion: options.companion } : {}),
        ...(options.language ? { language: options.language } : {}),
        ...(options.thread_token ? { thread_token: options.thread_token } : {}),
        ...(options.surface ? { surface: options.surface } : {}),
      },
    }),
  /** @param {{ intervention_id?: string, surface?: string, active_activity?: string }} [payload] */
  starmoNudgeSurface: (payload = {}) =>
    request("/intelligence/starmo/nudge-surface", { method: "POST", body: payload }),

  // --- P2 Admin 3.0 Decision Engine, Shared Bundles & 7-Flag DAG ---
  /** @param {SignalOpts} [options] */
  adminP2Analytics: (options = {}) =>
    request("/operations/admin/intelligence/p2-analytics", { signal: options.signal }),
  /** @param {SignalOpts} [options] */
  adminListDecisionPolicies: (options = {}) =>
    request("/operations/admin/intelligence/decision-policies", { signal: options.signal }),
  /** @param {Record<string, unknown>} payload */
  adminCreateDecisionPolicy: (payload) =>
    request("/operations/admin/intelligence/decision-policies", { method: "POST", body: payload }),
  /** @param {string} policyId */
  adminPublishDecisionPolicy: (policyId) =>
    request(
      `/operations/admin/intelligence/decision-policies/${encodeURIComponent(policyId)}/publish`,
      { method: "POST" }
    ),
  /** @param {SignalOpts} [options] */
  adminListSharedBundles: (options = {}) =>
    request("/operations/admin/intelligence/shared-bundles", { signal: options.signal }),
  /** @param {Record<string, unknown>} payload */
  adminCreateSharedBundle: (payload) =>
    request("/operations/admin/intelligence/shared-bundles", { method: "POST", body: payload }),
  /**
   * @param {string} cacheId
   * @param {"approved"|"invalidated"} status
   */
  adminReviewSharedBundle: (cacheId, status) =>
    request(
      `/operations/admin/intelligence/shared-bundles/${encodeURIComponent(cacheId)}/review`,
      { method: "POST", body: { status } }
    ),
  /**
   * @param {string} flag
   * @param {boolean} enabled
   * @param {string} [reason]
   */
  adminToggleFlag: (flag, enabled, reason = "admin_3_0_toggle") =>
    request("/operations/admin/intelligence/flags/toggle", {
      method: "POST",
      body: { flag, enabled, reason },
    }),
  /**
   * @param {"p2"|"all"} [scope]
   * @param {string} [reason]
   */
  adminEmergencyDisableFlags: (scope = "p2", reason = "admin_3_0_emergency_kill_switch") =>
    request("/operations/admin/intelligence/flags/emergency-disable", {
      method: "POST",
      body: { scope, reason },
    }),
  /** @param {{ sources?: string[], batch_size?: number }} [payload] */
  adminBackfillDryRun: (payload = {}) =>
    request("/operations/admin/intelligence/backfill/dry-run", {
      method: "POST",
      body: payload,
    }),
  // --- Unified AI Gateway & Admin 3.0 AI Management ---
  /** @param {Record<string, unknown>} payload */
  generateAIArtifact: (payload) =>
    request("/intelligence/ai/generate", { method: "POST", body: payload }),
  /** @param {{ question_version_id: string, language?: string }} payload */
  explainAIMistake: (payload) =>
    request("/intelligence/ai/explain-mistake", { method: "POST", body: payload }),
  /** @param {string} q @param {number} [limit] */
  smartSearch: (q, limit = 10) =>
    request(`/intelligence/search${buildQueryString({ q, limit })}`),
};

export const getAdminAIOverview = () => request("/operations/admin/ai/overview");
export const discoverAdminAIModels = () =>
  request("/operations/admin/ai/discover", { method: "POST", body: {} });
/** @param {string} modelPk @param {Record<string, unknown>} payload */
export const updateAdminAIModel = (modelPk, payload) =>
  request(`/operations/admin/ai/models/${encodeURIComponent(modelPk)}`, {
    method: "PATCH",
    body: payload,
  });
/** @param {string} flagName @param {boolean} enabled */
export const toggleAdminAIFlag = (flagName, enabled) =>
  request(`/operations/admin/ai/flags/${encodeURIComponent(flagName)}`, {
    method: "POST",
    body: { enabled },
  });
export const triggerAdminAIEmergencyKillSwitch = () =>
  request("/operations/admin/ai/emergency-kill-switch", { method: "POST", body: {} });
/** @param {string} [status] */
export const listAdminAIArtifacts = (status = "") =>
  request(`/operations/admin/ai/artifacts${buildQueryString({ status: status || undefined })}`);
/** @param {string} artifactId @param {Record<string, unknown>} payload */
export const reviewAdminAIArtifact = (artifactId, payload) =>
  request(`/operations/admin/ai/artifacts/${encodeURIComponent(artifactId)}/review`, {
    method: "POST",
    body: payload,
  });


/** @param {string} q */
export const searchAdminAIPDFs = (q) =>
  request(`/operations/admin/ai/pdf-approvals${buildQueryString({ q })}`);
/** @param {{asset_id: string, checksum: string, approved: boolean, reason: string, rights_confirmed: boolean}} payload */
export const setAdminAIPDFApproval = (payload) =>
  request("/operations/admin/ai/pdf-approvals", { method: "POST", body: payload });
