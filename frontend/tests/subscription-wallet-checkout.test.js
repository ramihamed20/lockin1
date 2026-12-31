import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const walletCheckoutSource = fs.readFileSync(
  path.resolve("src/pages/SubscriptionWalletCheckout.jsx"),
  "utf8"
);
const walletCheckoutCss = fs.readFileSync(
  path.resolve("src/pages/subscription-wallet-checkout.css"),
  "utf8"
);
const subscriptionSource = fs.readFileSync(
  path.resolve("src/pages/Subscription.jsx"),
  "utf8"
);

test("wallet checkout supports renewal_installments and passes subscription_id and schedule_millimes", () => {
  assert.match(
    walletCheckoutSource,
    /action:\s*quote\.mode === "new" \? "purchase" : quote\.mode/
  );
  assert.match(walletCheckoutSource, /if \(quote\.subscription_id\)/);
  assert.match(walletCheckoutSource, /if \(quote\.schedule_millimes\) body\.schedule_millimes = quote\.schedule_millimes/);
  assert.match(walletCheckoutSource, /quoteTag/);
  assert.match(walletCheckoutSource, /فترة تالية/);
  assert.match(walletCheckoutSource, /Next term/);
});

test("wallet checkout renders accurate unavailability messages instead of only generic empty offers", () => {
  for (const reason of [
    "already_covered",
    "pending_payment",
    "pending_refund",
    "active_installments",
    "subscription_suspended",
    "free_access_active",
    "wallet_frozen",
    "early_renewal_window",
    "cancellation_scheduled",
    "checkout_disabled"
  ]) {
    assert.ok(
      walletCheckoutSource.includes(`${reason}:`),
      `Missing localized message for checkout_unavailable_reason "${reason}"`
    );
  }
  assert.match(walletCheckoutSource, /summary\?\.checkout_unavailable_reason/);
  assert.match(walletCheckoutSource, /role="status">\{unavailableMessage\}/);
});

test("wallet checkout maps purchase_blocked_reason on non-quoted catalog cards", () => {
  assert.match(walletCheckoutSource, /otherPlanStatus\(plan, price\)/);
  assert.match(walletCheckoutSource, /Your current subscription already covers this term\./);
  assert.match(walletCheckoutSource, /مغطّى باشتراكك الحالي/);
  assert.match(walletCheckoutSource, /Finish paying your current installments before changing plan\./);
  assert.match(walletCheckoutSource, /Early renewal is available during the final seven days only\./);
  assert.match(walletCheckoutSource, /This term has already ended\./);
  assert.match(walletCheckoutSource, /Your program is free for now, so no payment is needed\./);
});

test("Subscription.jsx includes Benghazi and Tripoli plan copy for Arabic and English", () => {
  assert.match(subscriptionSource, /benghazi_dentistry_midterm/);
  assert.match(subscriptionSource, /benghazi_dentistry_final/);
  assert.match(subscriptionSource, /dentistry_pre_midterm/);
  assert.match(subscriptionSource, /dentistry_post_midterm/);
  assert.match(subscriptionSource, /dentistry_full_year/);
  assert.match(subscriptionSource, /tripoli_y2_questions_pre/);
});

test("wallet checkout preserves responsive grid and RTL support for mobile, iPad, and desktop", () => {
  assert.match(walletCheckoutSource, /dir=\{direction\}/);
  assert.match(walletCheckoutCss, /grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(232px,\s*100%\),\s*1fr\)\)/);
  assert.match(walletCheckoutCss, /\[dir="rtl"\] \.checkout-chevron/);
  assert.match(walletCheckoutCss, /container-type:\s*inline-size/);
});

test("subscriptionAmount trims trailing zero decimals while preserving exact millime precision", async () => {
  const { subscriptionAmount, walletAmount } = await import("../src/pages/walletMoney.js");
  assert.equal(subscriptionAmount("60000", false), "60 LYD");
  assert.equal(subscriptionAmount("60000", true), "60 د.ل");
  assert.equal(subscriptionAmount("35000", false), "35 LYD");
  assert.equal(subscriptionAmount("0", false), "0 LYD");
  assert.equal(subscriptionAmount("37500", false), "37.5 LYD");
  assert.equal(subscriptionAmount("37500", true), "37.5 د.ل");
  assert.equal(subscriptionAmount("12250", false), "12.25 LYD");
  assert.equal(subscriptionAmount("12125", false), "12.125 LYD");
  // Wallet page formatter stays unchanged.
  assert.equal(walletAmount("60000", false), "60.000 LYD");
});

test("payment receipt HTML generator formats EN/AR receipts cleanly and escapes unsafe characters", async () => {
  const { buildPaymentReceiptHtml, safeReceiptFilename } = await import("../src/lib/paymentReceipt.js");
  assert.equal(safeReceiptFilename("INV/2027 001"), "lockin-receipt-INV-2027-001.html");
  const enHtml = buildPaymentReceiptHtml(
    {
      number: "INV-2027-01",
      title: "Final <Benghazi>",
      paidAt: "2026-12-31T10:00:00Z",
      subscriptionTotal: 60000n,
      total: 20000n,
      remainingAmount: 40000n,
      walletShare: 20000n,
      codesShare: 0n,
      schedule: [
        { number: 1, amountMillimes: "20000", dueLabel: "Now" },
        { number: 2, amountMillimes: "10000", dueLabel: "Jan 31, 2027" }
      ]
    },
    "en"
  );
  assert.match(enHtml, /dir="ltr"/);
  assert.match(enHtml, /INV-2027-01/);
  assert.match(enHtml, /Final &lt;Benghazi&gt;/);
  assert.match(enHtml, /60 LYD/);
  assert.match(enHtml, /20 LYD/);
  assert.match(enHtml, /40 LYD/);
  assert.match(enHtml, /Jan 31, 2027/);

  const arHtml = buildPaymentReceiptHtml(
    {
      number: "INV-2027-02",
      title: "النهائي",
      paidAt: "2026-12-31T10:00:00Z",
      subscriptionTotal: 60000n,
      total: 60000n,
      remainingAmount: 0n,
      walletShare: 60000n,
      codesShare: 0n
    },
    "ar"
  );
  assert.match(arHtml, /dir="rtl"/);
  assert.match(arHtml, /إيصال الدفع/);
  assert.match(arHtml, /60 د\.ل/);
});

test("wallet checkout adopts 0.1.7 Subscriptions UX requirements without dropping legacy controls", () => {
  assert.match(walletCheckoutSource, /Available plans/);
  assert.match(walletCheckoutSource, /الباقات المتاحة/);
  assert.doesNotMatch(walletCheckoutSource, /Available to pay now/);
  assert.match(walletCheckoutSource, /SubscriptionArt variant="hero-doc"/);
  assert.match(walletCheckoutSource, /SubscriptionArt variant="plan-book"/);
  assert.match(walletCheckoutSource, /SubscriptionArt variant="installment-doc"/);
  assert.match(walletCheckoutSource, /SubscriptionArt variant="payment-success"/);
  assert.match(walletCheckoutSource, /Select installments/);
  assert.match(walletCheckoutSource, /اختيار التقسيط/);
  assert.match(walletCheckoutSource, /Subscription total/);
  assert.match(walletCheckoutSource, /Remaining amount/);
  assert.match(walletCheckoutSource, /Due today/);
  assert.match(walletCheckoutSource, /LockinCodeWallet/);
  assert.match(walletCheckoutSource, /checkout-policy-consent/);
  assert.match(walletCheckoutSource, /#\/refunds/);
  assert.match(walletCheckoutSource, /Download receipt/);
  assert.match(walletCheckoutSource, /تنزيل إيصال الدفع/);
});



test("invoice keeps unknown installment totals out of screen and receipt; dates clamp in UTC", async () => {
  const { subscriptionInvoiceAmounts, addInstallmentMonths, buildPaymentReceiptHtml } = await import("../src/lib/paymentReceipt.js");
  const installment = subscriptionInvoiceAmounts({ mode: "next_installment", amount_millimes: "10000" });
  assert.equal(installment.total, 10000n);
  assert.equal(installment.subscriptionTotal, null);
  assert.equal(installment.remainingAmount, null);
  const receipt = buildPaymentReceiptHtml({ ...installment, number: "INV-1", walletShare: 10000n, codesShare: 0n });
  assert.doesNotMatch(receipt, /Subscription total|Remaining amount/);
  assert.match(receipt, /Paid today/);
  assert.match(receipt, /10 LYD/);
  const purchase = subscriptionInvoiceAmounts({ mode: "trial_installments", amount_millimes: "20000", total_millimes: "60000" });
  assert.deepEqual(purchase, { total: 20000n, subscriptionTotal: 60000n, remainingAmount: 40000n });
  assert.equal(addInstallmentMonths(new Date("2027-01-31T23:30:00Z"), 1).toISOString(), "2027-02-28T23:30:00.000Z");
  assert.match(buildPaymentReceiptHtml({ ...purchase, scheduleEstimated: true, schedule: [{ number: 1, amountMillimes: "20000", dueLabel: "Now" }] }), /Dates are estimates/);
});
