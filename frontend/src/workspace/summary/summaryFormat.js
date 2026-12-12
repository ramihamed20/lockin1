/** Summary colours: an accent for headings and a soft tint for panels. */
export const SUMMARY_COLORS = {
  blue: { accent: "#2f6fdb", soft: "#eaf1fd", ink: "#1b3f80" },
  green: { accent: "#1f9d74", soft: "#e5f6ef", ink: "#0f5a42" },
  amber: { accent: "#d68a00", soft: "#fdf3e1", ink: "#7a4d00" }
};

/** Pages written in a keyboard summary, in sheet order. */
export function writtenTextPages(summary) {
  return Object.entries(summary?.pages || {})
    .map(([page, text]) => ({ page: Number(page), text: String(text || "").trim() }))
    .filter((item) => Number.isInteger(item.page) && item.text)
    .sort((a, b) => a.page - b.page);
}
