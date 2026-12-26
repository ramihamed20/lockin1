"""Unit & negative regression tests for Lock-in Unified Quality Gate."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "quality" / "scripts"))

import run_quality_gate as qg  # noqa: E402

POLICY = json.loads((ROOT / "quality" / "config" / "gate-policy.json").read_text(encoding="utf-8"))


def _check(
    cid: str,
    cat: str,
    status: str,
    *,
    blocking: bool = True,
    check_type: str = "runtime",
) -> dict[str, object]:
    return {
        "id": cid,
        "category": cat,
        "check_type": check_type,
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
            _check("c6", "seo", "pass", check_type="static"),
            _check("c7", "ai_agent_readiness", "pass", check_type="static"),
        ]
        _, overall, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="release", sha_verified=True
        )
        self.assertEqual(overall, 100.0)
        self.assertEqual(gate_status, "pass")
        self.assertEqual(summary["readiness"], "release_ready")
        self.assertEqual(summary["pass_rate"], 100.0)
        self.assertEqual(summary["execution_coverage"], 100.0)
        self.assertEqual(summary["runtime_checks"], 5)
        self.assertEqual(summary["static_checks"], 2)

    def test_incomplete_category_coverage_never_scores_100(self) -> None:
        checks = [
            _check("c1", "security", "pass"),
            _check("c2", "testing_and_api", "pass"),
            _check("c3", "performance", "deferred"),
        ]
        _, overall, gate_status, summary = qg.compute_scores(
            checks, POLICY, mode="fast", sha_verified=True
        )
        self.assertLess(overall, 100.0)
        self.assertEqual(gate_status, "warn")
        self.assertEqual(summary["readiness"], "fast_ci_partial")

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

    def test_sha_verification_enforces_mandatory_40_hex_in_release_mode(self) -> None:
        valid_sha = "a" * 40
        other_sha = "b" * 40
        ok_missing_release, _ = qg.verify_sha(valid_sha, "", mode="release")
        self.assertFalse(ok_missing_release)
        ok_missing_fast, _ = qg.verify_sha(valid_sha, "", mode="fast")
        self.assertTrue(ok_missing_fast)
        ok_short, _ = qg.verify_sha(valid_sha, "abc1234", mode="release")
        self.assertFalse(ok_short)
        ok_mismatch, _ = qg.verify_sha(valid_sha, other_sha, mode="release")
        self.assertFalse(ok_mismatch)
        ok_match, _ = qg.verify_sha(valid_sha, valid_sha, mode="release")
        self.assertTrue(ok_match)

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

    def test_exceeded_bundle_budget_fails_blocking_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp)
            assets = dist / "assets"
            assets.mkdir()
            (dist / "index.html").write_text(
                '<script type="module" src="/assets/index-abc.js"></script>',
                encoding="utf-8",
            )
            # Exceed entry_js_raw_max_kib (320 KiB) with 400 KiB payload.
            (assets / "index-abc.js").write_bytes(b"a" * (400 * 1024))
            res = qg._check_bundle_budget(POLICY, mode="release", dist_dir=dist)
            self.assertEqual(res["status"], "fail")
            self.assertTrue(res["blocking"])
            self.assertIn("BUDGET EXCEEDED", str(res["evidence"]))

    def test_exceeded_avatar_media_budget_fails_blocking_check(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            avatars = Path(tmp)
            # Exceed avatar_webp_max_kib (15 KiB) with 25 KiB payload.
            (avatars / "cat-test.webp").write_bytes(b"0" * (25 * 1024))
            res = qg._check_avatar_media_budget(POLICY, avatars_dir=avatars)
            self.assertEqual(res["status"], "fail")
            self.assertTrue(res["blocking"])
            self.assertIn("cat-test.webp", str(res["evidence"]))

    def test_every_regression_budget_has_explicit_mapping(self) -> None:
        budgets = POLICY.get("regression_budgets") or {}
        mappings = POLICY.get("budget_mappings") or {}
        self.assertTrue(budgets)
        for key in budgets:
            self.assertIn(key, mappings, f"Regression budget {key!r} is missing a budget_mappings entry")
            self.assertTrue(str(mappings[key]).strip())


if __name__ == "__main__":
    unittest.main()
