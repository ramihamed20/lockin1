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
