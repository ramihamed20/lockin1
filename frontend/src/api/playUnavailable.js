// Replaced at build time; no administrative or store API implementation.
const unavailable = () => Promise.reject(new Error("Unavailable in this app."));
export const adminControlApi = { contentSubjects: unavailable };
export const storeApi = { applyTheme: unavailable, summary: unavailable };
