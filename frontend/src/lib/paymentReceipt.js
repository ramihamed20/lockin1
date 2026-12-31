import { subscriptionAmount } from "../pages/walletMoney.js";

export function subscriptionInvoiceAmounts(quote) {
  const total = BigInt(quote?.amount_millimes ?? 0);
  // A next-installment quote only describes the amount due, not the full
  // agreement or unpaid balance. Never present unavailable totals as zero.
  const subscriptionTotal = quote?.mode === "next_installment" && quote?.total_millimes == null
    ? null : BigInt(quote?.total_millimes ?? quote?.amount_millimes ?? 0);
  const remainingAmount = quote?.mode === "next_installment"
    ? (quote?.remaining_millimes == null ? null : BigInt(quote.remaining_millimes))
    : subscriptionTotal > total ? subscriptionTotal - total : 0n;
  return { total, subscriptionTotal, remainingAmount };
}

export function addInstallmentMonths(anchorDate, count) {
  // Server agreement anchor is the payment time in UTC, not paid access start.
  const next = new Date(anchorDate);
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + count);
  const last = new Date(next);
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(day, last.getUTCDate()));
  return next;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function safeReceiptFilename(invoiceNumber) {
  const cleaned = String(invoiceNumber || "receipt")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "receipt";
  return `lockin-receipt-${cleaned}.html`;
}

/**
 * Builds a clean, self-contained HTML payment receipt for student records.
 * Keeps financial amounts exact via BigInt `subscriptionAmount`.
 *
 * @param {{
 *   number?: string,
 *   title?: string,
 *   paidAt?: string,
 *   subscriptionTotal?: bigint | string | number | null,
 *   total?: bigint | string | number,
 *   remainingAmount?: bigint | string | number | null,
 *   scheduleEstimated?: boolean,
 *   walletShare?: bigint | string | number,
 *   codesShare?: bigint | string | number,
 *   schedule?: Array<{ number: number, amountMillimes: bigint | string | number, dueLabel: string }>
 * }} receipt
 * @param {string} locale
 */
export function buildPaymentReceiptHtml(receipt, locale = "en") {
  const ar = locale === "ar";
  const dir = ar ? "rtl" : "ltr";
  const money = (value) => subscriptionAmount(value ?? 0n, ar);
  const issuedAt = receipt?.paidAt
    ? new Intl.DateTimeFormat(ar ? "ar-LY-u-nu-latn" : "en-LY", { dateStyle: "medium", timeStyle: "short" }).format(new Date(receipt.paidAt))
    : new Intl.DateTimeFormat(ar ? "ar-LY-u-nu-latn" : "en-LY", { dateStyle: "medium", timeStyle: "short" }).format(new Date());
  const dueToday = BigInt(receipt?.total ?? 0);
  const subscriptionTotal = receipt?.subscriptionTotal === null ? null : BigInt(receipt?.subscriptionTotal ?? dueToday);
  const remainingAmount = receipt?.remainingAmount === null ? null : BigInt(receipt?.remainingAmount ?? (subscriptionTotal != null && subscriptionTotal > dueToday ? subscriptionTotal - dueToday : 0n));
  const walletShare = BigInt(receipt?.walletShare ?? 0);
  const codesShare = BigInt(receipt?.codesShare ?? 0);
  const schedule = Array.isArray(receipt?.schedule) ? receipt.schedule : [];

  const title = escapeHtml(receipt?.title || (ar ? "اشتراك Lock-in" : "Lock-in Subscription"));
  const invoiceNumber = escapeHtml(receipt?.number || "—");

  const scheduleRows = schedule.length
    ? `<section class="section">
        <h2>${ar ? "جدول الأقساط" : "Installment schedule"}</h2>
        ${receipt?.scheduleEstimated ? `<p>${ar ? "التواريخ تقديرية؛ يرجى الرجوع إلى مواعيد الأقساط في حسابك." : "Dates are estimates; see your account for the confirmed installment dates."}</p>` : ""}
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>${ar ? "القيمة" : "Amount"}</th>
              <th>${ar ? "تاريخ الاستحقاق" : "Due date"}</th>
            </tr>
          </thead>
          <tbody>
            ${schedule.map((item) => `<tr>
              <td>${escapeHtml(item.number)}</td>
              <td dir="ltr">${escapeHtml(money(item.amountMillimes))}</td>
              <td>${escapeHtml(item.dueLabel)}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </section>`
    : "";

  return `<!doctype html>
<html lang="${ar ? "ar" : "en"}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${ar ? "إيصال الدفع" : "Payment receipt"} — ${invoiceNumber} | Lock-in</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 16px;
      background: #f3f5f9;
      color: #17243c;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Roboto, "Noto Sans Arabic", Arial, sans-serif;
      line-height: 1.5;
    }
    .receipt {
      max-width: 620px;
      margin: 0 auto;
      background: #ffffff;
      border-radius: 20px;
      border: 1px solid rgba(23, 36, 60, 0.08);
      border-top: 5px solid #2555d6;
      padding: 28px;
      box-shadow: 0 10px 28px -16px rgba(23, 36, 60, 0.18);
    }
    .head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 18px;
      border-bottom: 1px solid rgba(23, 36, 60, 0.08);
    }
    .brand { font-size: 20px; font-weight: 800; color: #2555d6; letter-spacing: -0.02em; }
    .subtitle { margin: 4px 0 0; color: #64748b; font-size: 14px; }
    .status {
      display: inline-block;
      padding: 5px 12px;
      border-radius: 999px;
      background: #e5f5ed;
      color: #0f7655;
      font-size: 13px;
      font-weight: 700;
    }
    .meta {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin: 20px 0;
      padding: 16px;
      background: #f5f7fc;
      border-radius: 14px;
    }
    .meta span { display: block; font-size: 12px; color: #64748b; }
    .meta strong { display: block; margin-top: 2px; font-size: 15px; }
    dl { margin: 0; }
    .row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
      padding: 10px 0;
      border-bottom: 1px solid rgba(23, 36, 60, 0.06);
      font-size: 15px;
    }
    .row dt { color: #64748b; }
    .row dd { margin: 0; font-weight: 600; font-variant-numeric: tabular-nums; }
    .row.total {
      border-bottom: 0;
      border-top: 2px solid rgba(23, 36, 60, 0.1);
      margin-top: 6px;
      padding-top: 14px;
      font-size: 18px;
      font-weight: 800;
    }
    .row.total dd { color: #2555d6; }
    .section { margin-top: 22px; }
    .section h2 { margin: 0 0 10px; font-size: 15px; color: #17243c; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { padding: 8px 10px; text-align: start; border-bottom: 1px solid rgba(23, 36, 60, 0.08); }
    th { color: #64748b; font-weight: 600; background: #f8fafd; }
    .foot { margin-top: 24px; color: #64748b; font-size: 12px; text-align: center; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .receipt { box-shadow: none; border-color: #d7deea; }
    }
  </style>
</head>
<body>
  <main class="receipt">
    <header class="head">
      <div>
        <div class="brand">Lock-in</div>
        <p class="subtitle">${ar ? "إيصال دفع الاشتراك" : "Subscription payment receipt"}</p>
      </div>
      <span class="status">${ar ? "مدفوع" : "Paid"}</span>
    </header>
    <section class="meta">
      <div><span>${ar ? "الباقة" : "Plan"}</span><strong>${title}</strong></div>
      <div><span>${ar ? "رقم الفاتورة" : "Invoice number"}</span><strong dir="ltr">${invoiceNumber}</strong></div>
      <div><span>${ar ? "تاريخ الإصدار" : "Issued"}</span><strong>${escapeHtml(issuedAt)}</strong></div>
    </section>
    <dl>
      ${subscriptionTotal != null ? `<div class="row"><dt>${ar ? "إجمالي الاشتراك" : "Subscription total"}</dt><dd dir="ltr">${escapeHtml(money(subscriptionTotal))}</dd></div>` : ""}
      <div class="row"><dt>${ar ? "من المحفظة" : "From wallet"}</dt><dd dir="ltr">${escapeHtml(money(walletShare))}</dd></div>
      <div class="row"><dt>${ar ? "من الكروت والرموز" : "From cards and codes"}</dt><dd dir="ltr">${escapeHtml(money(codesShare))}</dd></div>
      ${remainingAmount != null ? `<div class="row"><dt>${ar ? "المبلغ المتبقي" : "Remaining amount"}</dt><dd dir="ltr">${escapeHtml(money(remainingAmount))}</dd></div>` : ""}
      <div class="row total"><dt>${ar ? "المدفوع اليوم" : "Paid today"}</dt><dd dir="ltr">${escapeHtml(money(dueToday))}</dd></div>
    </dl>
    ${scheduleRows}
    <p class="foot">${ar ? "تم إصدار هذا الإيصال من منصة Lock-in." : "Issued by Lock-in."}</p>
  </main>
</body>
</html>`;
}

export function downloadPaymentReceipt(receipt, locale = "en") {
  const html = buildPaymentReceiptHtml(receipt, locale);
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = safeReceiptFilename(receipt?.number);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
