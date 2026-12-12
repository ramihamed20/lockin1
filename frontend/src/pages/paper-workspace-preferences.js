export const DIFFICULTIES = ["easy", "medium", "hard"];
// Study session lengths. The Lo-Fi loop never decides how long a session is:
// it repeats until the timer ends, whatever the clip's own length.
export const SESSION_MINUTES = [25, 50, 60];
export const DEFAULT_MINUTES = 50;

export function readStorage(key) {
  try { return window.localStorage.getItem(key); } catch { return null; }
}
export function writeStorage(key, value) {
  try { window.localStorage.setItem(key, value); } catch { /* storage unavailable */ }
}
