export function humanize(value) {
  return String(value || "Not available").replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}


export function AdminNotice({ error = null, message = "" }) {
  if (!error && !message) return null;
  const importErrors = Array.isArray(error?.payload?.errors) ? error.payload.errors : [];
  // useAsyncData reports load failures as strings; request handlers pass the
  // error object. Both must show their text, never an empty red box.
  const text = typeof error === "string" ? error : error?.message || (error ? "Something went wrong. Try again." : message);
  return <div className={`form-alert ${error ? "error" : "success"}`} role={error ? "alert" : "status"}>
    {text}
    {importErrors.slice(0, 8).map((item, index) => <small key={`${item.index}-${item.field}-${index}`}>Question {Number(item.index) + 1 || "batch"} · {item.field}: {item.message}</small>)}
  </div>;
}

