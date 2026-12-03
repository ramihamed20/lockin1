from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from contextlib import suppress
from itertools import islice
from typing import Any, Protocol, TypeVar
from uuid import UUID
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError
from django.core.paginator import Paginator
from django.db.models import Model, QuerySet
from django.utils.crypto import salted_hmac

from apps.content.models import CatalogDocument, CatalogSubject

from .catalog import (
    bulletins_for,
    deliverable_documents,
    listed_cohorts,
    published_documents,
    subjects_for,
)
from .models import BotCohort, Bulletin, ChatPreference, syllabus_entries
from .screens import HOME, Button, Screen, action, heading, link, note, progress, text
from .telegram import TelegramError

T = TypeVar("T")
PAGE_SIZE = 8
BULLETIN_LABELS: dict[str, str] = {
    Bulletin.Kind.UPDATE: "📰 إعلانات Lock-in",
    Bulletin.Kind.TIP: "💡 نصائح المراجعة",
    Bulletin.Kind.ROADMAP: "🚀 القادم في Lock-in",
}


class ContentBot:
    def __init__(self, app_url: str):
        self.catalog_url = f"{app_url.rstrip('/')}/materials/catalog"

    def screen(self, chat_id: int, callback: str = "home") -> Screen:
        chat_key = salted_hmac(
            "lockin.telegram_content.chat", str(chat_id), algorithm="sha256"
        ).hexdigest()
        cohort = listed_cohorts().filter(chatpreference__chat_key=chat_key).first()
        name, _, argument = callback.partition(":")
        key, _, page_number = argument.partition(":")
        page = int(page_number) if page_number.isascii() and page_number.isdigit() else 1

        if name == "universities":
            return self.universities(page)
        if name == "university":
            university = self.find_cohort(key)
            return self.cohorts(university.university, page) if university else self.universities(1)
        if name == "cohort":
            selected = self.find_cohort(key)
            if selected is None:
                return self.universities(1)
            ChatPreference.objects.update_or_create(
                chat_key=chat_key, defaults={"cohort": selected}
            )
            return self.subjects(selected, 1)
        if name == "subjects":
            return self.subjects(cohort, page) if cohort else self.universities(1)
        if name in {"subject", "published", "remaining"} and cohort:
            try:
                subject_id = UUID(key)
            except ValueError:
                return self.subjects(cohort, 1)
            subject = subjects_for(cohort).filter(pk=subject_id).select_related("syllabus").first()
            return self.subject(subject, name, page) if subject else self.subjects(cohort, 1)
        if name == "updates":
            return self.updates(cohort)
        if name == "bulletins" and key in BULLETIN_LABELS:
            return self.bulletins(key, cohort, page)
        if name == "post" and key in BULLETIN_LABELS:
            return self.post(key, page, cohort)
        if name == "reset":
            ChatPreference.objects.filter(pk=chat_key).delete()
            return self.home(None)
        return self.home(cohort)

    @staticmethod
    def find_cohort(value: str) -> BotCohort | None:
        if not value.isascii() or not value.isdigit() or len(value) > 18:
            return None
        return listed_cohorts().filter(pk=int(value)).first()

    @staticmethod
    def cohort_label(cohort: BotCohort) -> str:
        group = cohort.cohort
        program = group.program.name_ar or group.program.name_en
        return f"{program} · {group.name_ar or group.name_en}"

    def cohort_summary(self, cohort: BotCohort) -> str:
        university = heading(cohort.university)
        label = text(self.cohort_label(cohort))
        return f"<blockquote>🎓 {university}\n{label}</blockquote>"

    def home(self, cohort: BotCohort | None) -> Screen:
        summary = (
            self.cohort_summary(cohort)
            if cohort
            else "اختار جامعتك ودفعتك باش تشوف موادك والشيتات النازلة."
        )
        primary = "📚 موادي" if cohort else "🎓 اختار جامعتك"
        rows = [
            [action(primary, "subjects::1", style="primary")],
            [
                action("🔔 التحديثات والنصائح", "updates"),
                action("🚀 القادم", "bulletins:roadmap:1"),
            ],
        ]
        if cohort:
            rows.append([action("⚙ تغيير الجامعة أو الدفعة", "universities::1")])
        return Screen(f"{heading('🔒 بوت محتوى Lock-in')}\n\n{summary}", rows)

    def universities(self, page: int) -> Screen:
        representatives: dict[str, BotCohort] = {}
        for cohort in listed_cohorts():
            representatives.setdefault(cohort.university, cohort)
        title = heading("🎓 الجامعات")
        title += "\n\n" + ("اختار جامعتك." if representatives else "دليل الجامعات قيد التجهيز.")
        return self.paged(
            title,
            list(representatives.items()),
            page,
            lambda item: [action(item[0], f"university:{item[1].pk}:1")],
            "universities:",
            action(HOME, "home"),
        )

    def cohorts(self, university: str, page: int) -> Screen:
        cohorts = list(listed_cohorts().filter(university=university))
        if not cohorts:
            return self.universities(1)
        return self.paged(
            f"{heading('🎓 ' + university)}\n\nاختار تخصصك وسنتك أو دفعتك.",
            cohorts,
            page,
            lambda cohort: [action(self.cohort_label(cohort), f"cohort:{cohort.pk}")],
            f"university:{cohorts[0].pk}",
            action("‹ الجامعات", "universities::1"),
        )

    def subjects(self, cohort: BotCohort, page: int) -> Screen:
        subjects = subjects_for(cohort)
        summary = f"{heading('📚 موادي')}\n\n{self.cohort_summary(cohort)}"
        if not subjects.exists():
            summary += "\n\nقائمة المواد قيد التجهيز."
        return self.paged(
            summary,
            subjects,
            page,
            lambda subject: [action(f"📘 {subject.title}", f"subject:{subject.pk.hex}")],
            "subjects:",
            action(HOME, "home"),
        )

    def sheet_link(self, document: CatalogDocument) -> Button:
        url = f"{self.catalog_url}/{document.material_slug}/sheets/{document.sheet_slug}"
        return link(f"{document.version.title} ↗", url)

    def subject(self, subject: CatalogSubject, view: str, page: int) -> Screen:
        documents = list(
            deliverable_documents(
                published_documents([subject]).order_by(
                    "version__learning_object__position", "sheet_slug", "id"
                )
            )
        )
        subject_key = subject.pk.hex
        back = action("‹ المادة", f"subject:{subject_key}")
        title = heading(f"📘 {subject.title}")
        if view == "published":
            count = heading(f"✅ الشيتات النازلة · {len(documents)}")
            summary = count if documents else "ما فيش شيتات نازلة توا."
            return self.paged(
                f"{title}\n\n{summary}",
                documents,
                page,
                lambda item: [self.sheet_link(item)],
                f"published:{subject_key}",
                back,
            )

        plan = getattr(subject, "syllabus", None)
        expected: dict[str, str] = {}
        if plan and plan.is_confirmed:
            with suppress(ValidationError):
                expected = syllabus_entries(plan.expected_sheets)
        published = {document.sheet_slug for document in documents}
        remaining = [name for alias, name in expected.items() if alias not in published]
        if view == "remaining" and expected:
            return self.remaining(title, remaining, subject_key, page, back)

        return self.subject_overview(subject, title, len(documents), len(expected), len(remaining))

    def subject_overview(
        self, subject: CatalogSubject, title: str, available: int, total: int, remaining: int
    ) -> Screen:
        key = subject.pk.hex
        rows = [[action("✅ الشيتات النازلة", f"published:{key}:1", style="primary")]]
        if total:
            completed = total - remaining
            status = (
                f"{heading(f'{completed} من {total} شيت منشور')}\n"
                f"{progress(completed, total)}\n"
                + (
                    f"باقي {remaining} من القائمة المعتمدة."
                    if remaining
                    else "المنهج المعتمد مكتمل."
                )
            )
            if available != completed:
                status += f"\nعدد الشيتات المتاحة في المادة بالكامل: {available}."
            rows.append(
                [
                    action("⏳ شن باقي؟", f"remaining:{key}:1")
                    if remaining
                    else action("✓ المنهج مكتمل", f"remaining:{key}:1", style="success")
                ]
            )
        else:
            status = f"{heading(f'{available} شيت نازل')}\nقائمة المنهج قيد الاعتماد."
        rows.extend(
            [
                [link("افتح المادة في Lock-in ↗", f"{self.catalog_url}/{subject.material_slug}")],
                [action("‹ موادي", "subjects::1")],
            ]
        )
        return Screen(f"{title}\n\n<blockquote>{status}</blockquote>", rows)

    def remaining(
        self, title: str, remaining: list[str], key: str, page: int, back: Button
    ) -> Screen:
        if not remaining:
            return Screen(f"{title}\n\n{heading('✅ كل شيتات القائمة المعتمدة نازلة.')}", [[back]])
        current = Paginator(remaining, PAGE_SIZE).get_page(page)
        names = "\n".join(f"• {text(name)}" for name in current.object_list)
        overview = heading(f"⏳ الشيتات الباقية · {len(remaining)}")
        summary = f"{title}\n\n{overview}\n\n{names}"
        return self.paged(summary, remaining, page, None, f"remaining:{key}", back)

    def updates(self, cohort: BotCohort | None) -> Screen:
        rows: list[list[Button]] = []
        description = "اختار دفعتك باش تشوف أحدث الشيتات الخاصة بيها."
        if cohort:
            sheets = published_documents(list(subjects_for(cohort))).order_by(
                "-version__learning_object__published_at", "-version__created_at", "id"
            )
            rows.extend(
                [self.sheet_link(item)] for item in islice(deliverable_documents(sheets), 6)
            )
            description = "🆕 آخر الشيتات النازلة لدفعتك" if rows else "ما فيش شيتات نازلة توا."
        rows.extend(
            [
                [
                    action("📰 الإعلانات", "bulletins:update:1"),
                    action("💡 نصائح المراجعة", "bulletins:tip:1"),
                ],
                [action(HOME, "home")],
            ]
        )
        return Screen(f"{heading('🔔 التحديثات والنصائح')}\n\n{description}", rows)

    def bulletins(self, kind: str, cohort: BotCohort | None, page: int) -> Screen:
        posts = bulletins_for(kind, cohort).only("title")
        title = heading(BULLETIN_LABELS[kind])
        back = (
            action(HOME, "home")
            if kind == Bulletin.Kind.ROADMAP
            else action("‹ التحديثات", "updates")
        )
        if not posts.exists():
            fallback = "توا ما فيش منشورات هنا."
            if kind == Bulletin.Kind.TIP:
                fallback = (
                    "بعد ما تقرا صفحة، سكّر الشيت وحاول تشرح أهم فكرة من ذاكرتك.\n\n"
                    "راجع الأسئلة اللي غلطت فيها بكرة، وحاول تجاوب قبل ما تشوف الحل."
                )
            return Screen(f"{title}\n\n{fallback}", [[back]])
        return self.paged(
            title,
            posts,
            page,
            lambda post: [action(post.title, f"post:{kind}:{post.pk}")],
            f"bulletins:{kind}",
            back,
        )

    def post(self, kind: str, pk: int, cohort: BotCohort | None) -> Screen:
        post = bulletins_for(kind, cohort).filter(pk=pk).first()
        if post is None or post.published_at is None:
            return self.bulletins(kind, cohort, 1)
        published = post.published_at.astimezone(ZoneInfo("Africa/Tripoli")).strftime("%d/%m/%Y")
        title = heading(post.title)
        category = note(f"{BULLETIN_LABELS[kind]} · {published}")
        message = f"{title}\n{category}\n\n{text(post.body[:2800])}"
        if post.target_date:
            message += (
                f"\n\n<blockquote>📅 الموعد المؤكّد · {post.target_date:%d/%m/%Y}</blockquote>"
            )
        return Screen(message, [[action("‹ رجوع", f"bulletins:{kind}:1")]])

    @staticmethod
    def paged(
        title: str,
        entries: Sequence[T] | QuerySet[Model, T],
        page: int,
        make_row: Callable[[T], list[Button]] | None,
        callback: str,
        back: Button,
    ) -> Screen:
        current = Paginator(entries, PAGE_SIZE).get_page(page)
        rows = [make_row(item) for item in current.object_list] if make_row else []
        navigation: list[Button] = []
        if current.has_previous():
            navigation.append(action("‹ السابق", f"{callback}:{current.previous_page_number()}"))
        if current.has_next():
            navigation.append(action("التالي ›", f"{callback}:{current.next_page_number()}"))
        if navigation:
            rows.append(navigation)
            title += f"\n\n{note(f'صفحة {current.number} من {current.paginator.num_pages}')}"
        rows.append([back])
        return Screen(title, rows)


class BotAPI(Protocol):
    def call(self, method: str, payload: Mapping[str, Any]) -> Any: ...


def handle_update(api: BotAPI, bot: ContentBot, update: Mapping[str, Any]) -> None:
    if callback := update.get("callback_query"):
        message = callback.get("message") or {}
        chat = message.get("chat") or {}
        data = callback.get("data")
        if chat.get("type") != "private" or not isinstance(data, str):
            return
        if not data.isascii() or len(data) > 64:
            return
        try:
            api.call("answerCallbackQuery", {"callback_query_id": callback["id"]})
        except TelegramError as error:
            if error.code != 400:
                raise
        screen = bot.screen(chat["id"], data)
        api.call(
            "editMessageText",
            {**screen.payload(chat["id"]), "message_id": message["message_id"]},
        )
        return

    message = update.get("message") or {}
    chat = message.get("chat") or {}
    if chat.get("type") != "private":
        return
    command = (message.get("text") or "").split(maxsplit=1)
    if not command:
        return
    name = command[0].partition("@")[0]
    if name in {"/start", "/menu", "/reset"}:
        callback_data = "reset" if name == "/reset" else "home"
        api.call("sendMessage", bot.screen(chat["id"], callback_data).payload(chat["id"]))
