export function writtenDraftKey(userId, question) {
  if (!userId) return "";
  return "lockin:written-draft:v1:" + JSON.stringify([
    String(userId), question.id, question.kind, question.response_slots
  ]);
}

export function readWrittenDraft(key, slots, maxFieldLength) {
  const empty = Array.from({ length: slots }, () => "");
  if (!key) return empty;
  try {
    const values = JSON.parse(window.sessionStorage.getItem(key) || "null");
    return Array.isArray(values) && values.length === slots &&
      values.every((value) => typeof value === "string" && value.length <= maxFieldLength)
      ? values
      : empty;
  } catch {
    return empty;
  }
}

export function writeWrittenDraft(key, values) {
  if (!key) return false;
  try {
    if (values.some((value) => value.length)) {
      window.sessionStorage.setItem(key, JSON.stringify(values));
    } else {
      window.sessionStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
