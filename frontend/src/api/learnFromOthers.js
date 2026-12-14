import { API_BASE_PATH, request } from "./client.js";

const base = "/catalog/learn-from-others";
const questionsPath = (destination, source) => `${base}/${encodeURIComponent(destination)}/questions/${encodeURIComponent(source)}`;

export const learnFromOthersApi = {
  options: (signal) => request(`${base}/options`, { signal }),
  save: (destinationId) => request(`${base}/options`, {
    method: "PUT",
    body: { destination_id: destinationId },
    allowOfflineQueue: false
  }),
  saveSelection: ({ enabled, destinationIds }) => request(`${base}/options`, {
    method: "PUT",
    body: {
      enabled: Boolean(enabled),
      destination_ids: destinationIds,
      destination_id: enabled && destinationIds.length ? destinationIds[0] : null
    },
    allowOfflineQueue: false
  }),
  sheets: (destination, signal) => request(`${base}/${encodeURIComponent(destination)}/sheets`, { signal }),
  pdfUrl: (destination, documentId) => `${API_BASE_PATH}${base}/${encodeURIComponent(destination)}/sheets/${encodeURIComponent(documentId)}/view`,
  questions: (destination, source, sheetId, signal) => request(
    questionsPath(destination, source) + (sheetId ? `/${encodeURIComponent(sheetId)}` : ""),
    { signal }
  ),
  answer: (destination, source, sheetId, questionId, choiceIds) => request(
    `${questionsPath(destination, source)}/${encodeURIComponent(sheetId)}/${encodeURIComponent(questionId)}/answer`,
    { method: "POST", body: { choice_ids: choiceIds }, allowOfflineQueue: false }
  )
};

/** The normal Active Study runtime, scoped to an online curriculum grant. */
export function curriculumStudyApi(destination) {
  const call = (path, body) => request(
    `/focus/curriculum-study/${path}${path.includes("?") ? "&" : "?"}curriculum=${encodeURIComponent(destination)}`,
    body === undefined ? {} : { method: "POST", body, allowOfflineQueue: false }
  );
  return {
    getManagedActiveStudyAvailability: (sheetId, edition) => call(`sheets/${sheetId}?edition=${encodeURIComponent(edition)}`),
    startManagedActiveStudy: ({ sheetId, difficulty, edition, studyMode, pagesPerCheckpoint, questionsPerCheckpoint, replaceExisting }) => call("start", {
      sheet_id: sheetId, difficulty, edition, study_mode: studyMode, replace_existing: replaceExisting,
      ...(studyMode === "custom" ? { pages_per_checkpoint: pagesPerCheckpoint, questions_per_checkpoint: questionsPerCheckpoint } : {})
    }),
    managedActiveStudyAction: (runId, action, body = {}) => call(`${runId}/${action}`, body),
    savePomodoroClock: (runId, clock) => call(`${runId}/pomodoro-clock`, { clock }),
    getManagedActiveStudyQuestions: runId => call(`${runId}/questions`),
    submitManagedActiveStudy: (runId, attemptId, answers = []) => call(`${runId}/submit`, {
      attempt_id: attemptId,
      answers: answers.map(({ position, selectedAnswer }) => ({ position, selected_answer: selectedAnswer }))
    })
  };
}
