import { useRef, useState } from "react";
import { billingApi } from "../../api/billing.js";
import { generateIdempotencyKey } from "../../api/pagination.js";
import { formatDate } from "../../lib/i18n.js";

/**
 * Student Lock-in code wallet box on the Subscription page.
 *
 * Accepts either:
 * - A 25%, 50%, or 75% discount code (applied to the Libyana checkout below), or
 * - A free-subscription code (activated immediately without a recharge card).
 */
export function LockinCodeWallet({
  selectedPlanId,
  appliedDiscount,
  onDiscountApplied,
  onDiscountCleared,
  onFreeRedeemed,
  disabled = false,
  locale = "en"
}) {
  const ar = locale === "ar";
  const [input, setInput] = useState("");
  const [checking, setChecking] = useState(false);
  const [redeeming, setRedeeming] = useState(false);
  const [freePreview, setFreePreview] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const redeemAttemptKey = useRef("");

  async function checkCode(event) {
    event.preventDefault();
    const cleaned = input.trim().toUpperCase();
    if (!cleaned || checking || redeeming) return;
    setChecking(true);
    setError("");
    setSuccess("");
    setFreePreview(null);
    try {
      const preview = await billingApi.previewLockinCode(cleaned, selectedPlanId || null);
      if (preview.kind === "free_subscription") {
        onDiscountCleared?.();
        setFreePreview(preview);
      } else {
        onDiscountApplied?.(preview);
        setInput("");
        setSuccess(
          ar
            ? `تم تطبيق رمز الخصم ${preview.code} (خصم ${preview.discount_percent}%).`
            : `Discount code ${preview.code} applied (${preview.discount_percent}% off).`
        );
      }
    } catch (requestError) {
      setError(
        requestError?.message ||
          (ar ? "رمز Lock-in غير صالح أو منتهي الصلاحية." : "This Lock-in code is invalid or unavailable.")
      );
    } finally {
      setChecking(false);
    }
  }

  async function activateFree() {
    if (!freePreview?.code || redeeming) return;
    setRedeeming(true);
    setError("");
    setSuccess("");
    if (!redeemAttemptKey.current) redeemAttemptKey.current = generateIdempotencyKey();
    try {
      const result = await billingApi.redeemLockinCode(freePreview.code, redeemAttemptKey.current);
      redeemAttemptKey.current = "";
      setFreePreview(null);
      setInput("");
      setSuccess(
        ar
          ? `تم تفعيل الاشتراك المجاني بنجاح عبر الرمز ${result.redemption.code}.`
          : `Free subscription activated with code ${result.redemption.code}.`
      );
      onFreeRedeemed?.(result);
    } catch (requestError) {
      setError(
        requestError?.message ||
          (ar ? "تعذر تفعيل رمز الاشتراك المجاني." : "Could not activate this free subscription code.")
      );
    } finally {
      setRedeeming(false);
    }
  }

  return (
    <section
      className="panel subscription-lockin-wallet"
      aria-labelledby="lockin-wallet-heading"
      style={{ marginBottom: "1rem", padding: "1.1rem 1.25rem" }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "0.75rem", flexWrap: "wrap", marginBottom: "0.65rem" }}>
        <div>
          <h2 id="lockin-wallet-heading" style={{ margin: 0, fontSize: "1.05rem" }}>
            {ar ? "محفظة رموز Lock-in" : "Lock-in codes wallet"}
          </h2>
          <p className="muted" style={{ margin: "0.2rem 0 0", fontSize: "0.9rem" }}>
            {ar
              ? "لديك رمز خصم (25% أو 50% أو 75%) أو رمز اشتراك مجاني؟ أدخله هنا."
              : "Have a discount code (25%, 50%, or 75%) or a free subscription code? Enter it here."}
          </p>
        </div>
      </div>

      <form
        onSubmit={checkCode}
        style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap", alignItems: "center" }}
      >
        <input
          type="text"
          dir="ltr"
          maxLength={40}
          value={input}
          disabled={disabled || checking || redeeming}
          onChange={(event) => setInput(event.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, ""))}
          placeholder={ar ? "مثال: LOCKIN-50-ABCD" : "e.g. LOCKIN-50-ABCD"}
          aria-label={ar ? "رمز Lock-in" : "Lock-in code"}
          style={{ flex: "1 1 220px", minHeight: "42px" }}
        />
        <button
          type="submit"
          className="btn btn-soft"
          disabled={disabled || checking || redeeming || input.trim().length < 4}
        >
          {checking
            ? (ar ? "جارٍ التحقق…" : "Checking…")
            : (ar ? "تطبيق الرمز" : "Apply code")}
        </button>
      </form>

      {appliedDiscount && (
        <div
          className="form-alert success"
          role="status"
          style={{ marginTop: "0.75rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}
        >
          <span>
            <strong dir="ltr">{appliedDiscount.code}</strong>
            {" · "}
            {ar
              ? `خصم ${appliedDiscount.discount_percent}% مطبّق على الدفع الكامل`
              : `${appliedDiscount.discount_percent}% discount applied to full payment`}
            {appliedDiscount.restricted_plan_title
              ? ` (${appliedDiscount.restricted_plan_title})`
              : ""}
          </span>
          <button
            type="button"
            className="btn btn-quiet compact"
            onClick={() => {
              onDiscountCleared?.();
              setSuccess("");
            }}
          >
            {ar ? "إزالة" : "Remove"}
          </button>
        </div>
      )}

      {freePreview && (
        <div
          className="form-alert success"
          role="status"
          style={{ marginTop: "0.75rem", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}
        >
          <div>
            <strong>
              {ar ? "اشتراك مجاني جاهز للتفعيل: " : "Free subscription ready: "}
              {freePreview.plan_title}
            </strong>
            <div style={{ fontSize: "0.88rem", marginTop: "0.2rem" }}>
              {freePreview.duration_days
                ? (ar ? `المدة: ${freePreview.duration_days} يوم` : `Duration: ${freePreview.duration_days} days`)
                : freePreview.period_ends_at
                  ? (ar
                    ? `حتى ${formatDate(freePreview.period_ends_at, { dateStyle: "long" })}`
                    : `Access until ${formatDate(freePreview.period_ends_at, { dateStyle: "long" })}`)
                  : ""}
            </div>
          </div>
          <div style={{ display: "flex", gap: "0.5rem" }}>
            <button
              type="button"
              className="btn btn-primary compact"
              disabled={redeeming}
              onClick={activateFree}
            >
              {redeeming
                ? (ar ? "جارٍ التفعيل…" : "Activating…")
                : (ar ? "تفعيل الاشتراك المجاني" : "Activate free subscription")}
            </button>
            <button
              type="button"
              className="btn btn-quiet compact"
              disabled={redeeming}
              onClick={() => setFreePreview(null)}
            >
              {ar ? "إلغاء" : "Cancel"}
            </button>
          </div>
        </div>
      )}

      {success && !appliedDiscount && !freePreview && (
        <p className="form-alert success" role="status" style={{ marginTop: "0.75rem" }}>
          {success}
        </p>
      )}
      {error && (
        <p className="form-alert error" role="alert" style={{ marginTop: "0.75rem" }}>
          {error}
        </p>
      )}
    </section>
  );
}
