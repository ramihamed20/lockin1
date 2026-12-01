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
};
