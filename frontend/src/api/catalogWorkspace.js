import { request } from "./client.js";
import { generateIdempotencyKey } from "./pagination.js";
import { resolveContent, resolveQuestions, resolveStored } from "../offline/resolver.js";
import { answerQuestionOffline } from "../offline/queue.js";

export const catalogWorkspaceApi = {
  /** @param {{ materialSlug?: string, paper?: boolean, signal?: AbortSignal }} [options] */
  materials({ materialSlug = "", paper = false, signal } = {}) {
    const params = new URLSearchParams();
    if (materialSlug) params.set("material", materialSlug);
    if (paper) params.set("view", "paper");
    const query = params.toString();
    return request("/catalog/materials" + (query ? "?" + query : ""), { signal });
  },
  /** @param {{ signal?: AbortSignal }} [options] */
  materialSummaries({ signal } = {}) {
    return request("/catalog/materials?summary=1", { signal });
  },
  /** First Year subjects a Second Year student can add to their own list. */
  /** @param {{ signal?: AbortSignal }} [options] */
  addedSubjects({ signal } = {}) {
    return request("/catalog/added-subjects", { signal });
  },
  addSubject(materialSlug) {
    return request("/catalog/added-subjects", { method: "POST", body: { material_slug: materialSlug } });
  },
  /** Ask an operator to swap one added subject for another. */
  requestSubjectChange({ remove, add, note = "" }) {
    return request("/catalog/added-subjects/change-requests", { method: "POST", body: { remove, add, note } });
  },
  subjectChangeRequests() {
    return request("/catalog/added-subjects/change-requests");
  },
  adminSubjectRequests({ status = "" } = {}) {
    return request(`/operations/admin/subject-requests${status ? `?status=${encodeURIComponent(status)}` : ""}`);
  },
  decideSubjectRequest(id, { decision, adminNote = "" }) {
    return request(`/operations/admin/subject-requests/${encodeURIComponent(id)}`, { method: "POST", body: { decision, admin_note: adminNote } });
  },
  /**
   * The Questions directory. Same subjects and same sheet names as
   * `materials()`, narrowed to the sheets that carry published questions.
   * @param {string} [source]
   * @param {string} [userId]
   * @param {{signal?: AbortSignal}} [options]
   */
  questionMaterials(source = "", userId = "", { signal } = {}) {
    return resolveStored(userId, `question-directory:${source}`, () => request("/catalog/questions" + (source ? `?source=${encodeURIComponent(source)}` : ""), { signal }));
  },
  /** @param {{ signal?: AbortSignal }} [options] */
  mixedQuestions({ signal } = {}) {
    return request("/catalog/questions/mix", { signal });
  },
  /**
   * One Material sheet's published questions (optionally scoped to a Study Plan batch).
   * @param {string} sheetId
   * @param {{ signal?: AbortSignal, source?: string, userId?: string, planTask?: string, questionIds?: string }} [options]
   */
  sheetQuestions(sheetId, { signal, source = "", userId = "", planTask = "", questionIds = "" } = {}) {
    const params = new URLSearchParams();
    if (source) params.set("source", source);
    if (planTask) params.set("plan_task", planTask);
    if (questionIds) params.set("question_ids", questionIds);
    const qs = params.toString();
    const fetchUrl = `/catalog/sheets/${encodeURIComponent(sheetId)}/questions${qs ? `?${qs}` : ""}`;
    if (planTask || questionIds) {
      return request(fetchUrl, { signal });
    }
    return resolveQuestions(userId, sheetId, source, () => request(fetchUrl, { signal }));
  },
  /**
   * Submit one answer. The server grades it and awards its XP exactly once, so
   * a retry returns the answer already recorded rather than a second award.
   * @param {string} sheetId
   * @param {string} questionId
   * @param {string[]} choiceIds
   */
  answerQuestion(sheetId, questionId, choiceIds, { userId = "", source = "" } = {}) {
    return resolveContent(userId, () => request(`/catalog/sheets/${encodeURIComponent(sheetId)}/questions/${encodeURIComponent(questionId)}/answer`, {
      method: "POST", retryable: true, body: { choice_ids: choiceIds }
    }), () => answerQuestionOffline(userId, sheetId, source, questionId, choiceIds));
  },
  /**
   * Try an answered question again. The first correct retry can earn reduced
   * XP. Wrong tries count in Review once per `retryKey`.
   * @param {string} sheetId
   * @param {string} questionId
   * @param {string[]} choiceIds
   */
  retryQuestion(sheetId, questionId, choiceIds, retryKey = generateIdempotencyKey()) {
    return request(`/catalog/sheets/${encodeURIComponent(sheetId)}/questions/${encodeURIComponent(questionId)}/retry`, {
      method: "POST", retryable: true, body: { choice_ids: choiceIds, retry_key: retryKey }
    });
  },
  /**
   * @param {string} materialSlug
   * @param {string} sheetSlug
   * @param {{ signal?: AbortSignal, view?: string }} [options] `view: "summary"`
   * resolves that edition's Sheet Summary instead of its study PDF.
   */
  resolve(materialSlug, sheetSlug, { signal, view = "" } = {}) {
    return request(`/catalog/documents/${encodeURIComponent(materialSlug)}/${encodeURIComponent(sheetSlug)}` + (view && view !== "study" ? `?view=${encodeURIComponent(view)}` : ""), { signal });
  },
  get(documentId) { return request(`/catalog/documents/${documentId}/workspace`); },
  probe(documentId) { return request(`/catalog/documents/${documentId}/workspace?probe=1`); },
  save(documentId, expectedRevision, state, idempotencyKey = generateIdempotencyKey()) {
    return request(`/catalog/documents/${documentId}/workspace`, {
      method: "PATCH", retryable: true, allowOfflineQueue: true,
      body: { expected_revision: expectedRevision, state, idempotency_key: idempotencyKey }
    });
  }
};
