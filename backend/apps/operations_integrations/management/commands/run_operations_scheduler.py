import logging
import signal
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from threading import Event
from time import monotonic
from typing import Any

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandParser
from django.utils import timezone

from apps.operations_integrations.services import (
    claim_scheduled_job,
    finish_scheduled_job,
)
from platform_core.observability import providers

logger = logging.getLogger("lockin.jobs")


@dataclass(frozen=True)
class JobSpec:
    code: str
    command: str
    interval_setting: str
    default_interval_seconds: int
    options: Callable[[], dict[str, Any]]
    min_interval_seconds: int = 60
    lease_seconds: int | None = None


def _no_options() -> dict[str, Any]:
    return {}


def _yesterday_options() -> dict[str, str]:
    yesterday = timezone.localdate() - timedelta(days=1)
    value = yesterday.isoformat()
    return {"date_from": value, "date_to": value}


def _motivation_window_options() -> dict[str, int]:
    return {"since_days": 7}


# Jobs run one after another in a single loop, so a job's position is a delay
# for everything behind it. Account email goes first: a verification code is
# only good for ten minutes and the reader is waiting on the screen for it,
# while every other job here is background work that can start a little later.
# The bounded Intelligence Fast Outbox Lane runs immediately second (capped to
# 3.5s per tick) so learning events project promptly without ever starving email.
JOBS = (
    JobSpec(
        "account_email_delivery",
        "dispatch_account_emails",
        "ACCOUNT_EMAIL_DELIVERY_INTERVAL_SECONDS",
        10,
        _no_options,
        min_interval_seconds=5,
        lease_seconds=120,
    ),
    JobSpec(
        "intelligence_outbox_fast",
        "process_intelligence_outbox",
        "INTELLIGENCE_OUTBOX_FAST_INTERVAL_SECONDS",
        10,
        lambda: {"batch_size": 250, "max_seconds": 3.5, "max_batches": 4, "max_per_user": 25},
        min_interval_seconds=5,
        lease_seconds=60,
    ),
    JobSpec(
        "intelligence_suppression_sync",
        "apply_privacy_suppression_ledger",
        "INTELLIGENCE_SUPPRESSION_SYNC_INTERVAL_SECONDS",
        60,
        lambda: {"reconcile_auto": True, "fail_closed": True},
        min_interval_seconds=15,
        lease_seconds=120,
    ),
    JobSpec(
        "intelligence_decisions",
        "process_intelligence_decisions",
        "INTELLIGENCE_DECISIONS_INTERVAL_SECONDS",
        30,
        lambda: {"batch_size": 50, "max_seconds": 2.5},
        min_interval_seconds=15,
        lease_seconds=60,
    ),
    JobSpec(
        "libyana_verified_settlement",
        "reconcile_libyana_settlements",
        "LIBYANA_SETTLEMENT_INTERVAL_SECONDS",
        30,
        _no_options,
        min_interval_seconds=15,
        lease_seconds=120,
    ),
    JobSpec(
        "lock_in_expiry",
        "settle_lock_in_sessions",
        "LOCKIN_EXPIRY_INTERVAL_SECONDS",
        60,
        _no_options,
        lease_seconds=180,
    ),
    JobSpec(
        "biweekly_reports",
        "close_biweekly_reports",
        "BIWEEKLY_REPORT_INTERVAL_SECONDS",
        3600,
        _no_options,
        lease_seconds=900,
    ),
    JobSpec(
        "notification_campaigns",
        "dispatch_due_notification_campaigns",
        "NOTIFICATION_SCHEDULER_INTERVAL_SECONDS",
        60,
        _no_options,
        lease_seconds=600,
    ),
    JobSpec(
        "study_reminders",
        "dispatch_study_reminders",
        "STUDY_REMINDER_INTERVAL_SECONDS",
        60,
        _no_options,
        lease_seconds=300,
    ),
    JobSpec(
        "web_push_delivery",
        "dispatch_web_push",
        "WEB_PUSH_INTERVAL_SECONDS",
        60,
        _no_options,
        lease_seconds=300,
    ),
    JobSpec(
        "mobile_push_delivery",
        "dispatch_mobile_push",
        "FCM_PUSH_INTERVAL_SECONDS",
        60,
        _no_options,
        lease_seconds=300,
    ),
    JobSpec(
        "subscription_lifecycle",
        "process_subscription_lifecycle",
        "SUBSCRIPTION_SCHEDULER_INTERVAL_SECONDS",
        900,
        _no_options,
        lease_seconds=600,
    ),
    JobSpec(
        "operational_cleanup",
        "cleanup_operational_data",
        "OPERATIONAL_CLEANUP_INTERVAL_SECONDS",
        3600,
        _no_options,
        lease_seconds=900,
    ),
    JobSpec(
        "commerce_reconciliation",
        "reconcile_commerce",
        "COMMERCE_RECONCILIATION_INTERVAL_SECONDS",
        21600,
        _no_options,
        lease_seconds=900,
    ),
    JobSpec(
        "analytics_projection",
        "rebuild_operational_analytics",
        "ANALYTICS_REBUILD_INTERVAL_SECONDS",
        86400,
        _yesterday_options,
        lease_seconds=1200,
    ),
    JobSpec(
        "motivation_projection",
        "rebuild_motivation",
        "MOTIVATION_REBUILD_INTERVAL_SECONDS",
        86400,
        _motivation_window_options,
        lease_seconds=1200,
    ),
    JobSpec(
        "study_plan_replan_tick",
        "run_study_plan_v3_tick",
        "STUDY_PLAN_REPLAN_TICK_INTERVAL_SECONDS",
        300,
        lambda: {"batch_size": 25, "max_seconds": 20.0},
        lease_seconds=180,
    ),
    JobSpec(
        "study_plan_ai_tick",
        "run_study_plan_ai_tick",
        "STUDY_PLAN_AI_TICK_INTERVAL_SECONDS",
        600,
        lambda: {"batch_size": 15, "max_seconds": 20.0},
        lease_seconds=180,
    ),
    JobSpec(
        "written_exams",
        "grade_written_exams",
        "WRITTEN_EXAM_INTERVAL_SECONDS",
        15,
        _no_options,
        5,
        lease_seconds=120,
    ),
)


class Command(BaseCommand):
    help = "Run durable, multi-instance-safe operational schedules."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--once", action="store_true")
        parser.add_argument(
            "--only",
            help="Single job code or comma-separated list of job codes to run.",
        )

    def handle(self, *args: object, **options: object) -> None:
        del args
        valid_codes = {job.code for job in JOBS}
        only_raw = str(options.get("only") or "").strip()
        only_codes: set[str] = set()
        if only_raw:
            only_codes = {code.strip() for code in only_raw.split(",") if code.strip()}
            invalid = only_codes - valid_codes
            if invalid:
                from django.core.management.base import CommandError

                raise CommandError(
                    f"Invalid --only job code(s): {', '.join(sorted(invalid))}. "
                    f"Valid: {', '.join(sorted(valid_codes))}."
                )
        stopped = Event()

        def stop(*args: object) -> None:
            del args
            stopped.set()

        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        poll_seconds = max(5, int(getattr(settings, "OPERATIONS_SCHEDULER_POLL_SECONDS", 15)))
        default_lease_seconds = max(
            300, int(getattr(settings, "OPERATIONS_JOB_LEASE_SECONDS", 7200))
        )
        run_once = bool(options["once"])
        self.stdout.write(f"Operations scheduler polling every {poll_seconds} seconds.")

        from django.db import close_old_connections

        next_check_at: dict[str, float] = {}
        max_local_skip_seconds = 300.0

        while not stopped.is_set():
            if not run_once:
                close_old_connections()
            tick_now = monotonic()
            for job in JOBS:
                if stopped.is_set():
                    break
                if only_codes and job.code not in only_codes:
                    continue
                if job.code == "written_exams" and not settings.WRITTEN_EXAMS_ENABLED:
                    continue
                if job.code == "libyana_verified_settlement" and not getattr(
                    settings, "WALLET_PRODUCTION_LIBYANA_FUNDING_ENABLED", False
                ):
                    continue
                if not run_once and tick_now < next_check_at.get(job.code, 0.0):
                    continue
                interval = int(
                    getattr(settings, job.interval_setting, job.default_interval_seconds)
                )
                effective_lease = (
                    min(default_lease_seconds, max(60, job.lease_seconds))
                    if job.lease_seconds is not None
                    else default_lease_seconds
                )
                claim = claim_scheduled_job(
                    code=job.code,
                    interval_seconds=interval,
                    lease_seconds=effective_lease,
                    minimum_interval_seconds=job.min_interval_seconds,
                )
                if claim is None:
                    if not run_once:
                        next_check_at[job.code] = monotonic() + min(
                            float(max(interval, job.min_interval_seconds)),
                            max_local_skip_seconds,
                        )
                    continue
                started = monotonic()
                if not run_once:
                    next_check_at[job.code] = started + min(
                        float(max(interval, job.min_interval_seconds)),
                        max_local_skip_seconds,
                    )
                attributes = {"job": job.code}
                try:
                    call_command(job.command, **job.options())
                except Exception as error:  # noqa: BLE001 - isolate scheduled jobs
                    duration_ms = round((monotonic() - started) * 1000)
                    error_code = type(error).__name__
                    finish_scheduled_job(
                        claim=claim,
                        succeeded=False,
                        duration_ms=duration_ms,
                        error_code=error_code,
                    )
                    providers.metric_sink.increment("operations.job.failed", attributes=attributes)
                    providers.error_reporter.capture_exception(error, context={"job": job.code})
                    logger.exception("Scheduled job failed", extra={"job": job.code})
                else:
                    duration_ms = round((monotonic() - started) * 1000)
                    finish_scheduled_job(
                        claim=claim,
                        succeeded=True,
                        duration_ms=duration_ms,
                    )
                    providers.metric_sink.increment(
                        "operations.job.succeeded", attributes=attributes
                    )
                    providers.metric_sink.observe(
                        "operations.job.duration_ms",
                        value=float(duration_ms),
                        attributes=attributes,
                    )
                finally:
                    if not run_once:
                        close_old_connections()
            if run_once:
                return
            stopped.wait(poll_seconds)
