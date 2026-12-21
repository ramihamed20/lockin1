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
