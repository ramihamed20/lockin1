import json
from functools import lru_cache
from pathlib import Path
from typing import Any

ORIGIN = "https://lockin.ly"
LANGUAGES = ("ar", "en")
TELEGRAM = "https://t.me/lock_in_official"
# The existing public QR presentation already distributes these interface shots.
# Only vetted interface assets are selectable; private uploads and URLs are excluded.
IMAGES = {
    "workspace": {
        "src": "/card/7e6d42fe7c50eb47.webp",
        "width": 1680,
        "height": 1017,
        "alt": {"ar": "واجهة Lock-in المكتبية", "en": "Lock-in desktop workspace"},
    },
    "active-study": {
        "src": "/card/3b731a28af440903.webp",
        "width": 1440,
        "height": 1103,
        "alt": {"ar": "قائمة أوضاع الدراسة النشطة في Lock-in", "en": "Lock-in Active Study modes"},
    },
    "customize": {
        "src": "/card/5127ec533c4f725b.webp",
        "width": 1440,
        "height": 1103,
        "alt": {"ar": "نافذة إعداد الدراسة المخصصة", "en": "Customize Study setup dialog"},
    },
    "practice": {
        "src": "/card/4d1458e63a76e166.webp",
        "width": 1440,
        "height": 1103,
        "alt": {"ar": "سؤال تدريبي من شيت تجريبي", "en": "Practice question from a demo sheet"},
    },
    "reader": {
        "src": "/card/4e0c96719e619e67.webp",
        "width": 1440,
        "height": 1103,
        "alt": {
            "ar": "قارئ Lock-in يعرض شيتًا تجريبيًا",
            "en": "Lock-in reader showing a demo sheet",
        },
    },
    "review": {
        "src": "/card/63411f69a01ca188.webp",
        "width": 600,
        "height": 1243,
        "alt": {"ar": "مركز المراجعة على الهاتف", "en": "Review Center on a phone"},
    },
}
PRIMARY = ("features", "how-it-works", "pricing", "universities")
FEATURE_GROUPS = {
    "features": ("active", "customize", "pomodoro", "questions", "review", "xp"),
    "study-tools": (
        "reader",
        "split",
        "translation",
        "flashcards",
        "companion",
        "ai",
        "plan",
        "rescue",
        "lock-in",
        "friends",
        "challenges",
    ),
}


@lru_cache(maxsize=1)
def feature_registry() -> dict[str, dict[str, Any]]:
    path = Path(__file__).with_name("feature_registry.json")
    data = json.loads(path.read_text(encoding="utf-8"))
    return {entry["page_key"]: entry for entry in data["features"]}


@lru_cache(maxsize=1)
def held_page_keys() -> frozenset[str]:
    return frozenset(
        key for key, entry in feature_registry().items() if not entry.get("public_indexable", False)
    )


def is_held_page(key: str) -> bool:
    return key in held_page_keys()


@lru_cache(maxsize=2)
def pages(language: str) -> dict[str, dict[str, Any]]:
    path = Path(__file__).with_name(f"pages.{language}.json")
    return json.loads(path.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


def page_path(key: str, language: str = "ar") -> str:
    prefix = "/en" if language == "en" else ""
    if key == "home":
        return f"{prefix}/"
    if key.startswith("tool-"):
        return f"{prefix}/study-tools/{key[5:]}/"
    return f"{prefix}/{key}/"
