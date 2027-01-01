import test from "node:test";
import assert from "node:assert/strict";
import { isFinancialRequestAllowed } from "../src/platform/mobile/paymentsModule.js";

test("consumption-only blocks known financial API surfaces for every account", () => {
  for (const [path, method] of [
    ["/payments/intents", "POST"], ["/payments/manual-libyana", "POST"],
    ["/payments/manual-libyana/installment", "POST"],
    ["/payments/lockin-codes/preview", "POST"], ["/payments/lockin-codes/redeem", "POST"],
    ["/wallet/summary", "GET"], ["/payments?page=2", "GET"], ["/invoices", "GET"],
    ["/store/summary", "GET"], ["/store/themes/id/purchase", "POST"], ["/cosmetics/catalog", "GET"], ["/wallet-gateway-pilot/events", "POST"], ["/wallet/live", "POST"], ["/wallet-pilot", "POST"],
    ["/refund-requests", "POST"], ["/refunds", "GET"],
    ["/subscriptions/current/cancel", "POST"], ["/catalog/products", "GET"],
    ["/api/v1/payments/intents?x=1", "POST"]
  ]) {
    assert.equal(isFinancialRequestAllowed(path, method, "consumption_only"), false, path);
    assert.equal(isFinancialRequestAllowed(path, method, "standard"), true, path);
  }
});
test("consumption-only preserves education and read-only entitlement information", () => {
  for (const [path, method] of [
    ["/subscriptions/current", "GET"],
    ["/entitlements/me", "GET"], ["/materials", "GET"],
    ["/account/deletion", "POST"], ["/auth/mobile/login", "POST"]
  ]) assert.equal(isFinancialRequestAllowed(path, method, "consumption_only"), true, path);
});
