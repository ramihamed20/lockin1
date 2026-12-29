import json
import math
import re
from collections.abc import Mapping, Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

from .models import FocusWorkspaceSnapshot

FOCUS_TOOLS = frozenset(
    {
        "pen",
        "pencil",
        "highlighter",
        "line",
        "arrow",
        "rectangle",
        "circle",
        "text",
        "sticky-note",
        "image",
    }
)
WORKSPACE_TOOLS = FOCUS_TOOLS | {"eraser"}
STROKE_TOOLS = frozenset({"pen", "pencil", "highlighter"})
SHAPE_TOOLS = frozenset({"line", "arrow", "rectangle", "circle"})
TEXT_TOOLS = frozenset({"text", "sticky-note"})
POINTER_KINDS = frozenset({"pen", "touch", "mouse", "unknown"})
# The nib a stroke was drawn with, so another device draws it the same way.
STROKE_PROFILES = frozenset({"ball", "fountain", "brush", "pencil", "highlighter", "calligraphy"})
# A finger or mouse reports no pressure; its strokes carry one simulated from speed.
PRESSURE_SOURCES = frozenset({"speed"})
STROKE_STYLE_KEYS = frozenset(
    {"profile", "pressureSensitivity", "smoothing", "pressureSource", "pattern"}
)
COLOR_PATTERN = re.compile(r"#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?")
MAX_ANNOTATION_PAYLOAD_BYTES = 128 * 1024
MAX_WORKSPACE_STATE_BYTES = 8 * 1024
MAX_STROKE_SAMPLES = 2048
MAX_OPEN_TABS = 8


class FocusValidationError(ValueError):
    pass


def _number(value: object, *, label: str, minimum: float, maximum: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise FocusValidationError(f"{label} must be a number.")
    parsed = float(value)
    if not math.isfinite(parsed) or not minimum <= parsed <= maximum:
        raise FocusValidationError(f"{label} is outside the supported range.")
    return parsed


def _point(value: object, *, label: str) -> dict[str, float]:
    if not isinstance(value, Mapping) or set(value) != {"x", "y"}:
        raise FocusValidationError(f"{label} must contain normalized x and y values.")
    return {
        "x": _number(value["x"], label=f"{label}.x", minimum=0, maximum=1),
        "y": _number(value["y"], label=f"{label}.y", minimum=0, maximum=1),
    }


def _stroke_style(value: object) -> dict[str, Any]:
    """Optional nib settings; strokes written before they were kept have none."""
    if not isinstance(value, Mapping) or not set(value).issubset(STROKE_STYLE_KEYS):
        raise FocusValidationError("Stroke style has an invalid shape.")
    style: dict[str, Any] = {}
    if "pattern" in value:
        if value["pattern"] not in ("dashed", "dotted", "rhythm", "blocks", "flat"):
            raise FocusValidationError("Unsupported stroke pattern.")
        style["pattern"] = value["pattern"]
    if "profile" in value:
        if value["profile"] not in STROKE_PROFILES:
            raise FocusValidationError("Stroke style has an unsupported pen profile.")
        style["profile"] = value["profile"]
    if "pressureSource" in value:
        if value["pressureSource"] not in PRESSURE_SOURCES:
            raise FocusValidationError("Stroke style has an unsupported pressure source.")
        style["pressureSource"] = value["pressureSource"]
    for key in ("pressureSensitivity", "smoothing"):
        if key in value:
            style[key] = _number(value[key], label=f"style.{key}", minimum=0, maximum=1)
    return style


def validate_bounds(value: object) -> dict[str, float]:
    required = {"x", "y", "width", "height"}
    if not isinstance(value, Mapping) or set(value) != required:
        raise FocusValidationError("Annotation bounds must contain x, y, width, and height.")
    bounds = {
        key: _number(value[key], label=f"bounds.{key}", minimum=0, maximum=1) for key in required
    }
    if bounds["x"] + bounds["width"] > 1.001 or bounds["y"] + bounds["height"] > 1.001:
        raise FocusValidationError("Annotation bounds must stay inside the normalized page.")
    return bounds


def _media_payload(tool: str, data: dict[str, Any]) -> dict[str, Any]:
    fields = {"kind", "width", "height", "locked", "groupId", "zOrder"}
    fields |= {"src", "rotation"} if tool == "image" else {"value", "cardKind"}
    if set(data) != fields or data["kind"] != tool:
        raise FocusValidationError("Invalid media annotation fields.")
    for key in ("width", "height"):
        _number(data[key], label=key, minimum=20, maximum=900)
    _number(data["zOrder"], label="zOrder", minimum=-100000, maximum=100000)
    if not isinstance(data["locked"], bool) or not isinstance(data["groupId"], str):
        raise FocusValidationError("Invalid media annotation metadata.")
    if len(data["groupId"]) > 80:
        raise FocusValidationError("Invalid media annotation group.")
    if tool == "image":
        src = data["src"]
        if (
            not isinstance(src, str)
            or len(src) > 120000
            or not re.fullmatch(
                r"data:image/(?:png|jpeg|gif|webp);base64,[a-zA-Z0-9+/]+={0,2}", src
            )
        ):
            raise FocusValidationError("Invalid embedded image.")
        if type(data["rotation"]) is not int or data["rotation"] not in (0, 90, 180, 270):
            raise FocusValidationError("Invalid image rotation.")
    else:
        if data["cardKind"] not in (
            "note",
            "lined",
            "revision",
            "sticky",
            "checklist",
            "reminder",
            "exam",
        ):
            raise FocusValidationError("Invalid card design.")
        text = data["value"]
        if not isinstance(text, str) or not text.strip() or len(text) > 1200:
            raise FocusValidationError("Invalid card text.")
    return data


def validate_payload(*, tool: str, value: object) -> dict[str, Any]:
    if tool not in FOCUS_TOOLS:
        raise FocusValidationError("The annotation tool is not supported.")
    if not isinstance(value, Mapping):
        raise FocusValidationError("Annotation payload must be an object.")
    payload = dict(value)
    if len(json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode()) > (
        MAX_ANNOTATION_PAYLOAD_BYTES
    ):
        raise FocusValidationError("Annotation payload is too large.")

    if tool in STROKE_TOOLS:
        allowed = {"kind", "samples", "erasures", "style"}
        if (
            not {"kind", "samples"}.issubset(payload)
            or not set(payload).issubset(allowed)
            or payload.get("kind") != "stroke"
        ):
            raise FocusValidationError("A drawing annotation requires stroke samples.")
        samples = payload["samples"]
        if (
            not isinstance(samples, Sequence)
            or isinstance(samples, (str, bytes))
            or not 2 <= len(samples) <= MAX_STROKE_SAMPLES
        ):
            raise FocusValidationError("A stroke requires between 2 and 2048 samples.")
        normalized: list[dict[str, object]] = []
        required = {"x", "y", "pointer", "pressure", "tiltX", "tiltY", "timestamp"}
        for index, sample in enumerate(samples):
            if not isinstance(sample, Mapping) or set(sample) != required:
                raise FocusValidationError(f"Stroke sample {index} has an invalid shape.")
            pointer = sample["pointer"]
            if pointer not in POINTER_KINDS:
                raise FocusValidationError(f"Stroke sample {index} has an invalid pointer type.")
            normalized.append(
                {
                    "x": _number(sample["x"], label="sample.x", minimum=0, maximum=1),
                    "y": _number(sample["y"], label="sample.y", minimum=0, maximum=1),
                    "pointer": pointer,
                    "pressure": _number(
                        sample["pressure"], label="sample.pressure", minimum=0, maximum=1
                    ),
                    "tiltX": _number(
                        sample["tiltX"], label="sample.tiltX", minimum=-90, maximum=90
                    ),
                    "tiltY": _number(
                        sample["tiltY"], label="sample.tiltY", minimum=-90, maximum=90
                    ),
                    "timestamp": _number(
                        sample["timestamp"],
                        label="sample.timestamp",
                        minimum=0,
                        maximum=9_999_999_999_999,
                    ),
                }
            )
        stroke_result: dict[str, Any] = {"kind": "stroke", "samples": normalized}
        if "style" in payload:
            stroke_result["style"] = _stroke_style(payload["style"])
        if "erasures" in payload:
            erasures = payload["erasures"]
            if (
                not isinstance(erasures, Sequence)
                or isinstance(erasures, (str, bytes))
                or len(erasures) > 32
            ):
                raise FocusValidationError("Ink erasures are invalid.")
            normalized_erasures = []
            for index, erasure in enumerate(erasures):
                if not isinstance(erasure, Mapping) or set(erasure) != {"radius", "points"}:
                    raise FocusValidationError(f"Ink erasure {index} has an invalid shape.")
                points = erasure["points"]
                if (
                    not isinstance(points, Sequence)
                    or isinstance(points, (str, bytes))
                    or not 1 <= len(points) <= 96
                ):
                    raise FocusValidationError(f"Ink erasure {index} has invalid points.")
                normalized_erasures.append(
                    {
                        "radius": _number(
                            erasure["radius"], label="erasure.radius", minimum=0.0005, maximum=0.08
                        ),
                        "points": [_point(point, label="erasure.point") for point in points],
                    }
                )
            stroke_result["erasures"] = normalized_erasures
        return stroke_result

    if tool in SHAPE_TOOLS:
        if set(payload) != {"kind", "start", "end"} or payload.get("kind") != "shape":
            raise FocusValidationError("A shape annotation requires start and end points.")
        return {
            "kind": "shape",
            "start": _point(payload["start"], label="shape.start"),
            "end": _point(payload["end"], label="shape.end"),
        }

    if tool == "image" or (tool == "sticky-note" and "cardKind" in payload):
        return _media_payload(tool, payload)

    expected_kind = "sticky-note" if tool == "sticky-note" else "text"
    allowed = {"kind", "value"}
    if tool == "text":
        allowed.update(("align", "bold", "italic"))
    if (
        not {"kind", "value"}.issubset(payload)
        or not set(payload).issubset(allowed)
        or payload.get("kind") != expected_kind
    ):
        raise FocusValidationError("A note annotation requires the expected text payload.")
    text = payload["value"]
    if not isinstance(text, str) or not text.strip() or len(text) > 4000:
        raise FocusValidationError("Annotation text must contain 1 to 4000 characters.")
    result: dict[str, Any] = {"kind": expected_kind, "value": text.strip()}
    if tool == "text":
        align = payload.get("align", "left")
        bold = payload.get("bold", False)
        if align not in {"left", "center", "right"} or not isinstance(bold, bool):
            raise FocusValidationError("Text formatting is invalid.")
        if "align" in payload:
            result["align"] = align
        if "italic" in payload:
            if not isinstance(payload["italic"], bool):
                raise FocusValidationError("Invalid italic setting.")
            result["italic"] = payload["italic"]
        if "bold" in payload:
            result["bold"] = bold
    return result


def validate_color(value: str) -> str:
    if COLOR_PATTERN.fullmatch(value) is None:
        raise FocusValidationError("Annotation color must be a six or eight digit hex color.")
    return value.lower()


def validate_workspace_state(
    *,
    current_page: int,
    page_count: int | None,
    zoom: object,
    sidebar: str,
    active_tool: str,
    layout: object,
    open_tabs: object,
) -> tuple[dict[str, Any], list[str]]:
    if current_page < 1 or (page_count is not None and current_page > page_count):
        raise FocusValidationError("The current page is outside the document.")
    _number(zoom, label="zoom", minimum=0.5, maximum=4)
    if sidebar not in FocusWorkspaceSnapshot.Sidebar.values:
        raise FocusValidationError("The workspace sidebar is not supported.")
    if active_tool and active_tool not in WORKSPACE_TOOLS:
        raise FocusValidationError("The active Focus tool is not supported.")
    if not isinstance(layout, Mapping):
        raise FocusValidationError("Workspace layout must be an object.")
    allowed_layout = {"toolbar_collapsed", "notes_width", "reading_direction"}
    if set(layout) - allowed_layout:
        raise FocusValidationError("Workspace layout contains unsupported fields.")
    normalized_layout = dict(layout)
    if "toolbar_collapsed" in normalized_layout and not isinstance(
        normalized_layout["toolbar_collapsed"], bool
    ):
        raise FocusValidationError("toolbar_collapsed must be a boolean.")
    if "notes_width" in normalized_layout:
        _number(
            normalized_layout["notes_width"],
            label="notes_width",
            minimum=240,
            maximum=640,
        )
    if normalized_layout.get("reading_direction") not in {None, "vertical"}:
        raise FocusValidationError("Only vertical reading is currently supported.")
    if (
        not isinstance(open_tabs, list)
        or len(open_tabs) > MAX_OPEN_TABS
        or any(not isinstance(item, str) for item in open_tabs)
    ):
        raise FocusValidationError("Open tabs must be a bounded list of document version IDs.")
    try:
        normalized_tabs = [str(UUID(item)) for item in open_tabs]
    except ValueError as error:
        raise FocusValidationError("Open tabs contain an invalid document version ID.") from error
    serialized = json.dumps(
        {"layout": normalized_layout, "open_tabs": normalized_tabs},
        separators=(",", ":"),
    ).encode()
    if len(serialized) > MAX_WORKSPACE_STATE_BYTES:
        raise FocusValidationError("Workspace state is too large.")
    return normalized_layout, normalized_tabs
