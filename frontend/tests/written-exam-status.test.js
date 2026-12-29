import assert from "node:assert/strict";
import test from "node:test";
import {
  ACTIVE_EXAM_STATES,
  STATUS_LABELS,
  resolveWrittenExamPresentation,
} from "../src/lib/writtenExamStatus.js";

test("provides Arabic and English labels for all 10 required Written Exam states", () => {
  const required = [
    "submitted",
    "queued",
    "analyzing",
    "grading",
    "temporarily_unavailable",
    "auto_retry_scheduled",
    "retry_available",
    "consent_required",
    "manual_review",
    "completed",
  ];
  for (const key of required) {
    assert.ok(Array.isArray(STATUS_LABELS[key]), `Missing label pair for ${key}`);
    const [en, ar] = STATUS_LABELS[key];
    assert.ok(en.length > 0 && ar.length > 0, `Empty label for ${key}`);
  }
});

test("maps active states and automatic retry backoff cleanly without exposing permanent pending state", () => {
  for (const state of ACTIVE_EXAM_STATES) {
    const view = resolveWrittenExamPresentation({ status: state, graded: 1, question_count: 3 }, 0);
    assert.equal(view.active, true);
    assert.equal(view.showProgress, true);
    assert.equal(view.showConsentRecovery, false);
    assert.equal(view.pollDelayMs, 1500);
  }

  const autoRetry = resolveWrittenExamPresentation({
    status: "grading",
    status_reason: "auto_retry_scheduled",
    retry_after_seconds: 15,
    graded: 1,
    question_count: 3,
  });
  assert.equal(autoRetry.active, true);
  assert.equal(autoRetry.reason, "auto_retry_scheduled");
  assert.deepEqual(autoRetry.heading, STATUS_LABELS.auto_retry_scheduled);
  assert.equal(autoRetry.pollDelayMs, 15000);
});

test("enables student consent recovery only when pending_review has ai_consent_available", () => {
  const recoverable = resolveWrittenExamPresentation({
    status: "pending_review",
    status_reason: "consent_required",
    ai_consent_available: true,
  });
  assert.equal(recoverable.active, false);
  assert.equal(recoverable.showConsentRecovery, true);
  assert.deepEqual(recoverable.heading, STATUS_LABELS.consent_required);
  assert.equal(recoverable.pollDelayMs, 30000);

  const aiOff = resolveWrittenExamPresentation({
    status: "pending_review",
    status_reason: "consent_required",
    ai_consent_available: false,
  });
  assert.equal(aiOff.showConsentRecovery, false);

  const manual = resolveWrittenExamPresentation({
    status: "pending_review",
    status_reason: "manual_review",
    ai_consent_available: false,
  });
  assert.equal(manual.showConsentRecovery, false);
  assert.deepEqual(manual.heading, STATUS_LABELS.manual_review);
});

test("distinguishes temporarily_unavailable from immediately retryable failures", () => {
  const unavailable = resolveWrittenExamPresentation({
    status: "failed",
    status_reason: "temporarily_unavailable",
    retry_available: true,
    retry_after_seconds: 60,
  });
  assert.equal(unavailable.reason, "temporarily_unavailable");
  assert.equal(unavailable.showRetry, false);
  assert.deepEqual(unavailable.heading, STATUS_LABELS.temporarily_unavailable);

  const retryNow = resolveWrittenExamPresentation({
    status: "failed",
    status_reason: "retry_available",
    retry_available: true,
    retry_after_seconds: null,
  });
  assert.equal(retryNow.reason, "retry_available");
  assert.equal(retryNow.showRetry, true);
  assert.deepEqual(retryNow.heading, STATUS_LABELS.retry_available);
});
