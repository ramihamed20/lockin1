from time import monotonic

from django.conf import settings
from django.core.management.base import BaseCommand

from apps.questions.written_attempt_worker import grade_pending_written_attempts
from apps.questions.written_exam_worker import tick


class Command(BaseCommand):
    help = "Advance queued written exams and pending written attempts automatically."

    def handle(self, *args: object, **options: object) -> None:
        began = monotonic()
        steps = 0
        while steps < 8 and monotonic() - began < 2 and tick():
            steps += 1
        min_age = 0 if getattr(settings, "WRITTEN_PRACTICE_ASYNC_GRADING_ENABLED", False) else 90
        graded = grade_pending_written_attempts(limit=5, min_age_seconds=min_age)
        if steps or graded:
            self.stdout.write(
                f"Advanced {steps} written exam steps and {graded} written attempts."
            )
