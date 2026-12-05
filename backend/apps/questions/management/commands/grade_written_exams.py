from time import monotonic

from django.core.management.base import BaseCommand

from apps.questions.written_exam_worker import tick


class Command(BaseCommand):
    help = "Advance one queued written exam. The operations scheduler runs this automatically."

    def handle(self, *args: object, **options: object) -> None:
        began = monotonic()
        steps = 0
        while steps < 8 and monotonic() - began < 2 and tick():
            steps += 1
        if steps:
            self.stdout.write(f"Advanced {steps} written exam steps.")
