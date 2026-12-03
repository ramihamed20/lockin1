"""Pure unit tests for shadow-only matching; all records are synthetic."""
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import unittest

from apps.payments.libyana_pilot import (
    Intent, TransferObservation, Outcome, match_observation,
)

NOW = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)
I = Intent("intent-1", "0920000001", "0940000002", 15000,
           NOW - timedelta(minutes=5), NOW + timedelta(minutes=10), True)
E = TransferObservation("event-1", I.verified_sender, I.recipient, 15000,
                        NOW - timedelta(minutes=1), NOW, True, True)


class LibyanaPilotTests(unittest.TestCase):
    def match(self, event=E, intents=None, seen=None):
        return match_observation(event, [I] if intents is None else intents,
                                 set() if seen is None else seen, now=NOW)

    def test_candidate_never_success(self):
        result = self.match()
        self.assertEqual(result.outcome, Outcome.CANDIDATE)
        self.assertEqual(result.intent_id, I.intent_id)
        self.assertIn("independent_settlement", result.reason)

    def test_replay(self):
        self.assertEqual(self.match(seen={E.event_id}).outcome, Outcome.DUPLICATE)

    def test_untrusted_gateway(self):
        self.assertEqual(self.match(replace(E, gateway_authenticated=False)).outcome, Outcome.REVIEW)

    def test_untrusted_carrier_sender(self):
        self.assertEqual(self.match(replace(E, carrier_sender_allowlisted=False)).outcome, Outcome.REVIEW)

    def test_wrong_sender_amount_or_recipient(self):
        for event in (replace(E, sender="0920000003"), replace(E, amount_millimes=20000),
                      replace(E, recipient="0940000004")):
            self.assertEqual(self.match(event).outcome, Outcome.UNMATCHED)

    def test_invalid_amount(self):
        for amount in (0, 999, 50001, True, 15000.0):
            self.assertEqual(self.match(replace(E, amount_millimes=amount)).outcome, Outcome.REVIEW)

    def test_ambiguous(self):
        self.assertEqual(self.match(intents=[I, replace(I, intent_id="intent-2")]).outcome, Outcome.REVIEW)

    def test_expired_or_nonpending(self):
        for intent in (replace(I, expires_at=NOW-timedelta(minutes=2)), replace(I, pending=False)):
            self.assertEqual(self.match(intents=[intent]).outcome, Outcome.UNMATCHED)

    def test_late_message(self):
        self.assertEqual(self.match(replace(E, occurred_at=NOW-timedelta(minutes=20))).outcome, Outcome.REVIEW)

    def test_future_message(self):
        self.assertEqual(self.match(replace(E, received_at=NOW+timedelta(seconds=1))).outcome, Outcome.REVIEW)

    def test_naive_timestamp(self):
        self.assertEqual(self.match(replace(E, occurred_at=NOW.replace(tzinfo=None))).outcome, Outcome.REVIEW)
