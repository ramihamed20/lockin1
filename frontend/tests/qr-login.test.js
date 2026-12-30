import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { extractQrTokenFromInput } from "../src/api/qrLogin.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("extractQrTokenFromInput parses fragment URLs, query URLs, and raw tokens while rejecting unsafe URLs", () => {
  const token = "test_qr_url_parser_fixture_01";
  assert.equal(extractQrTokenFromInput(`https://lockin.ly/qr-login#t=${token}`), token);
  assert.equal(extractQrTokenFromInput(`https://lockin.ly/qr-login?t=${token}`), token);
  assert.equal(extractQrTokenFromInput(`/qr-login#t=${token}`), token);
  assert.equal(extractQrTokenFromInput(token), token);

  // Reject unrelated paths, javascript: URLs, short/invalid tokens, and empty input
  assert.equal(extractQrTokenFromInput(""), "");
  assert.equal(extractQrTokenFromInput("short"), "");
  assert.equal(extractQrTokenFromInput("https://evil.example/other#t=" + token), "");
  assert.equal(extractQrTokenFromInput("javascript:alert(1)"), "");
  assert.equal(extractQrTokenFromInput("https://lockin.ly/qr-login#t=bad token with spaces"), "");
});

test("AuthPage uses redesigned layout order, lazy QR modal, and omits unavailable-method warning clutter", () => {
  const authPage = fs.readFileSync(path.join(frontendRoot, "src/components/auth/AuthPage.jsx"), "utf8");
  assert.match(authPage, /const QrLoginModal = lazy\(/);
  assert.match(authPage, /auth\.signInTitle/);
  assert.match(authPage, /auth\.signInSubtitle/);
  assert.match(authPage, /auth\.signInButton/);
  assert.match(authPage, /auth\.passkeyShort/);
  assert.match(authPage, /auth\.qrCodeShort/);
  assert.match(authPage, /auth-v2-label-row/);
  assert.match(authPage, /auth-v2-alt-row/);
  assert.match(authPage, /auth\.legal/);
  // Must not render permanent disabled warning text when Google is unavailable
  assert.doesNotMatch(authPage, /auth-social-unavailable/);
});

test("QrLoginModal implements visibility-aware polling, abort cleanup, and backoff", () => {
  const qrModal = fs.readFileSync(path.join(frontendRoot, "src/components/auth/QrLoginModal.jsx"), "utf8");
  assert.match(qrModal, /visibilitychange/);
  assert.match(qrModal, /AbortController/);
  assert.match(qrModal, /inFlightRef/);
  assert.match(qrModal, /qrLoginApi\.cancel/);
  assert.match(qrModal, /qrLoginApi\.complete/);
  assert.match(qrModal, /from "uqr"/);
});

test("QrApproveDialog and Settings LinkDeviceCard wire authenticated approval and lazy scanner", () => {
  const appJsx = fs.readFileSync(path.join(frontendRoot, "src/App.jsx"), "utf8");
  const settingsJsx = fs.readFileSync(path.join(frontendRoot, "src/pages/Settings.jsx"), "utf8");
  const scanner = fs.readFileSync(path.join(frontendRoot, "src/components/account/QrScannerModal.jsx"), "utf8");
  assert.match(appJsx, /\/qr-login/);
  assert.match(appJsx, /QrApproveDialog/);
  assert.match(appJsx, /qrReturnRouteRef/);
  const dialog = fs.readFileSync(path.join(frontendRoot, "src/components/auth/QrApprovePage.jsx"), "utf8");
  assert.match(dialog, /createPortal/);
  assert.match(dialog, /aria-modal="true"/);
  assert.match(appJsx, /replaceState/);
  assert.match(settingsJsx, /LinkDeviceCard/);
  assert.match(scanner, /import\("jsqr"\)/);
  assert.match(scanner, /BarcodeDetector/);
});
