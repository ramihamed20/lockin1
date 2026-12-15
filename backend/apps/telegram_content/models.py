from django.core.exceptions import ValidationError
from django.core.validators import validate_slug
from django.db import models


class BotCohort(models.Model):
    cohort = models.OneToOneField("education.StudentCohort", on_delete=models.CASCADE)
    university = models.CharField(max_length=120)
    is_listed = models.BooleanField(
        default=False,
        help_text="Share this cohort's published catalog titles in the Telegram bot.",
    )

    def __str__(self) -> str:
        return f"{self.university} · {self.cohort}"


def syllabus_entries(value: str) -> dict[str, str]:
    entries: dict[str, str] = {}
    for line in value.splitlines():
        if not line.strip():
            continue
        alias, separator, title = line.partition("|")
        alias, title = alias.strip(), title.strip()
        if not separator or not title or len(title) > 220 or len(alias) > 120:
            raise ValidationError("Enter each sheet as: catalog-slug | sheet title.")
        validate_slug(alias)
        if alias in entries:
            raise ValidationError(f"Duplicate sheet alias: {alias}")
        entries[alias] = title
        if len(entries) > 300:
            raise ValidationError("Enter up to 300 sheets per subject.")
    return entries


def validate_syllabus(value: str) -> None:
    syllabus_entries(value)


class Syllabus(models.Model):
    subject = models.OneToOneField("content.CatalogSubject", on_delete=models.CASCADE)
    expected_sheets = models.TextField(
        validators=[validate_syllabus],
        help_text="One university-edition alias and approved title per line: alias | title.",
    )
    is_confirmed = models.BooleanField(
        default=False, help_text="Publish this approved syllabus in the Telegram bot."
    )

    class Meta:
        verbose_name_plural = "syllabuses"

    def __str__(self) -> str:
        return str(self.subject)


class Bulletin(models.Model):
    class Kind(models.TextChoices):
        UPDATE = "update", "Update"
        TIP = "tip", "Study tip"
        ROADMAP = "roadmap", "Coming soon"

    kind = models.CharField(max_length=12, choices=Kind.choices)
    title = models.CharField(max_length=120)
    body = models.TextField(max_length=2800)
    cohort = models.ForeignKey(BotCohort, on_delete=models.CASCADE, null=True, blank=True)
    published_at = models.DateTimeField(null=True, blank=True, help_text="Leave empty for a draft.")
    target_date = models.DateField(
        null=True, blank=True, help_text="Optional confirmed date for a roadmap entry."
    )

    class Meta:
        ordering = ("-published_at", "-id")

    def __str__(self) -> str:
        return self.title

    def clean(self) -> None:
        super().clean()
        if self.target_date and self.kind != self.Kind.ROADMAP:
            raise ValidationError({"target_date": "Use a target date for roadmap entries only."})


class ChatPreference(models.Model):
    chat_key = models.CharField(max_length=64, primary_key=True, editable=False)
    cohort = models.ForeignKey(BotCohort, on_delete=models.CASCADE)

    def __str__(self) -> str:
        return f"Preference for {self.cohort}"
