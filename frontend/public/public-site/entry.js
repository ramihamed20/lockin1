// Existing signup, verification, and student bookmarks use hash routes at /.
if (
  window.location.hash.startsWith("#/") ||
  new URL(window.location.href).searchParams.has("oauth") ||
  (window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true)
) {
  const app = new URL("/index.html", window.location.origin);
  app.search = window.location.search;
  app.hash = window.location.hash.startsWith("#/") ? window.location.hash : "#/";
  window.location.replace(app.href);
}
