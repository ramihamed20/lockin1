from datetime import UTC, datetime

from django.core.management.base import BaseCommand, CommandParser
from django.utils import timezone

from apps.accounts.models import User

from ...models import BiweeklySnapshot
from ...services import create_snapshot, most_recent_closed


class Command(BaseCommand):
    help = (
        "Freeze each account's latest closed 14-day reports. "
        "--as-of permits an explicit historical backfill."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--as-of", type=str, help="UTC instant, e.g. 2026-10-13T00:00:00+00:00")
        parser.add_argument("--user-id", type=str)

    def handle(self, *args: object, **options: object) -> None:
        del args
        now = (
            datetime.fromisoformat(str(options["as_of"]))
            if options.get("as_of")
            else timezone.now()
        )
        if now.tzinfo is None:
            raise ValueError("--as-of must include a timezone offset.")
        if now > timezone.now():
            raise ValueError("--as-of cannot be in the future.")
        users = User.objects.order_by("id")
        if options.get("user_id"):
            users = users.filter(id=str(options["user_id"]))
        created = 0
        existing = 0
        chunk: list[User] = []
        report_types = tuple(BiweeklySnapshot.Type.values)

        def _flush(batch: list[User]) -> None:
            nonlocal created, existing
            pending: list[tuple[User, datetime, datetime]] = []
            for batch_user in batch:
                period = most_recent_closed(batch_user, now)
                if period is not None:
                    pending.append((batch_user, period[0], period[1]))
            if not pending:
                return
            existing_keys = set(
                BiweeklySnapshot.objects.filter(
                    user_id__in=[u.pk for u, _, _ in pending],
                    period_start__in={start for _, start, _ in pending},
                ).values_list("user_id", "report_type", "period_start")
            )
            for batch_user, start, end in pending:
                for report_type in report_types:
                    if (batch_user.pk, report_type, start) in existing_keys:
                        existing += 1
                        continue
                    if not options["dry_run"]:
                        create_snapshot(
                            user=batch_user, report_type=report_type, start=start, end=end
                        )
                    created += 1

        for user in users.iterator(chunk_size=250):
            chunk.append(user)
            if len(chunk) >= 250:
                _flush(chunk)
                chunk = []
        if chunk:
            _flush(chunk)
        mode = "would create" if options["dry_run"] else "created"
        self.stdout.write(
            f"As of {now.astimezone(UTC).isoformat()}: {mode} {created}, existing {existing}."
        )
