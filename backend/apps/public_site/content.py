import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

ORIGIN = "https://lockin.ly"
LANGUAGES = ("ar", "en")
TELEGRAM = "https://t.me/lock_in_official"
BRAND_NAME = "Lock-in"
BRAND_ALIASES = ("Lockin", "لوك إن", "لوكين")
BRAND_DESCRIPTION = (
    "Lock-in is an independent educational platform for students in Libya, "
    "with course sheets, Active Study, practice questions, review and study planning."
)
BRAND_LOGO = "/icons/lockin-gold-512-v3.png"
# Public Card and demo-only interface captures used by the public guides.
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
    "pomodoro": {
        "src": "/card/visuals/pomodoro-end-tablet.webp",
        "width": 1131,
        "height": 848,
        "alt": {
            "ar": "اختيار عدد أسئلة الاختبار بعد انتهاء جلسة بومودورو",
            "en": "Choosing the quiz length after a Pomodoro study session",
        },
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
    "xp": {
        "src": "/public-site/screenshots/xp.webp",
        "width": 884,
        "height": 344,
        "alt": {
            "ar": "لوحة التقدم تعرض نقاط الخبرة والمستوى التالي",
            "en": "The Progress dashboard shows XP and the next level",
        },
    },
    "split": {
        "src": "/public-site/screenshots/split.webp",
        "width": 1180,
        "height": 820,
        "alt": {
            "ar": "شيتان تجريبيان مفتوحان جنبًا إلى جنب في قارئ Lock-in",
            "en": "Two demo sheets open side by side in the Lock-in reader",
        },
    },
    "translation": {
        "src": "/public-site/screenshots/translation.webp",
        "width": 1180,
        "height": 820,
        "alt": {
            "ar": "لوحة الترجمة العربية بجانب الصفحة الأصلية في القارئ",
            "en": "The Arabic translation panel beside the original reader page",
        },
    },
    "companion": {
        "src": "/public-site/screenshots/companion.webp",
        "width": 350,
        "height": 471,
        "alt": {
            "ar": "بطاقة رفيق الدراسة تعرض سؤالًا وشرحًا وسؤال متابعة",
            "en": "A Study Companion card with a question, explanation and follow-up",
        },
    },
    "plan": {
        "src": "/public-site/screenshots/plan.webp",
        "width": 820,
        "height": 1180,
        "alt": {
            "ar": "جدول أسبوعي في الخطة الدراسية مع جلسة قراءة مجدولة",
            "en": "The weekly Study Plan shows a scheduled reading session",
        },
    },
    "challenges": {
        "src": "/public-site/screenshots/challenges.webp",
        "width": 1440,
        "height": 1016,
        "alt": {
            "ar": "شاشة الترتيب تعرض نقاطًا ومراكز تجريبية",
            "en": "The Rankings screen shows demo scores and positions",
        },
    },
}
PRIMARY = ("features", "learn", "how-it-works", "pricing", "universities")
FEATURE_GROUPS = {
    "features": (
        "active",
        "customize",
        "pomodoro",
        "questions",
        "written",
        "review",
        "weekly-recall",
        "xp",
    ),
    "study-tools": (
        "reader",
        "annotations",
        "editions",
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


# Owner-provided public professional identity and profile URL. No fabricated portraits.
FOUNDER_NAMES = {"ar": "رامي وائل أحمد حمد", "en": "Rami Wael Ahmed Hamad"}
FOUNDER_ROLES = {"ar": "مؤسس ومطوّر Lock-in", "en": "Founder & Developer of Lock-in"}
FOUNDER_LINKEDIN = "https://www.linkedin.com/in/rami-hamad-0672b93a0"


def page_path(key: str, language: str = "ar") -> str:
    prefix = "/en" if language == "en" else ""
    if key in {"home", "card"}:
        return f"{prefix}/home/"
    if key.startswith("tool-"):
        return f"{prefix}/study-tools/{key[5:]}/"
    if key.startswith("learn-"):
        return f"{prefix}/learn/{key[6:]}/"
    return f"{prefix}/{key}/"


# Stable public feature names. Release numbers remain valid in release notes.
# Do not alter study quantities, decimal values, or unrelated article citations.
_PUBLIC_FEATURE_SUFFIX = re.compile(
    r"(?P<name>Study Plan|Written Questions|Written Exams|Written sheet exams|"
    r"Lock-in Intelligence|Free Access|Reading Mode|Learn from Others|"
    r"Financial System|Admin Panel|Lock-in Mode|Study Companion|Active Study|"
    r"النظام المالي|لوحة الإدارة|رفيق الدراسة|الدراسة النشطة|"
    r"الخطة الدراسية|الأسئلة الكتابية|امتحانات الشيتات الكتابية|"
    r"الكتابي|الخطة|وضع القراءة|الوصول المجاني)\s+"
    r"(?:[vV]?[0-9]+(?:\.[0-9]+)+|P[12](?:\s*/\s*P[12])?)\b",
    re.IGNORECASE,
)


def public_feature_text(value: str) -> str:
    return _PUBLIC_FEATURE_SUFFIX.sub(r"\g<name>", value)


def public_page_copy(key: str, page: dict[str, Any]) -> dict[str, Any]:
    if key == "updates":
        return page
    result = dict(page)
    for field in ("label", "heading", "title", "description", "lead"):
        if isinstance(result.get(field), str):
            result[field] = public_feature_text(result[field])
    if "blocks" in result:
        result["blocks"] = [
            {
                **block,
                "heading": public_feature_text(block["heading"]),
                "text": public_feature_text(block["text"]),
            }
            for block in result["blocks"]
        ]
    return result
