import { objectPayload, pagePayload } from "./payloads.js";
import { ApiError, request } from "./client.js";
import { buildQueryString } from "./pagination.js";
import { activeStudyClient } from "../offline/activeStudy.js";

const SESSION_ACTIONS = new Set(["pause", "resume", "complete", "abandon"]);
const LOCK_IN_ACTIONS = new Set(["pause", "resume", "complete", "abandon", "start-break", "end-break"]);
const SIDEBARS = new Set(["closed", "thumbnails", "notes"]);
const WORKSPACE_TOOLS = new Set(["", "pen", "pencil", "highlighter", "eraser", "line", "arrow", "rectangle", "circle", "text", "sticky-note"]);

/**
 * Query parameters for one document scope. An empty scope addresses the
 * University study document, so every existing caller keeps its meaning.
 * @param {{edition?: string, view?: string}|null} scope
 */
function scopeQuery(scope) {
  return {
    ...(scope?.edition && scope.edition !== "university" ? { edition: scope.edition } : {}),
    ...(scope?.view && scope.view !== "study" ? { view: scope.view } : {})
  };
}

/** Server-authoritative Focus document, session, workspace, and annotation contracts. */
export const focusApi = {
  /** Admin Lo-Fi scenes, in order; an empty list means the built-in lofi scene. */
  async getLofiScenes() {
    const payload = objectPayload(await request("/focus/paper-workspace/scenes"), "The Lo-Fi scenes could not be loaded.");
    return Array.isArray(payload.scenes) ? /** @type {any[]} */ (payload.scenes).filter((scene) => scene && typeof scene.id === "string" && typeof scene.url === "string") : [];
  },

  /**
   * Embeddable YouTube videos for the Paper Workspace search box. The server
   * holds the API key; only ids, titles, channels and thumbnails come back.
   * @param {string} query
   * @returns {Promise<Array<{ video_id: string, title: string, channel_title: string, thumbnail: string }>>}
   */
  async searchYouTube(query) {
    const payload = objectPayload(
      await request(`/focus/paper-workspace/youtube-search${buildQueryString({ q: query })}`),
      "YouTube search failed."
    );
    if (!Array.isArray(payload.results)) throw new ApiError(500, payload, "YouTube search failed.", "invalid_response");
    return /** @type {any[]} */ (payload.results).filter((item) => item && typeof item.video_id === "string");
  },

  // Managed Active Study. Each method reaches Django first; when the network
  // is gone and the sheet was downloaded, the offline client answers with the
  // same response shape from this device and queues the result for sync.
  async getManagedActiveStudyAvailability(sheetId, edition = "") {
    return objectPayload(await activeStudyClient.availability({ sheetId, edition },
      () => request(`/focus/managed-active-study/sheets/${sheetId}` + (edition ? `?edition=${encodeURIComponent(edition)}` : ""))
    ), "Active Study availability could not be loaded.");
  },

  async startManagedActiveStudy({ sheetId, difficulty, edition = "", studyMode = "standard", pagesPerCheckpoint = undefined, questionsPerCheckpoint = undefined, pageStart = undefined, pageEnd = undefined, replaceExisting = false }) {
    // An omitted edition means the University Sheet, which is what this
    // endpoint always meant.
    const rangeFields = Number.isInteger(pageStart) && Number.isInteger(pageEnd) && pageEnd >= pageStart
      ? { page_start: pageStart, page_end: pageEnd }
      : {};
    return objectPayload(await activeStudyClient.start({ sheetId, difficulty, edition, studyMode, pagesPerCheckpoint, questionsPerCheckpoint, pageStart, pageEnd, replaceExisting },
      (options = {}) => request("/focus/managed-active-study/start", { ...options, method: "POST", body: { sheet_id: sheetId, difficulty, study_mode: studyMode, replace_existing: replaceExisting, ...(edition ? { edition } : {}), ...rangeFields, ...(studyMode === "custom" ? { pages_per_checkpoint: pagesPerCheckpoint, questions_per_checkpoint: questionsPerCheckpoint } : {}) } })
    ), "Active Study could not be started.");
  },

  async managedActiveStudyAction(runId, action, body = {}) {
    return objectPayload(await activeStudyClient.action(runId, action,
      (serverRunId, options = {}) => request(`/focus/managed-active-study/${serverRunId}/${action}`, { ...options, method: "POST", body }), body
    ), "Active Study could not be updated.");
  },

  /** Online only: the countdown is a convenience, so a device offline keeps its own copy. */
  async savePomodoroClock(runId, clock) {
    return objectPayload(await request(`/focus/managed-active-study/${runId}/pomodoro-clock`, { method: "POST", body: { clock } }), "The Pomodoro timer could not be saved.");
  },

  async getManagedActiveStudyQuestions(runId) {
    return objectPayload(await activeStudyClient.questions(runId,
      (serverRunId, options = {}) => request(`/focus/managed-active-study/${serverRunId}/questions`, options)
    ), "Active Study questions could not be loaded.");
  },

  async answerManagedActiveStudyQuestion(runId, { attemptId, position, selectedAnswer }) {
    return objectPayload(await activeStudyClient.answer(runId, { attemptId, position, selectedAnswer },
      (serverRunId, options = {}) => request(`/focus/managed-active-study/${serverRunId}/answer`, { ...options, method: "POST", body: { attempt_id: attemptId, position, selected_answer: selectedAnswer } })
    ), "The answer could not be saved.");
  },

  /**
   * Grade an attempt. With `answers` ({ position, selectedAnswer }[]) the
   * whole attempt is saved and graded in this one request, and `result.review`
   * carries each question's verdict, so a 50-question exam is not 50 round trips.
   */
  async submitManagedActiveStudy(runId, attemptId, answers = []) {
    const held = answers.map(({ position, selectedAnswer }) => ({ position, selected_answer: selectedAnswer }));
    return objectPayload(await activeStudyClient.submit(runId, attemptId,
      (serverRunId, options = {}) => request(`/focus/managed-active-study/${serverRunId}/submit`, { ...options, method: "POST", body: held.length ? { attempt_id: attemptId, answers: held } : { attempt_id: attemptId } }),
      answers
    ), "The Active Study result could not be saved.");
  },

  async getDocument(documentVersionId) {
    const payload = objectPayload(
      await request(`/focus/documents/${documentVersionId}`),
      "The Focus document response was incomplete."
    );
    if (!payload.document || typeof payload.document !== "object" || typeof payload.annotation_revision !== "number") {
      throw new ApiError(500, payload, "The Focus document response was incomplete.", "invalid_response");
    }
    return payload;
  },

  async listSessions({ page = 1, pageSize = 25 } = {}) {
    return pagePayload(
      await request("/focus/sessions" + buildQueryString({ page, page_size: pageSize })),
      "The Focus session-history response was incomplete."
    );
  },

  async startSession({ documentVersionId, clientInstanceId, plannedDurationSeconds = null }) {
    if (typeof documentVersionId !== "string" || !documentVersionId || typeof clientInstanceId !== "string" || !clientInstanceId) {
      throw new ApiError(0, null, "A document version and stable client session ID are required.", "invalid_request");
    }
    const body = {
      document_version_id: documentVersionId,
      client_instance_id: clientInstanceId
    };
    if (plannedDurationSeconds != null) body.planned_duration_seconds = plannedDurationSeconds;
    return objectPayload(
      await request("/focus/sessions", { method: "POST", body }),
      "The Focus session response was incomplete."
    );
  },

  async sessionAction(sessionId, action) {
    if (!SESSION_ACTIONS.has(action)) {
      throw new ApiError(0, null, "This Focus session action is not supported.", "invalid_request");
    }
    return objectPayload(
      await request(`/focus/sessions/${sessionId}/${action}`, { method: "POST", body: {} }),
      "The Focus session action response was incomplete."
    );
  },

  async getLockInAvailability() {
    return objectPayload(await request("/focus/lock-in/availability"), "Lockin availability could not be checked.");
  },

  async getLockIn() {
    return objectPayload(
      await request("/focus/lock-in"),
      "The Lock In setup response was incomplete."
    );
  },

  async startLockIn({ documentVersionId = null, clientInstanceId, sessionType, plannedDurationSeconds = null, breakDurationSeconds = null, teamId = null, teamName = "", anonymous = false, goal = "", topic = "", note = "", tasks = [], experienceVersion = 1, edition = "university", pageStart = 1, pageEnd = null }) {
    if (typeof clientInstanceId !== "string" || !clientInstanceId || typeof sessionType !== "string") {
      throw new ApiError(0, null, "A stable session ID and session type are required.", "invalid_request");
    }
    const body = {
      client_instance_id: clientInstanceId,
      session_type: sessionType,
      goal,
      topic,
      note,
      tasks
    };
    if (experienceVersion === 2) {
      Object.assign(body, { experience_version: 2, edition, page_start: pageStart, page_end: pageEnd });
    }
    if (teamId) body.team_id = teamId;
    if (teamName) body.team_name = teamName;
    if (anonymous) body.anonymous = true;
    if (documentVersionId) body.document_version_id = documentVersionId;
    if (plannedDurationSeconds != null) body.planned_duration_seconds = plannedDurationSeconds;
    if (breakDurationSeconds != null) body.break_duration_seconds = breakDurationSeconds;
    return objectPayload(
      await request("/focus/lock-in", { method: "POST", body }),
      "The Lock In session response was incomplete."
    );
  },

  async getLockInSession(sessionId) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}`),
      "The Lock In session could not be recovered."
    );
  },

  async listLockInTeams() {
    return objectPayload(
      await request("/focus/lock-in/teams"),
      "The Lock In teams response was incomplete."
    );
  },

  async createLockInTeam(name) {
    return objectPayload(
      await request("/focus/lock-in/teams", { method: "POST", body: typeof name === "string" ? { name } : name }),
      "The study team could not be created."
    );
  },

  async joinLockInTeam(inviteCode, anonymous = false) {
    return objectPayload(
      await request("/focus/lock-in/teams/join", { method: "POST", body: { invite_code: inviteCode, ...(anonymous ? { anonymous: true } : {}) } }),
      "The study team could not be joined."
    );
  },

  async getLockInLeaderboard(period = "weekly", metric = "time") {
    if (!["weekly", "all_time"].includes(period)) throw new ApiError(0, null, "Unsupported period.", "invalid_request");
    if (!["time", "sheets", "accuracy", "continuous"].includes(metric)) throw new ApiError(0, null, "Unsupported ranking.", "invalid_request");
    return objectPayload(await request(`/focus/lock-in/leaderboard?period=${period}&metric=${metric}`), "Leaderboard could not be loaded.");
  },

  async uploadLockInTeamImage(teamId, file) {
    const body = new FormData();
    body.append("file", file);
    return objectPayload(await request(`/focus/lock-in/teams/${teamId}/image`, { method: "POST", body }), "The team picture could not be saved.");
  },

  async getLockInTeam(teamId) {
    return objectPayload(await request(`/focus/lock-in/teams/${teamId}`), "Team could not be loaded.");
  },

  async updateLockInTeam(teamId, changes) {
    return objectPayload(await request(`/focus/lock-in/teams/${teamId}`, { method: "PATCH", body: changes }), "Team could not be updated.");
  },

  async lockInTeamAction(teamId, action, body = {}) {
    if (!["kick", "transfer-host", "leave", "end", "regenerate-code"].includes(action)) throw new ApiError(0, null, "Unsupported team action.", "invalid_request");
    return objectPayload(await request(`/focus/lock-in/teams/${teamId}/${action}`, { method: "POST", body }), "Team could not be updated.");
  },

  async joinLockInTeamSession(teamId) {
    return objectPayload(
      await request(`/focus/lock-in/teams/${teamId}/join-session`, { method: "POST", body: {} }),
      "The team Lockin could not be joined."
    );
  },

  async getLockInTeamMessages(teamId) {
    return objectPayload(
      await request(`/focus/lock-in/teams/${teamId}/messages`),
      "The study team messages could not be loaded."
    );
  },

  async sendLockInTeamMessage(teamId, body) {
    return objectPayload(
      await request(`/focus/lock-in/teams/${teamId}/messages`, { method: "POST", body: { body } }),
      "The study team message could not be sent."
    );
  },

  async lockInAction(sessionId, action) {
    if (!LOCK_IN_ACTIONS.has(action)) {
      throw new ApiError(0, null, "This Lock In action is not supported.", "invalid_request");
    }
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/${action}`, { method: "POST", body: {} }),
      "The Lock In session could not be updated."
    );
  },

  async setLockInPresence(sessionId, presence) {
    if (!["focused", "break", "away"].includes(presence)) throw new ApiError(0, null, "Unsupported presence.", "invalid_request");
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/presence`, { method: "POST", body: { presence } }),
      "Presence could not be updated."
    );
  },

  async leaveLockInSession(sessionId) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/leave-session`, { method: "POST", body: {} }),
      "The team Lockin could not be left."
    );
  },

  async updateLockInGoal(sessionId, { goalPages, completedPages, expectedRevision }) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/goal`, {
        method: "PUT",
        body: { goal_pages: goalPages, completed_pages: completedPages, expected_revision: expectedRevision }
      }),
      "Your progress could not be saved."
    );
  },

  async updateLockInNote(sessionId, { body, expectedRevision = null }) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/note`, {
        method: "PATCH",
        body: { body, expected_revision: expectedRevision }
      }),
      "The session note could not be saved."
    );
  },

  async addLockInTask(sessionId, { clientTaskId, title }) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/tasks`, {
        method: "POST",
        body: { client_task_id: clientTaskId, title }
      }),
      "The session task could not be saved."
    );
  },

  async toggleLockInTask(sessionId, taskId) {
    return objectPayload(
      await request(`/focus/lock-in/${sessionId}/tasks/${taskId}/toggle`, { method: "POST", body: {} }),
      "The session task could not be updated."
    );
  },

  async updateWorkspace(sessionId, { expectedRevision, currentPage, pageCount = null, zoom, sidebar, activeTool = "", layout = {}, openTabs = [] }) {
    if (!SIDEBARS.has(sidebar) || !WORKSPACE_TOOLS.has(activeTool)) {
      throw new ApiError(0, null, "The Focus workspace state contains an unsupported value.", "invalid_request");
    }
    const body = {
      expected_revision: expectedRevision,
      current_page: currentPage,
      zoom,
      sidebar,
      active_tool: activeTool,
      layout,
      open_tabs: openTabs
    };
    if (pageCount != null) body.page_count = pageCount;
    return objectPayload(
      await request(`/focus/sessions/${sessionId}/workspace`, { method: "PATCH", body }),
      "The Focus workspace response was incomplete."
    );
  },

  // `scope` names which of the sheet's PDFs the marks belong to: an edition
  // and either its study document or its Sheet Summary. Omitted means the
  // University study document, which is what this endpoint always meant.
  async getAnnotations(documentVersionId, { pages = [1], page = 1, pageSize = 250, scope = null, wide = false } = {}) {
    const limit = wide ? 50 : 10;
    const validPages = Array.from(new Set(pages.map(Number).filter((value) => Number.isInteger(value) && value > 0))).slice(0, limit);
    if (!validPages.length || pages.length > limit) {
      throw new ApiError(0, null, "Focus annotations exceed the valid page batch size.", "invalid_request");
    }
    const payload = objectPayload(
      await request(`/focus/documents/${documentVersionId}/annotations` + buildQueryString({ pages: validPages, page, page_size: pageSize, ...(wide ? { wide: 1 } : {}), ...scopeQuery(scope) })),
      "The Focus annotation response was incomplete."
    );
    if (typeof payload.collection_revision !== "number") {
      throw new ApiError(500, payload, "The Focus annotation response was incomplete.", "invalid_response");
    }
    return {
      ...pagePayload(payload, "The Focus annotation response was incomplete."),
      collection_revision: payload.collection_revision
    };
  },

  async syncAnnotations(documentVersionId, { expectedCollectionRevision, idempotencyKey, annotations = [], deletedIds = [], scope = null }) {
    if (annotations.length + deletedIds.length > 100) {
      throw new ApiError(0, null, "A Focus sync can contain at most 100 mutations.", "invalid_request");
    }
    return objectPayload(
      await request(`/focus/documents/${documentVersionId}/annotations` + buildQueryString(scopeQuery(scope)), {
        method: "POST",
        body: {
          expected_collection_revision: expectedCollectionRevision,
          idempotency_key: idempotencyKey,
          annotations,
          deleted_ids: deletedIds
        }
      }),
      "The Focus annotation sync response was incomplete."
    );
  }
};
