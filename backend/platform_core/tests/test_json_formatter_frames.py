"""Behavioral tests for redacted traceback frames in JsonFormatter."""

from __future__ import annotations

import json
import logging
import sys

from platform_core.logging.formatters import JsonFormatter


def test_json_formatter_includes_redacted_frames_without_local_secrets() -> None:
    formatter = JsonFormatter()
    secret_value = "super-secret-student-token-12345"
    try:
        _ = secret_value
        raise RuntimeError("boom")
    except RuntimeError:
        exc_info = sys.exc_info()

    record = logging.LogRecord(
        name="lockin.test",
        level=logging.ERROR,
        pathname=__file__,
        lineno=1,
        msg="Unhandled failure",
        args=(),
        exc_info=exc_info,
    )
    rendered = formatter.format(record)
    assert secret_value not in rendered
    payload = json.loads(rendered)
    assert payload["exception_type"] == "RuntimeError"
    assert isinstance(payload["exception_frames"], list)
    assert len(payload["exception_frames"]) >= 1
    frame = payload["exception_frames"][-1]
    assert frame["file"] == "test_json_formatter_frames.py"
    assert frame["func"] == "test_json_formatter_includes_redacted_frames_without_local_secrets"
    assert isinstance(frame["line"], int)
