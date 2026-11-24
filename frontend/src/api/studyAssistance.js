import { request, ApiError } from "./client.js";
import { objectPayload } from "./payloads.js";
import { buildQueryString } from "./pagination.js";
import { normalizeAssistanceIdea } from "../lib/studyAssistance.js";

const documentPath = (id) => "/catalog/documents/" + encodeURIComponent(id) + "/assistance";
const adminPath = (id) => "/operations/admin/content/sheets/" + encodeURIComponent(id) + "/assistance";

export const studyAssistanceApi = {
  /** @param {string} documentId @param {{page?: number, view?: string, saved?: boolean, signal?: AbortSignal}} [options] */
  async list(documentId, options = {}) {
    const { page, view = "study", saved = false, signal } = options;
    const query = buildQueryString({ page: saved ? undefined : page, view, saved: saved ? "true" : undefined });
    const payload = objectPayload(await request(documentPath(documentId) + query, { signal }), "Study help could not be loaded.");
    return { versionId: payload.version_id, results: (Array.isArray(payload.results) ? payload.results : []).map(normalizeAssistanceIdea).filter(Boolean) };
  },
  async save(documentId, ideaId, view, saved) {
    const payload = objectPayload(await request(documentPath(documentId) + "/" + encodeURIComponent(ideaId) + "/saved", {
      method: "PUT", body: { view, saved }, allowOfflineQueue: false
    }), "The idea could not be saved.");
    const idea = normalizeAssistanceIdea(payload.idea);
    if (!idea || idea.id !== ideaId || idea.saved !== saved) throw new ApiError(502, null, "The save was not confirmed.", "invalid_response");
    return idea;
  }
};

export const studyAssistanceAdminApi = {
  async importContext(sheetId, edition, view, signal) {
    return objectPayload(await request(adminPath(sheetId) + "/import" + buildQueryString({ edition, view }), { signal }), "Import context could not be loaded.");
  },
  async importCards(sheetId, payload, publish = false, previewToken = "") {
    return objectPayload(await request(adminPath(sheetId) + "/import", {
      method: "POST", body: { payload, publish, ...(previewToken ? { preview_token: previewToken } : {}) }, allowOfflineQueue: false
    }), "Cards could not be imported.");
  },
  /** @param {string} sheetId @param {{edition?: string, view?: string, page?: number, pageSize?: number, signal?: AbortSignal}} [options] */
  async list(sheetId, options = {}) {
    const { edition = "university", view = "study", page = 1, pageSize = 100, signal } = options;
    const payload = objectPayload(await request(adminPath(sheetId) + buildQueryString({ edition, view, page, page_size: pageSize }), { signal }), "Study help could not be loaded.");
    return {
      results: Array.isArray(payload.results) ? payload.results : [],
      version_id: String(payload.version_id || ""),
      available: payload.available === true,
      page_count: typeof payload.page_count === "number" ? payload.page_count : null,
      total_count: Number.isInteger(payload.total_count) ? payload.total_count : 0,
      published_count: Number.isInteger(payload.published_count) ? payload.published_count : 0,
      published_page_count: Number.isInteger(payload.published_page_count) ? payload.published_page_count : 0,
      draft_count: Number.isInteger(payload.draft_count) ? payload.draft_count : 0,
      next_position: Number.isInteger(payload.next_position) ? payload.next_position : 0,
      page: Number.isInteger(payload.page) ? payload.page : page,
      page_size: Number.isInteger(payload.page_size) ? payload.page_size : pageSize,
      has_next: payload.has_next === true
    };
  },
  async save(sheetId, ideaId, body) {
    const path = adminPath(sheetId) + (ideaId ? "/" + encodeURIComponent(ideaId) : "");
    const payload = objectPayload(await request(path, { method: ideaId ? "PATCH" : "POST", body }), "The idea could not be saved.");
    return /** @type {any} */ (payload.idea);
  }
};
