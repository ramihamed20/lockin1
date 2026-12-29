from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from django.db import transaction
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from apps.accounts.models import User
from apps.accounts.roles import is_subscription_exempt
from apps.subscriptions.models import Subscription
from platform_core.events import publish_after_commit

from .events import EntitlementGranted, EntitlementRevoked
from .free_access import free_access_ends_at
from .models import (
    EntitlementDefinition,
    EntitlementGrant,
    EntitlementGrantAudit,
    PlanEntitlementRule,
)
from .selectors import effective_grants_for_user
from .validation import validate_entitlement_code


@dataclass(frozen=True, slots=True)
class EntitlementDecision:
    code: str
    allowed: bool
    reason: str
    expires_at: datetime | None = None
    quantity_limit: int | None = None
    configuration: dict[str, object] | None = None


def _snapshot(grant: EntitlementGrant) -> dict[str, object]:
    return {
        "status": grant.status,
        "starts_at": grant.starts_at.isoformat(),
        "ends_at": grant.ends_at.isoformat() if grant.ends_at else None,
        "quantity_limit": grant.quantity_limit,
        "configuration": grant.configuration,
        "revision": grant.revision,
    }


@transaction.atomic
def sync_subscription_entitlements(*, subscription_id: UUID) -> list[EntitlementGrant]:
    subscription = (
        Subscription.objects.select_for_update(of=("self",))
        .select_related("account__primary_user", "plan_version")
        .get(id=subscription_id)
    )
    user = subscription.account.primary_user
    if user is None:
        return []
    allowed = subscription.status in (
        Subscription.Status.TRIALING,
        Subscription.Status.ACTIVE,
        Subscription.Status.GRACE,
    )
    subscription_start = (
        subscription.current_period_started_at
        or subscription.trial_started_at
        or subscription.started_at
        or subscription.created_at
    )
    # A paid segment may begin after a still-active trial. Entitlement access
    # remains continuous from the original subscription start while accounting
    # stays anchored to the paid segment.
    start = min(
        value
        for value in (
            subscription_start,
            subscription.trial_started_at,
            subscription.started_at,
        )
        if value is not None
    )
    if subscription.status == Subscription.Status.TRIALING:
        end = subscription.trial_ends_at
    elif subscription.status == Subscription.Status.GRACE:
        end = subscription.grace_ends_at
    else:
        end = subscription.grace_ends_at or subscription.current_period_ends_at
    rule_version_id = subscription.plan_version_id
    # New purchases grant paid access only after the cards are approved. Keep
    # any previously valid trial/paid access while the replacement is reviewed.
    if subscription.provisional_payment_id:
        from django.utils.dateparse import parse_datetime

        from apps.accounts.policies import USER_POLICY_VERSION
        from apps.payments.models import Payment
        from apps.payments.questions_upgrades import UPGRADE_BY_ELIGIBILITY

        pending = (
            Payment.objects.filter(id=subscription.provisional_payment_id)
            .select_related("manual_submission", "price")
            .first()
        )
        # A questions->full upgrade is NEVER authorized by a submitted card.
        # Older accounts can have a legacy policy_version in the price snapshot;
        # even for them, preserve the previous questions-only permissions until
        # manual approval. Other historical purchase rules are unchanged.
        if pending and (
            pending.price_snapshot.get("policy_version") == USER_POLICY_VERSION
            or pending.price.eligibility in UPGRADE_BY_ELIGIBILITY
        ):
            previous = pending.manual_submission.previous_subscription_state
            allowed = previous.get("status") in {
                Subscription.Status.TRIALING,
                Subscription.Status.ACTIVE,
                Subscription.Status.GRACE,
            }
            rule_version_id = previous.get("plan_version_id") or rule_version_id
            previous_end = (
                previous.get("trial_ends_at")
                if previous.get("status") == Subscription.Status.TRIALING
                else (previous.get("grace_ends_at") or previous.get("current_period_ends_at"))
            )
            end = parse_datetime(str(previous_end)) if previous_end else None
            allowed = bool(allowed and end and end > timezone.now())
            previous_start = previous.get("current_period_started_at") or previous.get(
                "trial_started_at"
            )
            if previous_start:
                restored_start = parse_datetime(str(previous_start))
                if restored_start is not None:
                    # A student can buy the questions term during a trial:
                    # its paid anchor is in the future, but access already
                    # started during the trial. Do not move the existing
                    # questions grant's start into the future while an
                    # upgrade card awaits admin approval.
                    start = (
                        min(start, restored_start)
                        if pending.price.eligibility in UPGRADE_BY_ELIGIBILITY
                        else restored_start
                    )
    existing = list(
        EntitlementGrant.objects.select_for_update().filter(
            user=user,
            source_type__in=(
                EntitlementGrant.SourceType.SUBSCRIPTION,
                EntitlementGrant.SourceType.TRIAL_REMAINDER,
            ),
            source_id=subscription.id,
        )
    )
    if not allowed:
        for existing_grant in existing:
            if existing_grant.status == EntitlementGrant.Status.ACTIVE:
                _revoke_locked(
                    grant=existing_grant,
                    reason_code=f"subscription_{subscription.status}",
                )
        return existing
    rules = PlanEntitlementRule.objects.select_related("entitlement").filter(
        plan_version_id=rule_version_id,
        entitlement__is_active=True,
    )
    # Fail closed even if a later migration or manual admin edit accidentally
    # adds premium rules to a question-only plan version. Full plans and valid
    # previous paid/trial access remain unaffected.
    if subscription.plan_version_id == rule_version_id and (
        subscription.plan_version.terms or {}
    ).get("questions_only"):
        rules = rules.filter(entitlement__code="questions.access")
    trial_plan_version = subscription.trial_plan_version
    trial_started_at = subscription.trial_started_at
    trial_ends_at = subscription.trial_ends_at
    converted_trial = (
        subscription.status in (Subscription.Status.ACTIVE, Subscription.Status.GRACE)
        and trial_plan_version is not None
        and trial_started_at is not None
        and trial_ends_at is not None
    )
    paid_start = (
        max(start, trial_ends_at) if converted_trial and trial_ends_at is not None else start
    )
    projections: list[tuple[str, PlanEntitlementRule, datetime, datetime | None]] = [
        (EntitlementGrant.SourceType.SUBSCRIPTION, rule, paid_start, end)
        for rule in rules
        if end is None or end > paid_start
    ]
    if (
        converted_trial
        and trial_plan_version is not None
        and trial_started_at is not None
        and trial_ends_at is not None
        and trial_ends_at > timezone.now()
    ):
        trial_rules = PlanEntitlementRule.objects.select_related("entitlement").filter(
            plan_version_id=trial_plan_version.id,
            entitlement__is_active=True,
        )
        if (trial_plan_version.terms or {}).get("questions_only"):
            trial_rules = trial_rules.filter(entitlement__code="questions.access")
        projections.extend(
            (
                EntitlementGrant.SourceType.TRIAL_REMAINDER,
                rule,
                trial_started_at,
                trial_ends_at,
            )
            for rule in trial_rules
        )
    grants_by_source = {(grant.source_type, grant.entitlement_id): grant for grant in existing}
    active_ids = set()
    for source_type, rule, starts_at, ends_at in projections:
        key = (source_type, rule.entitlement_id)
        active_ids.add(key)
        grant = grants_by_source.get(key)
        created = grant is None
        if grant is None:
            grant = EntitlementGrant.objects.create(
                user=user,
                entitlement=rule.entitlement,
                source_type=source_type,
                source_id=subscription.id,
                status=EntitlementGrant.Status.ACTIVE,
                starts_at=starts_at,
                ends_at=ends_at,
                quantity_limit=rule.quantity_limit,
                configuration=rule.configuration,
            )
            changed = True
        else:
            changed = (
                grant.status != EntitlementGrant.Status.ACTIVE
                or grant.starts_at != starts_at
                or grant.ends_at != ends_at
                or grant.quantity_limit != rule.quantity_limit
                or grant.configuration != rule.configuration
                or grant.revoked_at is not None
            )
            if changed:
                grant.status = EntitlementGrant.Status.ACTIVE
                grant.starts_at = starts_at
                grant.ends_at = ends_at
                grant.quantity_limit = rule.quantity_limit
                grant.configuration = rule.configuration
                grant.revoked_at = None
                grant.revision += 1
                grant.save()
        if changed:
            EntitlementGrantAudit.objects.create(
                grant=grant,
                action=(
                    EntitlementGrantAudit.Action.GRANTED
                    if created
                    else EntitlementGrantAudit.Action.UPDATED
                ),
                reason_code=f"subscription_{subscription.status}",
                source_reference=str(subscription.id),
                snapshot=_snapshot(grant),
            )
        if created:
            publish_after_commit(
                EntitlementGranted(
                    grant_id=grant.id,
                    user_id=user.id,
                    entitlement_code=grant.entitlement.code,
                    ends_at=grant.ends_at,
                )
            )
    for grant in existing:
        if (
            grant.source_type,
            grant.entitlement_id,
        ) not in active_ids and grant.status == EntitlementGrant.Status.ACTIVE:
            _revoke_locked(grant=grant, reason_code="plan_rule_removed")
    return list(
        EntitlementGrant.objects.filter(
            user=user,
            source_type__in=(
                EntitlementGrant.SourceType.SUBSCRIPTION,
                EntitlementGrant.SourceType.TRIAL_REMAINDER,
            ),
            source_id=subscription.id,
        ).select_related("entitlement")
    )


def _revoke_locked(
    *, grant: EntitlementGrant, reason_code: str, actor: User | None = None
) -> EntitlementGrant:
    grant.status = EntitlementGrant.Status.REVOKED
    grant.revoked_at = timezone.now()
    grant.revision += 1
    grant.save(update_fields=("status", "revoked_at", "revision"))
    EntitlementGrantAudit.objects.create(
        grant=grant,
        action=EntitlementGrantAudit.Action.REVOKED,
        reason_code=reason_code,
        actor=actor,
        snapshot=_snapshot(grant),
    )
    publish_after_commit(
        EntitlementRevoked(
            grant_id=grant.id,
            user_id=grant.user_id,
            entitlement_code=grant.entitlement.code,
            reason_code=reason_code,
            actor_id=actor.id if actor else None,
        )
    )
    return grant


@transaction.atomic
def grant_manual_entitlement(
    *,
    user: User,
    entitlement_code: str,
    source_id: UUID,
    starts_at: datetime,
    ends_at: datetime | None,
    actor: User,
    reason_code: str,
    quantity_limit: int | None = None,
    configuration: dict[str, object] | None = None,
) -> tuple[EntitlementGrant, bool]:
    if ends_at is not None and ends_at <= starts_at:
        raise ValueError("An entitlement grant must end after it starts.")
    entitlement = EntitlementDefinition.objects.get(
        code=validate_entitlement_code(entitlement_code), is_active=True
    )
    grant, created = EntitlementGrant.objects.select_for_update().get_or_create(
        user=user,
        entitlement=entitlement,
        source_type=EntitlementGrant.SourceType.MANUAL,
        source_id=source_id,
        defaults={
            "status": EntitlementGrant.Status.ACTIVE,
            "starts_at": starts_at,
            "ends_at": ends_at,
            "quantity_limit": quantity_limit,
            "configuration": configuration or {},
        },
    )
    if not created:
        return grant, False
    EntitlementGrantAudit.objects.create(
        grant=grant,
        action=EntitlementGrantAudit.Action.GRANTED,
        reason_code=reason_code,
        actor=actor,
        snapshot=_snapshot(grant),
    )
    publish_after_commit(
        EntitlementGranted(
            grant_id=grant.id,
            user_id=user.id,
            entitlement_code=entitlement.code,
            ends_at=ends_at,
            actor_id=actor.id,
        )
    )
    return grant, True


@transaction.atomic
def revoke_manual_entitlement(*, grant_id: UUID, actor: User, reason_code: str) -> EntitlementGrant:
    """Revoke one manual override while keeping its immutable grant history."""
    normalized_reason = reason_code.strip()[:80]
    if not normalized_reason:
        raise ValueError("An entitlement revocation reason is required.")
    grant = EntitlementGrant.objects.select_for_update().get(id=grant_id)
    if grant.source_type != EntitlementGrant.SourceType.MANUAL:
        raise ValueError("Only a manual entitlement override can be revoked here.")
    if grant.status == EntitlementGrant.Status.REVOKED:
        return grant
    return _revoke_locked(grant=grant, reason_code=normalized_reason, actor=actor)


_ENTITLEMENT_CACHE_EPOCH = 0
_USER_GRANTS_CACHE_ATTR = "_lockin_effective_grants_cache"


def bump_entitlement_cache_epoch(*_args: object, **_kwargs: object) -> None:
    """Invalidate per-User live entitlement caches after any grant/subscription write."""
    global _ENTITLEMENT_CACHE_EPOCH
    _ENTITLEMENT_CACHE_EPOCH += 1


def _live_effective_grants_for_user(user: User, current: datetime) -> list[EntitlementGrant]:
    cached = user.__dict__.get(_USER_GRANTS_CACHE_ATTR)
    if cached is not None and cached[0] == _ENTITLEMENT_CACHE_EPOCH:
        return [
            grant
            for grant in cached[1]
            if grant.starts_at <= current and (grant.ends_at is None or grant.ends_at > current)
        ]
    grants = list(effective_grants_for_user(user=user, at=current))
    user.__dict__[_USER_GRANTS_CACHE_ATTR] = (_ENTITLEMENT_CACHE_EPOCH, grants)
    return grants


def entitlement_decision(
    *, user: User, entitlement_code: str, at: datetime | None = None
) -> EntitlementDecision:
    code = validate_entitlement_code(entitlement_code)
    if not user.is_active or user.status != User.Status.ACTIVE:
        return EntitlementDecision(code=code, allowed=False, reason="account_inactive")
    # Account verification controls trial creation, not an explicit live grant.
    # A grant can be issued while verification is pending (for example by an
    # administrator); the effective-grant selector still enforces its source
    # lifecycle, validity window and revocation status.
    if is_subscription_exempt(user):
        return EntitlementDecision(code=code, allowed=True, reason="founder_access")
    current = at or timezone.now()
    free_until = free_access_ends_at(user, current)
    if free_until is not None:
        return EntitlementDecision(
            code=code, allowed=True, reason="free_access_window", expires_at=free_until
        )
    if at is None:
        grants = [
            candidate
            for candidate in _live_effective_grants_for_user(user, current)
            if candidate.entitlement.code == code
        ]
    else:
        grants = list(
            effective_grants_for_user(user=user, at=current).filter(entitlement__code=code)
        )
    grant = None
    for candidate in grants:
        scope = candidate.configuration or {}
        if code == "questions.access" and (scope.get("program_code") or scope.get("cohort_code")):
            cohort = user.cohort
            if (
                cohort is None
                or (scope.get("cohort_code") and cohort.code != scope["cohort_code"])
                or (scope.get("program_code") and cohort.program.code != scope["program_code"])
            ):
                continue
        grant = candidate
        break
    if grant is None:
        return EntitlementDecision(code=code, allowed=False, reason="entitlement_required")
    return EntitlementDecision(
        code=code,
        allowed=True,
        reason="granted",
        expires_at=grant.ends_at,
        quantity_limit=int(grant.quantity_limit) if grant.quantity_limit is not None else None,
        configuration=grant.configuration,
    )


def require_entitlement(*, user: User, entitlement_code: str) -> EntitlementDecision:
    decision = entitlement_decision(user=user, entitlement_code=entitlement_code)
    if not decision.allowed:
        raise PermissionDenied(
            detail={
                "message": "This capability requires an active entitlement.",
                "code": decision.reason,
                "entitlement": decision.code,
            }
        )
    return decision
