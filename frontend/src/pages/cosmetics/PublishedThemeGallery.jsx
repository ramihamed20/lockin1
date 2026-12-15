import { useEffect, useState } from "react";
import { useI18n } from "../../components/I18nProvider.jsx";
import { EmptyState } from "../../components/ui/index.jsx";
import { request } from "../../api/client.js";
import { normalizePublishedThemes } from "../../lib/cosmetics/publishedThemes.js";
import ThemePreviewGallery from "./ThemePreviewGallery.jsx";

export default function PublishedThemeGallery() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState({ key: "", payload: null, error: false });
  const key = `${page}:${retry}`;
  useEffect(() => {
    const controller = new AbortController();
    request(`/cosmetics/themes?page=${page}&page_size=25`, { signal: controller.signal }).then(
      (payload) => {
        if (!controller.signal.aborted) setState({ key, payload, error: false });
      },
      () => {
        if (!controller.signal.aborted) setState({ key, payload: null, error: true });
      }
    );
    return () => controller.abort();
  }, [page, key]);

  if (state.key !== key) return <p role="status">{ar ? "جاري تحميل المظاهر…" : "Loading themes…"}</p>;
  if (state.error || !Array.isArray(state.payload?.results)) return (
    <div>
      <EmptyState title={ar ? "تعذر تحميل المظاهر" : "Could not load themes"} />
      <button type="button" className="btn btn-soft" onClick={() => setRetry((n) => n + 1)}>{ar ? "إعادة المحاولة" : "Retry"}</button>
    </div>
  );
  const themes = normalizePublishedThemes(state.payload, locale);
  return (
    <section>
      <p>{ar ? "معاينة المظاهر المنشورة فقط؛ لا تغيّر مظهر الحساب." : "Published themes preview only; your account theme is unchanged."}</p>
      {themes.length ? <ThemePreviewGallery key={page} themes={themes} /> :
        <EmptyState title={ar ? "لا توجد مظاهر منشورة" : "No published themes"} />}
      <div className="cosmetic-gallery-screens">
        <button type="button" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>{ar ? "السابق" : "Previous"}</button>
        <button type="button" disabled={!state.payload.next} onClick={() => setPage((n) => n + 1)}>{ar ? "التالي" : "Next"}</button>
      </div>
    </section>
  );
}
