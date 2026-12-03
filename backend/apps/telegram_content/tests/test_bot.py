from datetime import date, timedelta

import pytest
from django.utils import timezone

from apps.accounts.models import User
from apps.content.editions import LOCKIN
from apps.content.models import (
    CatalogDocument,
    CatalogSubject,
    LearningObject,
    LearningObjectVersion,
)
from apps.education.models import AcademicProgram, EducationNode, StudentCohort
from apps.files.models import ManagedFile
from apps.telegram_content.bot import ContentBot, handle_update
from apps.telegram_content.models import BotCohort, Bulletin, ChatPreference, Syllabus
from apps.telegram_content.screens import progress
from apps.telegram_content.telegram import TelegramError

pytestmark = pytest.mark.django_db
SITE = "https://lockin.example"


@pytest.fixture
def cohort():
    program = AcademicProgram.objects.create(code="telegram-test-dentistry", name_ar="طب الأسنان")
    active = StudentCohort.objects.create(program=program, code="year-2", name_ar="السنة الثانية")
    return BotCohort.objects.create(cohort=active, university="جامعة طرابلس", is_listed=True)


def add_subject(cohort, slug, title=None):
    node = EducationNode.objects.create(
        kind=EducationNode.Kind.SUBJECT,
        title=title or slug,
        slug=slug,
        path=f"/telegram-test-{slug}/",
        status=EducationNode.Status.PUBLISHED,
        is_discoverable=True,
    )
    return CatalogSubject.objects.create(
        cohort=cohort.cohort, source_node=node, title=node.title, slug=slug, material_slug=slug
    )


def add_document(
    subject, slug, *, title=None, available_from=None, scan=ManagedFile.ScanStatus.CLEAN
):
    user, _ = User.objects.get_or_create(email="bot-fixture-author@example.com")
    file = ManagedFile.objects.create(
        owner=user,
        blob="private/fixture.pdf",
        kind=ManagedFile.Kind.PDF,
        size_bytes=100,
        scan_status=scan,
    )
    sheet = LearningObject.objects.create(owner=user)
    version = LearningObjectVersion.objects.create(
        learning_object=sheet,
        academic_node=subject.source_node,
        created_by=user,
        title=title or slug,
        version_number=1,
        content_type=LearningObjectVersion.ContentType.PDF,
        available_from=available_from,
    )
    sheet.current_version = version
    sheet.published_version = version
    sheet.workflow_status = LearningObject.WorkflowStatus.PUBLISHED
    sheet.published_at = timezone.now()
    sheet.save()
    return CatalogDocument.objects.create(
        material_slug=subject.material_slug, sheet_slug=slug, version=version, managed_file=file
    )


def test_home_highlights_primary_action_and_remembers_listed_cohort(cohort):
    hidden = StudentCohort.objects.create(program=cohort.cohort.program, code="year-3")
    hidden_bot = BotCohort.objects.create(cohort=hidden, university="Hidden university")
    subject = add_subject(cohort, "telegram-oral")
    bot = ContentBot(SITE)
    assert bot.screen(101).rows[0][0]["style"] == "primary"
    assert "Hidden university" not in str(bot.screen(101, f"cohort:{hidden_bot.pk}"))
    assert subject.title in str(bot.screen(101, f"cohort:{cohort.pk}"))
    home = ContentBot(SITE).screen(101)
    assert "<blockquote>" in home.text and cohort.university in home.text
    assert ChatPreference.objects.get().pk != "101"
    cohort.is_listed = False
    cohort.save(update_fields=("is_listed",))
    assert subject.title not in str(bot.screen(101, f"subject:{subject.pk.hex}"))


def test_progress_uses_confirmed_syllabus_and_available_documents(cohort):
    subject = add_subject(cohort, "telegram-oral", "Oral & Dental Histology")
    bot = ContentBot(SITE)
    bot.screen(101, f"cohort:{cohort.pk}")
    overview = f"subject:{subject.pk.hex}"
    assert "<code>" not in bot.screen(101, overview).text
    Syllabus.objects.create(
        subject=subject, expected_sheets="one | First\ntwo | Second <film>", is_confirmed=True
    )
    document = add_document(subject, "one")
    CatalogDocument.objects.create(
        material_slug=subject.material_slug,
        sheet_slug="one-lockin",
        edition=LOCKIN,
        version=document.version,
        managed_file=document.managed_file,
    )
    second = add_document(subject, "two", available_from=timezone.now() + timedelta(days=1))
    add_document(subject, "extra")
    add_document(subject, "quarantined", scan=ManagedFile.ScanStatus.QUARANTINED)
    view = bot.screen(101, overview)
    assert "1 من 2 شيت منشور" in view.text and "50%" in view.text
    assert "Oral &amp; Dental Histology" in view.text
    remaining = f"remaining:{subject.pk.hex}:1"
    assert "Second &lt;film&gt;" in bot.screen(101, remaining).text
    catalogs = str(bot.screen(101, f"published:{subject.pk.hex}:1"))
    assert f"{SITE}/materials/catalog/telegram-oral/sheets/one" in catalogs
    for hidden in ("one-lockin", "quarantined", "private/fixture.pdf"):
        assert hidden not in catalogs
    second.version.available_from = timezone.now() - timedelta(seconds=1)
    second.version.save(update_fields=("available_from",))
    view = bot.screen(101, overview)
    assert "100%" in view.text
    assert view.rows[1][0]["style"] == "success"
    assert "كل شيتات القائمة المعتمدة نازلة" in bot.screen(101, remaining).text
    assert "99%" in progress(299, 300)


def test_pagination_retains_remaining_sheet_status_and_navigation(cohort):
    subject = add_subject(cohort, "telegram-oral")
    expected = "\n".join(f"sheet-{index} | Sheet {index}" for index in range(1, 10))
    Syllabus.objects.create(subject=subject, expected_sheets=expected, is_confirmed=True)
    bot = ContentBot(SITE)
    bot.screen(101, f"cohort:{cohort.pk}")
    first = bot.screen(101, f"remaining:{subject.pk.hex}:1")
    assert "صفحة 1 من 2" in first.text and "Sheet 9" not in first.text
    second = bot.screen(101, first.rows[0][0]["callback_data"])
    assert "Sheet 9" in second.text and "صفحة 2 من 2" in second.text
    assert second.rows[-1][0]["callback_data"] == f"subject:{subject.pk.hex}"


def test_bulletin_escapes_html_and_shows_only_published_audience(cohort):
    now = timezone.now()
    post = Bulletin.objects.create(
        title="Plan <new>",
        body="One & two",
        cohort=cohort,
        published_at=now,
        kind=Bulletin.Kind.ROADMAP,
        target_date=date(2027, 1, 12),
    )
    Bulletin.objects.create(
        title="Future", published_at=now + timedelta(days=1), kind=Bulletin.Kind.ROADMAP
    )
    bot = ContentBot(SITE)
    callback = f"post:roadmap:{post.pk}"
    assert "Plan" not in bot.screen(101, callback).text
    bot.screen(101, f"cohort:{cohort.pk}")
    assert "Future" not in str(bot.screen(101, "bulletins:roadmap:1"))
    detail = bot.screen(101, callback)
    assert "<b>Plan &lt;new&gt;</b>" in detail.text
    assert "One &amp; two" in detail.text
    assert "<blockquote>📅 الموعد المؤكّد · 12/01/2027</blockquote>" in detail.text


def test_buttons_edit_same_private_message_with_telegram_html(cohort):
    class API:
        def __init__(self):
            self.calls = []

        def call(self, name, payload):
            self.calls.append((name, payload))
            if name == "answerCallbackQuery":
                raise TelegramError(400)

    api = API()
    bot = ContentBot(SITE)
    group = {"id": -101, "type": "group"}
    private = {"id": 101, "type": "private"}
    handle_update(api, bot, {"message": {"chat": group, "text": "/start"}})
    handle_update(api, bot, {"message": {"chat": private, "text": "/start"}})
    handle_update(
        api,
        bot,
        {
            "callback_query": {
                "id": "button",
                "data": f"cohort:{cohort.pk}",
                "message": {"message_id": 5, "chat": private},
            }
        },
    )
    assert [name for name, _ in api.calls] == [
        "sendMessage",
        "answerCallbackQuery",
        "editMessageText",
    ]
    assert api.calls[0][1]["parse_mode"] == "HTML"
    assert api.calls[-1][1]["parse_mode"] == "HTML"
    assert api.calls[-1][1]["message_id"] == 5
