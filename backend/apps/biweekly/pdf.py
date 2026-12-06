"""Render one persistent private PDF from a frozen snapshot only."""

import base64
import contextlib
import threading
from datetime import timedelta
from pathlib import Path
from typing import Any

from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from django.template.loader import render_to_string

from .models import BiweeklySnapshot


def _logo_data() -> str:
    path = Path(__file__).parent / "assets" / "lockin-logo.png"
    if not path.exists():
        return ""
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")


def _duration(seconds: int | None) -> str:
    if seconds is None:
        return "—"
    hours, remainder = divmod(int(seconds), 3600)
    minutes = remainder // 60
    return f"{hours}h {minutes:02d}m" if hours else f"{minutes}m"


def _analysis_context(report: BiweeklySnapshot) -> dict[str, Any]:
    data = report.data
    metrics = data["metrics"]
    previous = data.get("previous_period_metrics")
    comparisons = []
    for key, label, unit in (
        ("study_time_seconds", "Study time", "duration"),
        ("questions_answered", "Questions answered", "count"),
        ("accuracy", "Accuracy", "percent"),
        ("active_days", "Active days", "count"),
        ("mistakes_mastered", "Mistakes mastered", "count"),
        ("hard_accuracy", "Hard question accuracy", "percent"),
    ):
        current = metrics.get(key)
        old = previous.get(key) if previous else None
        if current is None or old is None:
            continue
        if unit == "duration":
            old_display, current_display = _duration(old), _duration(current)
        elif unit == "percent":
            old_display, current_display = f"{old}%", f"{current}%"
        else:
            old_display, current_display = str(old), str(current)
        difference = current - old
        change = (
            f"{difference:+d} percentage points"
            if unit == "percent"
            else f"{difference:+d}"
            if unit == "count"
            else f"{difference / old:+.0%}"
            if old
            else "New activity"
        )
        comparisons.append(
            {
                "label": label,
                "previous": old_display,
                "current": current_display,
                "change": change,
            }
        )
    snapshot_metrics = [
        ("STUDY TIME", _duration(metrics["study_time_seconds"])),
        ("QUESTIONS", metrics["questions_answered"]),
        ("ACCURACY", f"{metrics['accuracy']}%" if metrics["accuracy"] is not None else "—"),
        ("XP EARNED", metrics["xp_earned"]),
        ("ACTIVE DAYS", f"{metrics['active_days']} / 7"),
        ("SHEETS COMPLETED", metrics["sheets_completed"]),
        ("CHECKPOINTS", metrics["active_study_checkpoints"]),
        ("FINAL EXAMS", metrics["final_exams_completed"]),
        ("MISTAKES MASTERED", metrics["mistakes_mastered"]),
    ]
    personal_bests = [
        {"label": "LONGEST FOCUS SESSION", "value": _duration(metrics["longest_session_seconds"])},
        {"label": "AVERAGE FOCUS SESSION", "value": _duration(metrics["average_session_seconds"])},
        {"label": "QUESTIONS PRACTICED", "value": metrics["questions_answered"]},
        {"label": "ACTIVE DAYS", "value": f"{metrics['active_days']} / 7"},
    ]
    next_steps = []
    if metrics["active_days"] < 7:
        next_steps.append("Aim for more regular study days in your next week.")
    if metrics["questions_answered"] < 10:
        next_steps.append("Try a short question practice set to build a clearer performance trend.")
    elif metrics["accuracy"] is not None and metrics["accuracy"] < 70:
        next_steps.append("Return to the questions you missed and read their explanations.")
    if metrics["mistakes_unresolved"]:
        next_steps.append("Open Review and revisit your unresolved mistakes.")
    if not next_steps:
        next_steps.append("Keep a steady study rhythm and review your next report in 7 days.")
    return {
        "metrics": metrics,
        "study_time": _duration(metrics["study_time_seconds"]),
        "average_session": _duration(metrics["average_session_seconds"]),
        "longest_session": _duration(metrics["longest_session_seconds"]),
        "subjects": data.get("subject_performance", []),
        "insights": data.get("insights", []),
        "comparisons": comparisons,
        "snapshot_metrics": snapshot_metrics,
        "personal_bests": personal_bests,
        "subject_study_time": [
            {**row, "duration": _duration(row["seconds"])}
            for row in data.get("subject_study_time", [])
        ],
        "most_studied_sheet": data.get("most_studied_sheet"),
        "difficulty_performance": data.get("difficulty_performance", []),
        "next_steps": next_steps[:3],
    }


def _review_context(report: BiweeklySnapshot) -> dict[str, Any]:
    questions = report.data.get("questions", [])
    pages = []
    for index in range(0, len(questions), 3):
        chunk = questions[index : index + 3]
        pages.append(
            {
                "questions": [
                    {
                        **question,
                        "number": index + offset + 1,
                        "question_type_label": {
                            "single_choice": "MCQ",
                            "true_false": "TRUE / FALSE",
                            "multiple_select": "MULTIPLE CHOICE",
                        }.get(
                            question["question_type"],
                            question["question_type"].replace("_", " ").upper(),
                        ),
                        "long": len(
                            question["prompt"]
                            + question["explanation"]
                            + "".join(option["text"] for option in question["options"])
                        )
                        > 1200,
                    }
                    for offset, question in enumerate(chunk)
                ]
            }
        )
    return {"pages": pages, "mistake_count": report.data.get("mistake_count", 0)}


def _report_fetcher() -> Any:
    """A WeasyPrint fetcher that resolves only the embedded logo.

    The pinned WeasyPrint (70.0) no longer has ``default_url_fetcher``; a
    fetcher is now a ``URLFetcher`` whose ``fetch`` may refuse. Importing the old
    name raised on every PDF, so each report download answered 500.
    """
    from .pdf_child import build_report_fetcher

    return build_report_fetcher()


_PDF_SUBPROCESS_FALLBACK_LOCK = threading.Lock()


class BiweeklyPdfBusyError(RuntimeError):
    """Raised when the single-concurrency PDF render slot cannot be acquired in time."""


def _lock_timeout_seconds() -> float:
    return max(0.05, float(getattr(settings, "BIWEEKLY_PDF_LOCK_TIMEOUT_SECONDS", 20.0)))


def _render_timeout_seconds() -> float:
    return max(1.0, float(getattr(settings, "BIWEEKLY_PDF_RENDER_TIMEOUT_SECONDS", 35.0)))


@contextlib.contextmanager
def _weasyprint_render_slot(timeout_seconds: float | None = None) -> Any:
    """Allow at most one WeasyPrint subprocess at a time per container.

    Each WeasyPrint render transiently allocates ~55-75 MiB in its child
    process. Serializing concurrent first-time renders prevents a burst of
    simultaneous downloads from multiplying peak cgroup memory across workers,
    while a bounded non-blocking acquisition timeout ensures queued requests
    return 503 Retry-After cleanly instead of stalling worker threads past
    Gunicorn's worker timeout.
    """
    import tempfile
    import time

    timeout = _lock_timeout_seconds() if timeout_seconds is None else max(0.0, timeout_seconds)
    deadline = time.monotonic() + timeout

    try:
        import fcntl
    except ImportError:  # pragma: no cover - non-POSIX fallback
        if not _PDF_SUBPROCESS_FALLBACK_LOCK.acquire(timeout=timeout):
            raise BiweeklyPdfBusyError("PDF renderer is busy; please retry shortly.") from None
        try:
            yield
        finally:
            _PDF_SUBPROCESS_FALLBACK_LOCK.release()
        return

    lock_path = Path(tempfile.gettempdir()) / "lockin-biweekly-pdf.lock"
    with lock_path.open("a+b") as lock_file:
        while True:
            try:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise BiweeklyPdfBusyError(
                        "PDF renderer is busy; please retry shortly."
                    ) from None
                time.sleep(min(0.05, remaining))
        try:
            yield
        finally:
            with contextlib.suppress(OSError):
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _terminate_process_group(proc: Any) -> None:
    import os
    import signal

    if proc.poll() is not None:
        return
    try:
        if hasattr(os, "killpg"):
            os.killpg(proc.pid, signal.SIGKILL)
        else:  # pragma: no cover - non-POSIX fallback
            proc.kill()
    except ProcessLookupError:
        return
    except OSError:
        with contextlib.suppress(OSError):
            proc.kill()
    with contextlib.suppress(Exception):
        proc.wait(timeout=5)


def _render_html_in_subprocess(*, html: str, base_url: str) -> bytes:
    import json
    import os
    import subprocess
    import sys

    allowed_env = {
        "PATH",
        "HOME",
        "TMPDIR",
        "TMP",
        "TEMP",
        "LANG",
        "LC_ALL",
        "FONTCONFIG_PATH",
        "FONTCONFIG_FILE",
        "XDG_CACHE_HOME",
    }
    env = {key: value for key, value in os.environ.items() if key in allowed_env}
    env["PYTHONPATH"] = str(settings.BASE_DIR)
    env["MALLOC_ARENA_MAX"] = "2"
    payload = json.dumps({"html": html, "base_url": base_url}).encode("utf-8")
    render_timeout = _render_timeout_seconds()
    with _weasyprint_render_slot():
        proc = subprocess.Popen(  # noqa: S603 - fixed module invocation with controlled stdin
            [sys.executable, "-m", "apps.biweekly.pdf_child"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=str(settings.BASE_DIR),
            env=env,
            start_new_session=True,
        )
        try:
            stdout, stderr = proc.communicate(input=payload, timeout=render_timeout)
        except subprocess.TimeoutExpired as error:
            _terminate_process_group(proc)
            raise RuntimeError(
                f"Biweekly PDF subprocess timed out after {render_timeout:.0f}s."
            ) from error
        except BaseException:
            _terminate_process_group(proc)
            raise
    if proc.returncode != 0 or not stdout.startswith(b"%PDF"):
        detail = stderr.decode("utf-8", errors="replace").strip()[:400]
        raise RuntimeError(f"Biweekly PDF subprocess failed (rc={proc.returncode}): {detail}")
    return stdout


def render_pdf(report: BiweeklySnapshot) -> bytes:
    context = {
        "report": report,
        "logo_data": _logo_data(),
        "period_label": (
            f"{report.period_start:%d %b} – {report.period_end - timedelta(days=1):%d %b %Y}"
        ),
    }
    if report.report_type == BiweeklySnapshot.Type.ANALYSIS:
        context.update(_analysis_context(report))
        template = "biweekly/analysis.html"
    else:
        context.update(_review_context(report))
        template = "biweekly/review.html"
    html = render_to_string(template, context)
    base_url = str(settings.BASE_DIR)
    if getattr(settings, "BIWEEKLY_PDF_SUBPROCESS", True):
        return _render_html_in_subprocess(html=html, base_url=base_url)
    from .pdf_child import render_html_to_pdf

    return render_html_to_pdf(html=html, base_url=base_url)


@transaction.atomic
def ensure_pdf(report: BiweeklySnapshot) -> BiweeklySnapshot:
    locked = BiweeklySnapshot.objects.select_for_update().get(pk=report.pk)
    if locked.pdf and locked.pdf.storage.exists(locked.pdf.name):
        return locked
    content = render_pdf(locked)
    filename = f"{locked.id}.pdf"
    locked.pdf.save(filename, ContentFile(content), save=True)
    return locked
