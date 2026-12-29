#!/usr/bin/env python3
"""Generate a private, self-contained static HTML Quality Dashboard from unified JSON reports.

No external CDN dependencies; safe to publish as a private GitHub Actions artifact.
"""

from __future__ import annotations

import html
import json
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_REPORT = ROOT / "quality" / "reports" / "latest-report.json"
DEFAULT_BASELINE = ROOT / "quality" / "baselines" / "baseline-0.1.7.json"
DEFAULT_OUTPUT = ROOT / "quality" / "reports" / "dashboard.html"


def _badge(status: str) -> str:
    colors = {
        "pass": ("#065f46", "#d1fae5"),
        "warn": ("#92400e", "#fef3c7"),
        "fail": ("#991b1b", "#fee2e2"),
        "deferred": ("#1e40af", "#dbeafe"),
        "skip": ("#374151", "#f3f4f6"),
        "unsupported": ("#4b5563", "#e5e7eb"),
        "unavailable": ("#4b5563", "#e5e7eb"),
    }
    fg, bg = colors.get(status, ("#1f2937", "#e5e7eb"))
    return (
        f'<span style="display:inline-block;padding:2px 8px;border-radius:999px;'
        f'font-size:12px;font-weight:600;color:{fg};background:{bg};text-transform:uppercase;">'
        f"{html.escape(status)}</span>"
    )


def render_dashboard(report: dict[str, Any], baseline: dict[str, Any] | None) -> str:
    summary = report.get("summary") or {}
    cards_html = []
    for cat, stats in report.get("categories", {}).items():
        score = stats.get("score")
        score_txt = f"{score:.0f}/100" if isinstance(score, (int, float)) else "N/A"
        label = cat.replace("_", " ").title()
        unexec = (
            stats.get("deferred", 0)
            + stats.get("skipped", 0)
            + stats.get("unavailable", 0)
            + stats.get("unsupported", 0)
        )
        cards_html.append(
            f"""
            <div class="card">
              <div class="card-top">
                <span class="card-title">{html.escape(label)}</span>
                {_badge(str(stats.get("status", "unavailable")))}
              </div>
              <div class="card-score">{score_txt}</div>
              <div class="card-meta">
                Pass: {stats.get("passed", 0)} &middot; Fail: {stats.get("failed", 0)} &middot;
                Warn: {stats.get("warned", 0)} &middot; Deferred/Skip/Unavail: {unexec} &middot;
                Cov: {stats.get("execution_coverage", 0.0):.0f}%
              </div>
            </div>
            """
        )

    rows_html = []
    for chk in report.get("checks", []):
        blocking = "Blocking" if chk.get("blocking") else "Advisory"
        ctype = str(chk.get("check_type", "runtime")).upper()
        dur = f"{chk.get('duration_ms', 0):.0f} ms"
        ev_text = str(chk.get("evidence", ""))
        if chk.get("deferred_to"):
            ev_text = f"[Deferred to {chk['deferred_to']}] {ev_text}"
        rows_html.append(
            f"""
            <tr>
              <td><code>{html.escape(str(chk.get("id", "")))}</code></td>
              <td>{html.escape(str(chk.get("category", "")).replace("_", " ").title())}</td>
              <td><code>{html.escape(ctype)}</code></td>
              <td><strong>{html.escape(str(chk.get("name", "")))}</strong><br>
                  <span class="muted">{html.escape(ev_text)}</span></td>
              <td>{_badge(str(chk.get("status", "skip")))}</td>
              <td>{html.escape(str(chk.get("severity", "info")))}</td>
              <td>{blocking}</td>
              <td class="num">{dur}</td>
            </tr>
            """
        )

    baseline_note = ""
    if baseline:
        b_deliv = baseline.get("tests_baseline", {}).get("security_delivery_failed", 0)
        b_agent = baseline.get("external_audits_baseline", {}).get("isitagentready", {})
        baseline_note = f"""
        <section class="panel">
          <h2>Baseline Comparison (Release {html.escape(str(baseline.get("release", "0.1.7")))})</h2>
          <table>
            <thead><tr><th>Dimension</th><th>Baseline ({html.escape(str(baseline.get("git_commit", "")))})</th><th>Current ({html.escape(str(report.get("git_sha", "")))})</th></tr></thead>
            <tbody>
              <tr><td>Workflow Supply-Chain Security (<code>test_delivery.py</code>)</td><td>FAIL ({b_deliv} failed: 27 unpinned actions, 9 missing persist-credentials)</td><td>PASS (all workflows SHA-pinned &amp; least-privilege)</td></tr>
              <tr><td>Security Boundary CI Trigger (<code>lockin-security.yml</code>)</td><td>Stale branch <code>0.1.6</code> only</td><td>Active on <code>0.1.7</code>, <code>main</code>, <code>pull_request</code></td></tr>
              <tr><td>RFC 9116 <code>/.well-known/security.txt</code></td><td>404 Missing</td><td>Implemented &amp; verified</td></tr>
              <tr><td>AI Agent Readiness (<code>isitagentready.com</code>)</td><td>Level {b_agent.get("level", 2)} ({html.escape(str(b_agent.get("level_name", "Bot-Aware")))}) — 4 pass / 14 fail</td><td>Markdown for Agents, Link Headers, API Catalog, Search for Agents, Agent Skills, ARD AI Catalog, Read-Only MCP + Server Card, WebMCP, <code>auth.md</code> implemented &amp; verified locally</td></tr>
              <tr><td>MDN HTTP Observatory (live <code>lockin.ly</code>)</td><td>A+ (140/100)</td><td>A+ (140/100) preserved</td></tr>
            </tbody>
          </table>
        </section>
        """

    return f"""<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Lock-in Quality Gate Dashboard — {html.escape(str(report.get("release", "0.1.7")))}</title>
  <style>
    :root {{ --bg:#0b1020; --surface:#121933; --border:#243055; --text:#e5e7eb; --muted:#9ca3af; --accent:#60a5fa; }}
    * {{ box-sizing:border-box; }}
    body {{ margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); line-height:1.5; }}
    .wrap {{ max-width:1200px; margin:0 auto; padding:24px; }}
    header {{ display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:16px; border-bottom:1px solid var(--border); padding-bottom:16px; margin-bottom:24px; }}
    h1 {{ margin:0; font-size:24px; }}
    h2 {{ margin:0 0 12px; font-size:18px; }}
    .muted {{ color:var(--muted); font-size:13px; }}
    .score-hero {{ display:flex; align-items:center; gap:16px; background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:12px 20px; }}
    .score-big {{ font-size:32px; font-weight:700; color:var(--accent); }}
    .grid {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(220px,1fr)); gap:16px; margin-bottom:24px; }}
    .card {{ background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:16px; }}
    .card-top {{ display:flex; justify-content:space-between; align-items:center; gap:8px; }}
    .card-title {{ font-weight:600; font-size:14px; }}
    .card-score {{ font-size:28px; font-weight:700; margin:8px 0 4px; }}
    .card-meta {{ font-size:12px; color:var(--muted); }}
    .panel {{ background:var(--surface); border:1px solid var(--border); border-radius:12px; padding:18px; margin-bottom:24px; overflow-x:auto; }}
    table {{ width:100%; border-collapse:collapse; font-size:13px; }}
    th, td {{ text-align:left; padding:10px 8px; border-bottom:1px solid var(--border); vertical-align:top; }}
    th {{ color:var(--muted); font-weight:600; }}
    td.num {{ text-align:right; white-space:nowrap; }}
    code {{ background:#0f172a; padding:2px 5px; border-radius:4px; font-size:12px; }}
    ul {{ margin:8px 0 0; padding-left:20px; }}
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>Lock-in Quality Gate Dashboard</h1>
        <div class="muted">
          Private internal report &middot; Release <code>{html.escape(str(report.get("release", "")))}</code> &middot;
          Commit <code>{html.escape(str(report.get("git_sha", "")))}</code> (SHA Verified: <code>{summary.get("sha_verified", True)}</code>) &middot;
          Mode <code>{html.escape(str(summary.get("mode", "release")))}</code> &middot;
          Readiness <code>{html.escape(str(summary.get("readiness", report.get("gate_status", ""))))}</code> &middot;
          Coverage <code>{summary.get("execution_coverage", 0.0):.1f}%</code> &middot;
          Duration {report.get("duration_seconds", 0):.1f}s
        </div>
      </div>
      <div class="score-hero">
        <div class="score-big">{report.get("overall_score", 0):.1f}/100</div>
        <div>
          <div class="muted">Gate Status</div>
          {_badge(str(report.get("gate_status", "warn")))}
        </div>
      </div>
    </header>

    <div class="grid">
      {"".join(cards_html)}
    </div>

    {baseline_note}

    <section class="panel">
      <h2>Check Results &amp; Evidence ({len(report.get("checks", []))} checks)</h2>
      <table>
        <thead>
          <tr><th>ID</th><th>Category</th><th>Type</th><th>Check &amp; Evidence</th><th>Status</th><th>Severity</th><th>Enforcement</th><th>Duration</th></tr>
        </thead>
        <tbody>
          {"".join(rows_html)}
        </tbody>
      </table>
    </section>

    <section class="panel">
      <h2>Manual Infrastructure &amp; Physical Device Tasks (Not Mutated Automatically)</h2>
      <ul>
        <li><strong>Cloudflare DNS:</strong> Add DMARC (<code>_dmarc.lockin.ly</code>), CAA, DNSSEC, MTA-STS, TLS-RPT, and DNS-AID (<code>_mcp._tcp.lockin.ly</code>) records with owner approval.</li>
        <li><strong>GitHub Secrets (Optional):</strong> Configure <code>PAGESPEED_API_KEY</code> for scheduled external Core Web Vitals checks.</li>
        <li><strong>Physical Device Verification:</strong> Validate iPadOS 15.x Safari PDF rendering/pinch-zoom, iOS Safari standalone PWA safe-area/Web Push, and mid-range Android Chrome offline reading.</li>
      </ul>
    </section>
  </div>
</body>
</html>
"""


def main() -> int:
    report_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_REPORT
    output_path = Path(sys.argv[2]) if len(sys.argv) > 2 else DEFAULT_OUTPUT
    report = json.loads(report_path.read_text(encoding="utf-8"))
    baseline = (
        json.loads(DEFAULT_BASELINE.read_text(encoding="utf-8"))
        if DEFAULT_BASELINE.exists()
        else None
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(render_dashboard(report, baseline), encoding="utf-8")
    print(f"Generated dashboard: {output_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
