import { objectPayload, pagePayload } from "./payloads.js";
import { ApiError, request } from "./client.js";
import { buildQueryString } from "./pagination.js";

/**
 * Public, server-filtered education hierarchy. It deliberately accepts only
 * the documented immediate-parent filter; descendant traversal is performed
 * through user navigation, not guessed client-side paths.
 */
export const educationApi = {
  async listNodes({ parentId = null, page = 1, pageSize = 25 } = {}) {
    const payload = await request(
      "/education/nodes" + buildQueryString({ parent: parentId, page, page_size: pageSize }),
      { dedupe: true }
    );
    return pagePayload(payload, "The education-node list response was incomplete.");
  },

  async getNode(nodeId) {
    const payload = objectPayload(
      await request(`/education/nodes/${nodeId}`, { dedupe: true }),
      "The education-node response was incomplete."
    );
    if (!payload.node || typeof payload.node !== "object" || !Array.isArray(payload.breadcrumbs)) {
      throw new ApiError(500, payload, "The education-node response was incomplete.", "invalid_response");
    }
    return payload;
  }
};

/** Public learning-object discovery and detail. */
export const learningApi = {
  async listLearningObjects({ nodeId = null, contentType = null, page = 1, pageSize = 25 } = {}) {
    const payload = await request(
      "/learning-objects" +
        buildQueryString({ node: nodeId, content_type: contentType, page, page_size: pageSize }),
      { dedupe: true }
    );
    return pagePayload(payload, "The learning-object list response was incomplete.");
  },

  async getLearningObject(learningObjectId) {
    return objectPayload(
      await request(`/learning-objects/${learningObjectId}`, { dedupe: true }),
      "The learning-object response was incomplete."
    );
  }
};

/** Authenticated, server-indexed search. */
export const discoveryApi = {
  /**
   * @param {{query?: string, kinds?: string[], contentTypes?: string[], academicPath?: string, limit?: number | null, page?: number, pageSize?: number, signal?: AbortSignal}} [options]
   */
  async search({ query = "", kinds = [], contentTypes = [], academicPath = "", limit = null, page = 1, pageSize = 25, signal } = {}) {
    const paging = limit == null ? { page, page_size: pageSize } : { limit };
    const payload = await request(
      "/search" +
        buildQueryString({
          q: query,
          kinds,
          content_types: contentTypes,
          academic_path: academicPath,
          ...paging
        }),
      { signal }
    );
    return pagePayload(payload, "The search response was incomplete.");
  }
};

/** Account-scoped dashboard metadata. Learning activity lives in progressApi. */
export const dashboardApi = {
  /** @param {{ signal?: AbortSignal }} [options] */
  async accountDashboard({ signal } = {}) {
    return objectPayload(
      await request("/dashboard", { signal }),
      "The account dashboard response was incomplete."
    );
  }
};
