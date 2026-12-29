"""Controlled management command to inspect and recover eligible pending Written Exam sessions."""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

from django.core.management.base import BaseCommand, CommandError, CommandParser

from apps.accounts.models import User
from apps.questions.written_exam_recovery import recover_pending_sessions


def _parse_uuid(raw: str, *, flag: str) -> UUID:
    try:
        return UUID(raw)
    except ValueError as error:
        raise CommandError(f"Invalid UUID for {flag}: {raw}") from error


class Command(BaseCommand):
    help = (
        "Inspect or requeue eligible pending/failed Written Exam sessions with existing AI "
        "consent. Runs in dry-run mode unless --apply is explicitly passed."
    )

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Preview eligible and skipped sessions without modifying the database (default).",
        )
        parser.add_argument(
            "--apply",
            action="store_true",
            help="Requeue eligible sessions in atomic transactions with audit logging.",
        )
        parser.add_argument(
            "--session-id",
            action="append",
            dest="session_ids",
            default=[],
            help="Explicit WrittenExamSession UUID to inspect/recover (repeatable).",
        )
        parser.add_argument(
            "--exam-id",
            default="",
            help="Optional WrittenExam UUID filter.",
        )
        parser.add_argument(
            "--failure",
            default="",
            help="Optional failure code filter (for example: invalid_json).",
        )
        parser.add_argument(
            "--all-eligible",
            action="store_true",
            help="Required with --apply when recovering across sessions without --session-id.",
        )
        parser.add_argument(
            "--limit",
            type=int,
            default=50,
            help="Maximum number of candidate sessions to inspect (1-500, default: 50).",
        )
        parser.add_argument(
            "--reason",
            default="Written exam AI grading recovery",
            help="Audit log reason for recovery.",
        )
        parser.add_argument(
            "--actor-email",
            default="",
            help="Optional administrator email recorded as audit actor.",
        )
        parser.add_argument(
            "--json",
            action="store_true",
            dest="as_json",
            help="Emit machine-readable JSON summary.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        del args
        apply_changes = bool(options["apply"])
        explicit_dry_run = bool(options["dry_run"])
        if apply_changes and explicit_dry_run:
            raise CommandError("Choose either --dry-run or --apply, not both.")
        dry_run = not apply_changes

        limit = int(options["limit"])
        if not 1 <= limit <= 500:
            raise CommandError("--limit must be between 1 and 500.")

        raw_session_ids = list(options["session_ids"] or [])
        session_ids = [_parse_uuid(str(item), flag="--session-id") for item in raw_session_ids]
        raw_exam_id = str(options["exam_id"] or "").strip()
        exam_id = _parse_uuid(raw_exam_id, flag="--exam-id") if raw_exam_id else None
        failure_filter = str(options["failure"] or "").strip()
        all_eligible = bool(options["all_eligible"])

        if apply_changes and not session_ids and not all_eligible:
            raise CommandError(
                "Refusing broad --apply without explicit selection. Pass --session-id <UUID> "
                "or confirm with --all-eligible."
            )

        actor: User | None = None
        actor_email = str(options["actor_email"] or "").strip()
        if actor_email:
            from django.db.models import Q

            from apps.accounts.roles import Role

            actor = (
                User.objects.filter(email__iexact=actor_email, is_active=True)
                .filter(
                    Q(is_staff=True)
                    | Q(is_superuser=True)
                    | Q(groups__name=Role.ADMINISTRATOR.value)
                )
                .distinct()
                .first()
            )
            if actor is None:
                raise CommandError(
                    f"No active administrator actor found for --actor-email={actor_email}."
                )

        reason = str(options["reason"] or "").strip()
        if not reason:
            raise CommandError("--reason must not be empty.")

        report = recover_pending_sessions(
            session_ids=session_ids or None,
            exam_id=exam_id,
            failure_filter=failure_filter,
            limit=limit,
            dry_run=dry_run,
            actor=actor,
            reason=reason,
            source="management_command",
        )
        payload = report.as_dict()
        if options["as_json"]:
            self.stdout.write(json.dumps(payload, sort_keys=True))
            return

        mode = "DRY-RUN" if dry_run else "APPLIED"
        self.stdout.write(
            f"[{mode}] feature_enabled={payload['feature_enabled']} "
            f"ai_available={payload['ai_available']} "
            f"budget_exhausted={payload['budget_exhausted']}"
        )
        self.stdout.write(
            f"Inspected={payload['inspected']} eligible={payload['eligible_count']} "
            f"recovered={payload['recovered_count']} skipped={payload['skipped_count']}"
        )
        for row in payload["recovered" if not dry_run else "eligible"]:
            label = "RECOVERED" if not dry_run else "ELIGIBLE"
            self.stdout.write(
                f"  {label} session={row['session_id']} "
                f"status={row['previous_status']} failure={row['previous_failure']}"
            )
        for row in payload["skipped"]:
            self.stdout.write(
                f"  SKIPPED   session={row['session_id']} "
                f"status={row['status']} failure={row['failure']} reason={row['reason']}"
            )
