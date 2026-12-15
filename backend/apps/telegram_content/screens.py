from dataclasses import dataclass
from html import escape
from typing import Literal

Button = dict[str, str]
ButtonStyle = Literal["primary", "success"]
HOME = "⌂ القائمة الرئيسية"


def text(value: str) -> str:
    return escape(value, quote=False)


def heading(value: str) -> str:
    return f"<b>{text(value)}</b>"


def note(value: str) -> str:
    return f"<i>{text(value)}</i>"


def action(label: str, data: str, *, style: ButtonStyle | None = None) -> Button:
    button = {"text": label[:64], "callback_data": data}
    if style:
        button["style"] = style
    return button


def link(label: str, url: str, *, style: ButtonStyle | None = None) -> Button:
    button = {"text": label[:64], "url": url}
    if style:
        button["style"] = style
    return button


def progress(published: int, total: int) -> str:
    slots = 10
    filled = published * slots // total
    segments = "■" * filled + "□" * (slots - filled)
    percent = published * 100 // total
    return f"\u2066<code>{segments}  {percent}%</code>\u2069"


@dataclass(frozen=True)
class Screen:
    text: str
    rows: list[list[Button]]

    def payload(self, chat_id: int) -> dict[str, object]:
        return {
            "chat_id": chat_id,
            "text": self.text,
            "parse_mode": "HTML",
            "link_preview_options": {"is_disabled": True},
            "reply_markup": {"inline_keyboard": self.rows},
        }
