import { allQuestionsRequestBody } from "../lib/allQuestionsImport.js";
import { ApiError, request } from "./client.js";
import { buildQueryString, generateIdempotencyKey } from "./pagination.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function id(value, label = "identifier") {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!UUID.test(clean)) throw new ApiError(0, null, `A valid ${label} is required.`, "invalid_request");
  return clean;
}

function page(payload, message) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.results) || typeof payload.count !== "number") {
    throw new ApiError(500, payload, message, "invalid_response");
  }
  return payload;
}

function pagePath(path, options = {}) {
  return path + buildQueryString({
    page: options.page || 1,
    page_size: options.pageSize || 25,
    q: options.query?.trim(),
    status: options.status,
    role: options.role,
    ordering: options.ordering,
    // Sorting is applied by the server. The console holds one page, so ordering
    // those rows here would answer "which card has waited longest" with the
    // longest wait *on this page* and sound just as certain.
    sort: options.sort,
    without_subscription: options.withoutSubscription ? "true" : ""
  });
}

function reason(value) {
  const clean = typeof value === "string" ? value.trim() : "";
  if (clean.length < 8) throw new ApiError(0, null, "An administrative reason of at least 8 characters is required.", "invalid_request");
  return clean;
}

/** Real, same-origin Django administration endpoints only. */
export const adminControlApi = {
  sheetLearningSignals: (sheetId, signal) => request(`/operations/admin/analytics/sheets/${id(sheetId)}/learning-signals`, { signal }),
  overview: () => request("/operations/dashboards/overview"),
  /** @param {{from?: string, to?: string}} [options] */
  analytics: ({ from, to } = {}) => request("/operations/admin/analytics/dashboard" + buildQueryString({ from, to })),
  /**
   * Totals for Overall, a University, a Specialty inside it, or a Year inside that.
   * @param {{university?: string, specialty?: string, year?: string}} [scope]
   */
  scopedAnalytics: ({ university, specialty, year } = {}) => request("/operations/admin/analytics/scope" + buildQueryString({ university, specialty, year })),
  systemHealth: () => request("/operations/system-health"),
  configurations: () => request("/operations/configuration"),
  updateConfiguration(key, { value, expectedVersion, changeReason }) {
    const cleanKey = typeof key === "string" ? key.trim() : "";
    if (!/^[a-z][a-z0-9_.-]{1,119}$/i.test(cleanKey)) {
      throw new ApiError(0, null, "A valid configuration key is required.", "invalid_request");
    }
    return request(`/operations/configuration/${cleanKey}`, {
      method: "PATCH",
      body: { value, expected_version: expectedVersion, reason: reason(changeReason) }
    });
  },
  audit: (options = {}) => request("/operations/audit" + buildQueryString({ page: options.page || 1, page_size: options.pageSize || 25, action: options.action, domain: options.domain })),

  automationJobs: (filters = {}, signal) => request("/operations/admin/automation/jobs" + buildQueryString(filters), { signal }),
  automationJob: (jobId, signal) => request(`/operations/admin/automation/jobs/${id(jobId)}`, { signal }),
  queueAutomationJob: (body) => request("/operations/admin/automation/jobs", { method: "POST", body }),
  controlAutomationJob: (jobId, action, expectedRevision) => request(`/operations/admin/automation/jobs/${id(jobId)}`, { method: "POST", body: { action, expected_revision: expectedRevision } }),

  automationCandidate: (jobId, signal) => request(`/operations/admin/automation/jobs/${id(jobId)}/questions`, { signal }),
  validateAutomationCandidate: (jobId, payload, expectedRevision) => request(`/operations/admin/automation/jobs/${id(jobId)}/questions`, { method: "PUT", body: allQuestionsRequestBody({ payload, expected_revision: expectedRevision }) }),
  reviewAutomationCandidate: (jobId, action, expectedRevision) => request(`/operations/admin/automation/jobs/${id(jobId)}/questions`, { method: "POST", body: { action, expected_revision: expectedRevision } }),

  automationReferences: (subjectId, filters, signal) => request(`/operations/admin/automation/subjects/${id(subjectId)}/references` + buildQueryString(filters), { signal }),
  automationReferenceHistory: (subjectId, referenceId, signal) => request(`/operations/admin/automation/subjects/${id(subjectId)}/references/${id(referenceId)}/history`, { signal }),
  uploadAutomationReference: (subjectId, body) => request(`/operations/admin/automation/subjects/${id(subjectId)}/references`, { method: "POST", body }),

  contentSubjects: (options = {}) => request("/operations/admin/content/subjects" + buildQueryString({ q: options.query?.trim() }), { signal: options.signal }),
  subjectSheets(subjectId, options = {}) {
    return request(`/operations/admin/content/subjects/${id(subjectId, "subject identifier")}/sheets` + buildQueryString({ q: options.query?.trim(), status: options.status, page: options.page }));
  },
  createSheet(subjectId, body) {
    return request(`/operations/admin/content/subjects/${id(subjectId, "subject identifier")}/sheets`, { method: "POST", body });
  },
  uploadAutomationDraft(subjectId, title, file) {
    const body = new FormData();
    body.append("title", title);
    body.append("pdf", file);
    return request(`/operations/admin/content/subjects/${id(subjectId, "subject identifier")}/automation-drafts`, { method: "POST", body });
  },
  updateSheet(sheetId, body) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}`, { method: "PATCH", body });
  },
  reorderSheet(sheetId, body) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/reorder`, { method: "POST", body });
  },
  // Every edition-aware call takes the same optional edition; omitting it
  // addresses the University Sheet, which is what these endpoints always meant.
  /** Lo-Fi scenes for the Paper Workspace player: short clips looped on the client. */
  lofiScenes() {
    return request("/operations/admin/lofi-scenes");
  },
  createLofiScene({ title, mediaFileId, coverFileId = null, enabled = true, focalX = 50, focalY = 50 }) {
    return request("/operations/admin/lofi-scenes", {
      method: "POST",
      body: { title: String(title), media_file_id: id(mediaFileId, "file identifier"), cover_file_id: coverFileId ? id(coverFileId, "file identifier") : null, enabled: Boolean(enabled), focal_x: Math.round(focalX), focal_y: Math.round(focalY) }
    });
  },
  /** Sends only the fields given; `coverFileId: null` removes the cover. */
  updateLofiScene(sceneId, expectedRevision, changes) {
    const body = { expected_revision: Number(expectedRevision) };
    if ("title" in changes) body.title = String(changes.title);
    if (changes.mediaFileId) body.media_file_id = id(changes.mediaFileId, "file identifier");
    if ("coverFileId" in changes) body.cover_file_id = changes.coverFileId ? id(changes.coverFileId, "file identifier") : null;
    if ("enabled" in changes) body.enabled = Boolean(changes.enabled);
    if ("focalX" in changes) body.focal_x = Math.round(changes.focalX);
    if ("focalY" in changes) body.focal_y = Math.round(changes.focalY);
    return request(`/operations/admin/lofi-scenes/${id(sceneId, "scene identifier")}`, { method: "PATCH", body });
  },
  deleteLofiScene(sceneId, expectedRevision) {
    return request(`/operations/admin/lofi-scenes/${id(sceneId, "scene identifier")}`, { method: "DELETE", body: { expected_revision: Number(expectedRevision) } });
  },
  reorderLofiScenes(sceneIds) {
    return request("/operations/admin/lofi-scenes/order", { method: "PUT", body: { scene_ids: sceneIds.map((sceneId) => id(sceneId, "scene identifier")) } });
  },
  activeStudySettings(sheetId, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study` + buildQueryString({ edition }));
  },
  updateActiveStudySettings(sheetId, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study` + buildQueryString({ edition }), { method: "PATCH", body });
  },
  previewActiveStudyPlan(sheetId, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study/preview` + buildQueryString({ edition }), { method: "POST", body });
  },
  activeStudyQuestions(sheetId, difficulty, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study/questions/${difficulty}` + buildQueryString({ edition }));
  },
  validateActiveStudyQuestions(sheetId, difficulty, payload, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study/questions/${difficulty}` + buildQueryString({ edition }), { method: "POST", body: { payload } });
  },
  saveActiveStudyQuestions(sheetId, difficulty, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study/questions/${difficulty}` + buildQueryString({ edition }), { method: "PUT", body });
  },
  // All Questions: one prompt and one JSON for every question bank of a sheet.
  // Large documents take longer than the default ceiling to validate and save.
  allQuestionsContext(sheetId, edition = "", exclusions = {}) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/all-questions` + buildQueryString({ edition, excluded_start_pages: exclusions.excluded_start_pages, excluded_end_pages: exclusions.excluded_end_pages }));
  },
  validateAllQuestions(sheetId, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/all-questions/validate` + buildQueryString({ edition }), { method: "POST", body: allQuestionsRequestBody(body), timeoutMs: 120_000 });
  },
  saveAllQuestions(sheetId, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/all-questions` + buildQueryString({ edition }), { method: "PUT", body: allQuestionsRequestBody(body), timeoutMs: 180_000 });
  },
  deleteActiveStudyQuestions(sheetId, difficulty, expectedRevision, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/active-study/questions/${difficulty}` + buildQueryString({ edition }), { method: "DELETE", body: { expected_revision: Number(expectedRevision) } });
  },
  sheetAction(sheetId, body) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/actions`, { method: "POST", body });
  },
  replaceSheetPdf(sheetId, body) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/pdf`, { method: "POST", body });
  },
  removeSheetPdf(sheetId, expectedRevision) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/pdf`, { method: "DELETE", body: { expected_revision: Number(expectedRevision) } });
  },
  replaceSheetSummaryPdf(sheetId, body, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/summary-pdf` + buildQueryString({ edition }), { method: "POST", body });
  },
  removeSheetSummaryPdf(sheetId, expectedRevision, edition = "") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/summary-pdf` + buildQueryString({ edition }), { method: "DELETE", body: { expected_revision: Number(expectedRevision) } });
  },
  replaceSheetLockinPdf(sheetId, body) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/lockin-pdf`, { method: "POST", body });
  },
  removeSheetLockinPdf(sheetId, expectedRevision) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/lockin-pdf`, { method: "DELETE", body: { expected_revision: Number(expectedRevision) } });
  },
  deleteSheet(sheetId) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}`, { method: "DELETE" });
  },
  sheetQuestions(sheetId, options = {}) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/questions` + buildQueryString({ q: options.query?.trim(), status: options.status, type: options.type, difficulty: options.difficulty, topic: options.topic, source: options.source }));
  },
  validateQuestionImport(sheetId, payload) {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/questions/validate`, { method: "POST", body: { payload } });
  },
  importQuestions(sheetId, payload, publish = false, source = "ai-sheet") {
    return request(`/operations/admin/content/sheets/${id(sheetId, "sheet identifier")}/questions/import`, { method: "POST", body: { payload, publish: publish === true, source: source === "exam" ? "exam" : "ai-sheet" } });
  },
  bulkQuestions(questionIds, action, targetSheetId = null) {
    return request("/operations/admin/content/questions/bulk", { method: "POST", body: { question_ids: questionIds.map((value) => id(value, "question identifier")), action, target_sheet_id: targetSheetId ? id(targetSheetId, "target sheet identifier") : null } });
  },
  importHistory: (status = "") => request("/operations/admin/content/imports" + buildQueryString({ status })),
  undoImport(batchId) {
    const cleanId = id(batchId, "import batch identifier");
    return request(`/operations/admin/content/imports/${cleanId}/undo`, { method: "POST", body: { confirmation: `question_import_${cleanId}` } });
  },

  users: (options = {}) => request(pagePath("/operations/users", options), { signal: options.signal }).then((data) => page(data, "The user list response was incomplete.")),
  user: (userId) => request(`/operations/admin/users/${id(userId, "user identifier")}`),
  userAction(userId, body) {
    return request(`/operations/admin/users/${id(userId, "user identifier")}/actions`, { method: "POST", body: { ...body, reason: reason(body.reason) } });
  },
  userEntitlements: (userId) => request(`/operations/admin/users/${id(userId, "user identifier")}/entitlements`),
  grantEntitlement(userId, body) {
    return request(`/operations/admin/users/${id(userId, "user identifier")}/entitlements/grants`, { method: "POST", body: { ...body, reason: reason(body.reason) } });
  },
  revokeEntitlement(grantId, body) {
    return request(`/operations/admin/entitlements/grants/${id(grantId, "grant identifier")}/revoke`, { method: "POST", body: { reason: reason(body.reason) } });
  },
  userCapabilities: (userId) => request(`/operations/admin/users/${id(userId, "user identifier")}/capabilities`),
  updateUserCapabilities(userId, capabilities, changeReason) {
    return request(`/operations/admin/users/${id(userId, "user identifier")}/capabilities`, { method: "PATCH", body: { capabilities, reason: reason(changeReason) } });
  },
  roleCatalog: () => request("/operations/admin/roles"),
  updateOperationalRoles(userId, roles, changeReason) {
    return request(`/operations/users/${id(userId, "user identifier")}/roles`, { method: "PATCH", body: { roles, reason: reason(changeReason) } });
  },

  purchases: (options = {}) => request(pagePath("/operations/admin/purchases", options), { signal: options.signal }).then((data) => page(data, "The purchase list response was incomplete.")),
  purchase: (paymentId) => request(`/operations/admin/purchases/${id(paymentId, "purchase identifier")}`),
  reviewManualPayment(paymentId, decision, reviewReason, collectedAmountMinor = 0) {
    const cleanReason = typeof reviewReason === "string" ? reviewReason.trim() : "";
    if (!['approve', 'reject'].includes(decision) || cleanReason.length < 3) {
      throw new ApiError(0, null, "A valid review decision and reason are required.", "invalid_request");
    }
    return request(`/operations/admin/purchases/${id(paymentId, "purchase identifier")}/manual-review`, {
      method: "POST",
      body: { decision, reason: cleanReason, collected_amount_minor: collectedAmountMinor },
      idempotencyKey: generateIdempotencyKey()
    });
  },
  /** @param {string} paymentId @param {{amountMinor?: number|string, refundReason?: string, idempotencyKey?: string}} [options] */
  refund(paymentId, { amountMinor, refundReason, idempotencyKey } = {}) {
    return request(`/operations/admin/purchases/${id(paymentId, "purchase identifier")}/refunds`, {
      method: "POST",
      body: { amount_minor: Number(amountMinor), reason: reason(refundReason) },
      idempotencyKey: idempotencyKey || generateIdempotencyKey()
    });
  },
  requestPaymentCorrection(paymentId, body) {
    return request(`/operations/admin/purchases/${id(paymentId, "purchase identifier")}/corrections`, {
      method: "POST",
      body: { requested_status: body.requestedStatus, provider_reference: body.providerReference, reason: reason(body.reason) },
      idempotencyKey: body.idempotencyKey || generateIdempotencyKey()
    });
  },
  reviewPaymentCorrection(correctionId, body) {
    return request(`/operations/admin/purchases/corrections/${id(correctionId, "correction identifier")}/review`, {
      method: "POST",
      body: { decision: body.decision, reason: reason(body.reason) },
      idempotencyKey: body.idempotencyKey || generateIdempotencyKey()
    });
  },

  subscriptions: (options = {}) => request(pagePath("/operations/admin/subscriptions", options), { signal: options.signal }).then((data) => page(data, "The subscription list response was incomplete.")),
  subscription: (subscriptionId) => request(`/operations/admin/subscriptions/${id(subscriptionId, "subscription identifier")}`),
  subscriptionAction(subscriptionId, body) {
    return request(`/operations/admin/subscriptions/${id(subscriptionId, "subscription identifier")}/actions`, {
      method: "POST",
      body: { ...body, reason: reason(body.reason) },
      idempotencyKey: body.idempotencyKey || generateIdempotencyKey()
    });
  },
  plans: () => request("/operations/admin/plans"),
  createPlanVersion(body) {
    return request("/operations/admin/plans", {
      method: "POST",
      body: { ...body, reason: reason(body.reason) }
    });
  },
  planAction(planId, body) {
    return request(`/operations/admin/plans/${id(planId, "plan identifier")}/actions`, { method: "POST", body: { ...body, reason: reason(body.reason) } });
  },

  lockinCodes(options = {}) {
    return request(
      "/operations/admin/lockin-codes" + buildQueryString({
        page: options.page || 1,
        page_size: options.pageSize || 25,
        q: options.query?.trim(),
        kind: options.kind,
        status: options.status
      }),
      { signal: options.signal }
    ).then((data) => page(data, "The Lock-in codes response was incomplete."));
  },
  lockinCode: (codeId) => request(`/operations/admin/lockin-codes/${id(codeId, "Lock-in code identifier")}`),
  createLockinCodes(body) {
    return request("/operations/admin/lockin-codes", {
      method: "POST",
      body: { ...body, reason: reason(body.reason) }
    });
  },
  lockinCodeAction(codeId, body) {
    return request(`/operations/admin/lockin-codes/${id(codeId, "Lock-in code identifier")}/actions`, {
      method: "POST",
      body: { ...body, reason: reason(body.reason) }
    });
  },

  campaigns: (options = {}) => request(pagePath("/operations/admin/notifications/campaigns", options)).then((data) => page(data, "The notification campaign list response was incomplete.")),
  createCampaign(body) {
    return request("/operations/admin/notifications/campaigns", { method: "POST", body: { ...body, reason: reason(body.reason) } });
  },
  campaignAudience: (campaignId) => request(`/operations/admin/notifications/campaigns/${id(campaignId, "campaign identifier")}/audience`),
  dispatchCampaign(campaignId, dispatchReason, recipientCount = undefined) {
    return request(`/operations/admin/notifications/campaigns/${id(campaignId, "campaign identifier")}/dispatch`, { method: "POST", body: { reason: reason(dispatchReason), expected_recipient_count: recipientCount } });
  },

  moderationReports(options = {}) {
    return request("/moderation/reports" + buildQueryString({ page_size: options.pageSize || 25, status: options.status, assignment: options.assignment }));
  },
  transitionModerationReport(reportId, body) {
    return request(`/moderation/reports/${id(reportId, "report identifier")}/transition`, { method: "POST", body });
  },

  reports: () => request("/operations/reports"),
  previewReport(reportCode, filters = {}, outputFormat = "csv") {
    return request("/operations/reports/previews", { method: "POST", body: { report_code: reportCode, filters, output_format: outputFormat } });
  },
  executeReport(exportId, confirmationToken) {
    return request(`/operations/reports/${id(exportId, "export identifier")}/execute`, {
      method: "POST",
      body: { confirmation_token: confirmationToken },
      responseType: "blob"
    });
  },

  // Admin 3.0 Study Plan Control Center (`/api/v1/operations/admin/study-plan/*`)
  examPeriods: (signal) => request("/operations/admin/study-plan/exam-periods", { signal }),
  examPeriod: (periodId, signal) => request(`/operations/admin/study-plan/exam-periods/${id(periodId)}`, { signal }),
  saveExamPeriod(periodId, fields, changeReason) {
    const base = "/operations/admin/study-plan/exam-periods";
    return request(periodId ? `${base}/${id(periodId)}` : base, {
      method: periodId ? "PUT" : "POST", body: { ...fields, reason: reason(changeReason) }
    });
  },
  examSubject: (periodId, subjectId, signal) => request(`/operations/admin/study-plan/exam-periods/${id(periodId)}/subjects/${id(subjectId)}`, { signal }),
  saveExamSubject(periodId, subjectId, fields, changeReason) {
    return request(`/operations/admin/study-plan/exam-periods/${id(periodId)}/subjects/${id(subjectId)}`, {
      method: "PUT", body: { ...fields, reason: reason(changeReason) }
    });
  },
  studyPlanOverview: () => request("/operations/admin/study-plan/overview"),
  studyPlanDifficulties: () => request("/operations/admin/study-plan/difficulties"),
  updateStudyPlanDifficulties({ items, changeReason }) {
    return request("/operations/admin/study-plan/difficulties", {
      method: "POST",
      body: { items, reason: reason(changeReason) }
    });
  },
  studyPlanConfigs: () => request("/operations/admin/study-plan/configs"),
  createStudyPlanConfigDraft({ config, notes = "" }) {
    return request("/operations/admin/study-plan/configs", {
      method: "POST",
      body: { config, notes: String(notes || "").trim() }
    });
  },
  studyPlanConfigAction(configId, actionName, changeReason) {
    return request(`/operations/admin/study-plan/configs/${id(configId, "config identifier")}/${encodeURIComponent(actionName)}`, {
      method: "POST",
      body: { reason: reason(changeReason) }
    });
  },
  studyPlanRollouts: () => request("/operations/admin/study-plan/rollouts"),
  updateStudyPlanRollout({ cohortId, enabled, shadowMode, aiEnabled, assistantEnabled, configVersionId = null, changeReason }) {
    return request("/operations/admin/study-plan/rollouts", {
      method: "PUT",
      body: {
        cohort_id: id(cohortId, "cohort identifier"),
        enabled: Boolean(enabled),
        shadow_mode: Boolean(shadowMode),
        ai_enabled: Boolean(aiEnabled),
        assistant_enabled: Boolean(assistantEnabled),
        ...(configVersionId ? { config_version_id: id(configVersionId, "config version identifier") } : {}),
        reason: reason(changeReason)
      }
    });
  },
  studyPlanAiTelemetry: () => request("/operations/admin/study-plan/ai-telemetry"),
  updateStudyPlanAiControl({ aiMonthlyBudgetApproved = undefined, assistantDailyQuota = undefined, changeReason }) {
    const body = { reason: reason(changeReason) };
    if (aiMonthlyBudgetApproved !== undefined) body.ai_monthly_budget_approved = Boolean(aiMonthlyBudgetApproved);
    if (assistantDailyQuota !== undefined) body.assistant_daily_quota = Number(assistantDailyQuota);
    return request("/operations/admin/study-plan/ai-telemetry", { method: "POST", body });
  },
  studyPlanOperations: () => request("/operations/admin/study-plan/operations"),
  freeAccessSubjects: (filters = {}) => request(`/operations/admin/free-access/subjects${buildQueryString({
    q: filters.q?.trim(),
    program: filters.program,
    cohort: filters.cohort,
    status: filters.status
  })}`),
  updateFreeAccessSubject: (subjectId, body) => request(
    `/operations/admin/free-access/subjects/${id(subjectId, "subject identifier")}`,
    { method: "PUT", body }
  ),
  bulkFreeAccess: (body) => request("/operations/admin/free-access/bulk", { method: "POST", body }),
  freeAccessConfig: () => request("/operations/admin/free-access/config"),
  updateFreeAccessConfig: (body) => request("/operations/admin/free-access/config", { method: "PUT", body }),
  freeAccessAnalytics: (days = 30) => request(`/operations/admin/free-access/analytics?days=${Math.max(1, Number(days) || 30)}`),
  freeAccessAudit: () => request("/operations/admin/free-access/audit")
};
