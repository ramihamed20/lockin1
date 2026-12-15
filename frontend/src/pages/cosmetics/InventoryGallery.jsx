import { useEffect, useState, useRef } from "react";
import { request } from "../../api/client.js";
import { useI18n } from "../../components/I18nProvider.jsx";
import { EmptyState } from "../../components/ui/index.jsx";

export default function InventoryGallery() {
  const { locale } = useI18n();
  const ar = locale === "ar";
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const mutation = useRef(null);
  const key = page + ":" + retry;

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      request(`/cosmetics/inventory?page=${page}&page_size=25`, { signal: controller.signal }),
      request("/cosmetics/equipped", { signal: controller.signal })
    ]).then(([inventory, equipped]) => {
      if (!controller.signal.aborted) setSnapshot({
        key, inventory, equipped, failed: !Array.isArray(inventory?.results) || !Array.isArray(equipped?.results)
      });
    }, () => {
      if (!controller.signal.aborted) setSnapshot({ key, failed: true });
    });
    return () => controller.abort();
  }, [key, page]);
  useEffect(() => () => mutation.current?.abort(), []);

  async function change(slot, ownershipId) {
    if (mutation.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    setBusy(true); setError(false);
    try {
      await request("/cosmetics/equipped", {
        method: "PATCH", body: { slot, ownership_id: ownershipId },
        retryable: false, allowOfflineQueue: false, signal: controller.signal
      });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) {
        mutation.current = null;
        setBusy(false);
        setRetry((n) => n + 1);
      }
    }
  }
  return <section className="decoration-gallery" aria-labelledby="inventory-title" data-testid="cosmetic-inventory">
    <header><h2 id="inventory-title">{ar ? "مقتنياتي" : "My collection"}</h2>
      <p>{ar ? "الملكية والاختيار محفوظان في خادم التجربة. تطبيق المظهر على كامل المنصة غير مفعّل بعد." : "Ownership and selection are stored on the staging server. Full-platform styling is not enabled yet."}</p>
    </header>
    {error && <p role="alert">{ar ? "تعذر تأكيد التغيير؛ أُعيد طلب حالة المقتنيات." : "Could not confirm the change; collection state was requested again."}</p>}
    {snapshot?.key !== key ? <p role="status">{ar ? "جاري التحميل…" : "Loading…"}</p> :
      snapshot.failed ? <div><EmptyState title={ar ? "تعذر تحميل المقتنيات" : "Could not load collection"} />
        <button className="btn btn-soft" type="button" onClick={() => setRetry((n) => n + 1)}>{ar ? "إعادة المحاولة" : "Retry"}</button></div> :
        <>
          {!snapshot.inventory.results.length && <EmptyState title={ar ? "لا توجد مقتنيات" : "No owned items"} text={ar ? "ستظهر هنا العناصر التي تمنحها الإدارة لحسابك." : "Items granted to your account by an administrator will appear here."} />}
          <div className="decoration-grid">
            {snapshot.inventory.results.map((row) => {
              const item = row.product;
              const selected = snapshot.equipped.results.some((entry) => entry.ownership.id === row.id);
              return <article className="decoration-choice" key={row.id}>
                <strong dir="auto">{ar ? item.title_ar : item.title_en}</strong>
                <span>{selected ? (ar ? "مختار" : "Selected") : (ar ? "مملوك" : "Owned")}</span>
                <button className="btn btn-soft" type="button" disabled={busy}
                  onClick={() => change(item.kind, selected ? null : row.id)}>
                  {selected ? (ar ? "إلغاء الاختيار" : "Reset selection") : (ar ? "اختيار" : "Select")}
                </button>
              </article>;
            })}
          </div>
          <div className="decoration-category">
            <button className="btn btn-soft" type="button" disabled={busy || page === 1} onClick={() => setPage((n) => n - 1)}>{ar ? "السابق" : "Previous"}</button>
            <button className="btn btn-soft" type="button" disabled={busy || !snapshot.inventory.next} onClick={() => setPage((n) => n + 1)}>{ar ? "التالي" : "Next"}</button>
            <button className="btn btn-soft" type="button" disabled={busy} onClick={() => setRetry((n) => n + 1)}>{ar ? "تحديث" : "Refresh"}</button>
          </div>
        </>}
  </section>;
}
