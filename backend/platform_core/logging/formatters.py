import json
import logging
import os
import traceback
from datetime import UTC, datetime
from typing import Any

from .context import request_id_context

_MAX_REDACTED_FRAMES = 8


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = request_id_context.get()
        if request_id:
            payload["request_id"] = request_id
        event_name = getattr(record, "event_name", None)
        event_id = getattr(record, "event_id", None)
        if event_name:
            payload["event_name"] = event_name
        if event_id:
            payload["event_id"] = event_id
        for key in ("route", "method", "status_code", "duration_ms"):
            value = getattr(record, key, None)
            if value is not None:
                payload[key] = value
        if record.exc_info:
            exception_type = record.exc_info[0]
            if exception_type is not None:
                payload["exception_type"] = exception_type.__name__
            tb = record.exc_info[2]
            if tb is not None:
                frames = traceback.extract_tb(tb)[-_MAX_REDACTED_FRAMES:]
                payload["exception_frames"] = [
                    {
                        "file": os.path.basename(frame.filename),
                        "line": frame.lineno,
                        "func": frame.name,
                    }
                    for frame in frames
                ]
        return json.dumps(payload, ensure_ascii=False, default=str)
