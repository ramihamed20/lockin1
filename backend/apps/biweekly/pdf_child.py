"""Isolated subprocess renderer for Biweekly WeasyPrint PDFs.

Running WeasyPrint inside a long-lived Gunicorn worker permanently pins
~40-73 MiB of Python + Pango/Cairo/Fontconfig/HarfBuzz anonymous memory per
worker until the worker recycles. Executing the render in a short-lived child
process without Django returns 100% of that memory to the OS immediately on exit.
"""

from __future__ import annotations

import contextlib
import json
import sys
from typing import Any

try:
    import resource
except ImportError:  # pragma: no cover - non-POSIX fallback
    resource = None  # type: ignore[assignment]

MAX_CPU_SECONDS = 45
MAX_ADDRESS_SPACE_BYTES = 768 * 1024 * 1024


def build_report_fetcher() -> Any:
    """A WeasyPrint fetcher that resolves only the embedded PNG logo."""
    from weasyprint.urls import URLFetcher

    class ReportFetcher(URLFetcher):  # type: ignore[misc]
        def fetch(self, url: str, headers: Any = None) -> Any:
            if url.startswith("data:image/png;base64,"):
                return super().fetch(url, headers)
            raise ValueError("External resources are not permitted in a study report.")

    return ReportFetcher(allowed_protocols={"data"})


def render_html_to_pdf(*, html: str, base_url: str) -> bytes:
    from weasyprint import HTML

    document = HTML(string=html, base_url=base_url, url_fetcher=build_report_fetcher())
    rendered: bytes = document.write_pdf()
    return rendered


def main() -> None:
    if resource is not None:
        with contextlib.suppress(OSError, ValueError):
            resource.setrlimit(resource.RLIMIT_CPU, (MAX_CPU_SECONDS, MAX_CPU_SECONDS + 5))
        with contextlib.suppress(OSError, ValueError):
            resource.setrlimit(
                resource.RLIMIT_AS, (MAX_ADDRESS_SPACE_BYTES, MAX_ADDRESS_SPACE_BYTES)
            )
    payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    rendered = render_html_to_pdf(
        html=str(payload["html"]),
        base_url=str(payload["base_url"]),
    )
    sys.stdout.buffer.write(rendered)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
