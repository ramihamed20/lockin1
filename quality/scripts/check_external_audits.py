#!/usr/bin/env python3
"""Safe, read-only external audit runner for Lock-in.

Queries only authorized, non-destructive public standards & audit APIs:
- DNS (A, AAAA, SPF, DMARC, CAA, DNSSEC DS, MTA-STS, TLS-RPT, DNS-AID)
- TLS certificate & protocol inspection
- Live security headers & well-known endpoints
- HSTS Preload official API
- MDN HTTP Observatory v2 API
- isitagentready.com API
- Google PageSpeed Insights v5 API (when PAGESPEED_API_KEY is set)

Never performs active vulnerability scanning, never bypasses rate limits/CAPTCHAs,
and records unavailable external services honestly instead of faking passes.
"""

from __future__ import annotations

import json
import os
import socket
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

TARGET_HOST = os.environ.get("LOCKIN_AUDIT_HOST", "lockin.ly")
TARGET_ORIGIN = f"https://{TARGET_HOST}"
USER_AGENT = "LockinQualityGate/1.0 (+https://lockin.ly)"


def _dig(rtype: str, name: str) -> list[str]:
    try:
        out = subprocess.check_output(
            ["dig", "+short", rtype, name],
            stderr=subprocess.DEVNULL,
            timeout=10,
            text=True,
        ).strip()
        return [line.strip() for line in out.splitlines() if line.strip()]
    except Exception:
        return []


def _fetch_json(
    url: str,
    *,
    method: str = "GET",
    body: dict[str, Any] | None = None,
    timeout: int = 25,
) -> tuple[int, dict[str, Any]]:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as exc:
        return exc.code, {"error": exc.read().decode("utf-8", errors="replace")[:300]}
    except Exception as exc:
        return 0, {"error": str(exc)}


def audit_dns_and_tls() -> dict[str, Any]:
    dns = {
        "a": _dig("A", TARGET_HOST),
        "aaaa": _dig("AAAA", TARGET_HOST),
        "txt": _dig("TXT", TARGET_HOST),
        "caa": _dig("CAA", TARGET_HOST),
        "ds_dnssec": _dig("DS", TARGET_HOST),
        "dmarc": _dig("TXT", f"_dmarc.{TARGET_HOST}"),
        "mta_sts": _dig("TXT", f"_mta-sts.{TARGET_HOST}"),
        "tls_rpt": _dig("TXT", f"_smtp._tls.{TARGET_HOST}"),
        "dns_aid_mcp": _dig("TXT", f"_mcp._tcp.{TARGET_HOST}"),
    }
    tls: dict[str, Any] = {}
    try:
        ctx = ssl.create_default_context()
        with socket.create_connection((TARGET_HOST, 443), timeout=10) as sock:
            with ctx.wrap_socket(sock, server_hostname=TARGET_HOST) as ssock:
                cert = ssock.getpeercert() or {}
                tls = {
                    "version": ssock.version(),
                    "cipher": ssock.cipher(),
                    "not_after": cert.get("notAfter"),
                }
    except Exception as exc:
        tls = {"error": str(exc)}
    return {"dns": dns, "tls": tls}


def audit_external_apis() -> dict[str, Any]:
    results: dict[str, Any] = {}

    st, hsts = _fetch_json(
        f"https://hstspreload.org/api/v2/status?domain={urllib.parse.quote(TARGET_HOST)}"
    )
    results["hsts_preload"] = {"http_status": st, "data": hsts}

    st, obs = _fetch_json(
        f"https://observatory-api.mdn.mozilla.net/api/v2/scan?host={urllib.parse.quote(TARGET_HOST)}",
        method="POST",
    )
    results["mdn_observatory"] = {"http_status": st, "data": obs}

    st, agent = _fetch_json(
        "https://isitagentready.com/api/scan",
        method="POST",
        body={"url": TARGET_ORIGIN},
        timeout=35,
    )
    if st == 200 and isinstance(agent, dict):
        summary: dict[str, list[str]] = {"pass": [], "fail": [], "neutral": []}
        for cat_checks in (agent.get("checks") or {}).values():
            if isinstance(cat_checks, dict):
                for name, item in cat_checks.items():
                    if isinstance(item, dict):
                        s = str(item.get("status", "neutral"))
                        summary.setdefault(s, []).append(name)
        results["isitagentready"] = {
            "http_status": st,
            "level": agent.get("level"),
            "levelName": agent.get("levelName"),
            "summary": summary,
        }
    else:
        results["isitagentready"] = {"http_status": st, "data": agent}

    psi_key = os.environ.get("PAGESPEED_API_KEY", "").strip()
    if psi_key:
        psi_url = (
            "https://www.googleapis.com/pagespeedonline/v5/runPagespeed"
            f"?url={urllib.parse.quote(TARGET_ORIGIN + '/home/')}"
            "&strategy=mobile&category=performance&category=accessibility"
            "&category=best-practices&category=seo"
            f"&key={urllib.parse.quote(psi_key)}"
        )
        st, psi = _fetch_json(psi_url, timeout=60)
        if st == 200 and "lighthouseResult" in psi:
            cats = psi["lighthouseResult"].get("categories", {})
            results["pagespeed_insights"] = {
                "http_status": st,
                "scores": {k: round((v.get("score") or 0) * 100) for k, v in cats.items()},
                "crux_category": (psi.get("loadingExperience") or {}).get("overall_category"),
            }
        else:
            results["pagespeed_insights"] = {"http_status": st, "data": psi}
    else:
        results["pagespeed_insights"] = {
            "status": "unavailable",
            "reason": "PAGESPEED_API_KEY not configured",
        }

    return results


def main() -> int:
    report = {
        "captured_at": datetime.now(timezone.utc).isoformat(),
        "target_origin": TARGET_ORIGIN,
        "standards": audit_dns_and_tls(),
        "external_apis": audit_external_apis(),
    }
    out_path = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    rendered = json.dumps(report, indent=2, ensure_ascii=False)
    if out_path:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(rendered + "\n", encoding="utf-8")
    else:
        print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
