"""Unit tests for Lock-in Unified Quality Gate scoring, coverage, and readiness."""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "quality" / "scripts"))

import run_quality_gate as qg  # noqa: E402

POLICY = json.loads((ROOT / "quality" / "config" / "gate-policy.json").read_text(encoding="utf-8"))


def _check(cid: str, cat: str, status: str, *, blocking: bool = True) -> dict[str, object]:
    return {
        "id": cid,
        "category": cat,
        "name": cid,
        "status": status,
        "severity": "P1",
        "blocking": blocking,
        "evidence": "test",
        "duration_ms": 1.0,
    }


class QualityGateScoringTests(unittest.TestCase):
    def test_release_mode_passes_only_with_full_coverage_and_verified_sha(self) -> None:
        checks = [
            _check("c1", "security", "pass"),
            _check("c2", "testing_and_api", "pass"),
            _check("c3", "performance", "pass"),
            _check("c4", "accessibility", "pass"),
            _check("c5", "pwa", "pass"),
            _check("c6", "seo", "pass"),
            _check("c7", "ai_agent_readiness", "pass"),
        ]
        _, overall, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="release", sha_verified=True
        )
        self.assertEqual(overall, 100.0)
        self.assertEqual(gate_status, "pass")
        self.assertEqual(summary["readiness"], "release_ready")
        self.assertEqual(summary["pass_rate"], 100.0)
        self.assertEqual(summary["execution_coverage"], 100.0)

    def test_release_mode_fails_when_mandatory_check_is_skipped_or_deferred(self) -> None:
        checks = [
            _check("c1", "security", "pass"),
            _check("c2", "security", "deferred"),
            _check("c3", "testing_and_api", "pass"),
        ]
        _, _, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="release", sha_verified=True
        )
        self.assertEqual(gate_status, "fail")
        self.assertEqual(summary["readiness"], "incomplete_release_evidence")
        self.assertEqual(summary["pass_rate"], 100.0)
        self.assertLess(summary["execution_coverage"], 100.0)
        self.assertEqual(summary["deferred_checks"], 1)

    def test_fast_mode_marks_deferred_as_partial_never_release_ready(self) -> None:
        checks = [
            _check("c1", "security", "pass"),
            _check("c2", "security", "deferred"),
            _check("c3", "testing_and_api", "pass"),
        ]
        _, _, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="fast", sha_verified=True
        )
        self.assertEqual(gate_status, "warn")
        self.assertEqual(summary["readiness"], "fast_ci_partial")
        self.assertNotEqual(summary["readiness"], "release_ready")

    def test_sha_mismatch_blocks_gate_even_when_all_checks_pass(self) -> None:
        checks = [_check("c1", "security", "pass")]
        _, _, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="release", sha_verified=False
        )
        self.assertEqual(gate_status, "fail")
        self.assertEqual(summary["readiness"], "blocked")
        self.assertFalse(summary["sha_verified"])

    def test_failed_blocking_check_fails_both_modes(self) -> None:
        checks = [
            _check("c1", "security", "fail"),
            _check("c2", "testing_and_api", "pass"),
        ]
        for mode in ("fast", "release"):
            _, _, gate_status, summary = qg.compute_scores(
                checks, POLICY, mode=mode, sha_verified=True
            )
            self.assertEqual(gate_status, "fail")
            self.assertEqual(summary["readiness"], "blocked")


if __name__ == "__main__":
    unittest.main()
