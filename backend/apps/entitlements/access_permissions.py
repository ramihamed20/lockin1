import logging
from typing import TYPE_CHECKING

from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from apps.accounts.models import User

from .services import EntitlementDecision, entitlement_decision

if TYPE_CHECKING:
    from rest_framework.request import Request
    from rest_framework.views import APIView


logger = logging.getLogger("lockin.entitlements")


PROTECTED_APP_ENTITLEMENTS = {
    "focus": "focus.workspace",
    "content": "content.premium",
    "files": "content.premium",
    "discovery": "content.premium",
    "progress": "content.premium",
    "review": "content.premium",
    "biweekly": "content.premium",
    "study_plans": "content.premium",
    "questions": "content.premium",
    "assessments": "content.premium",
}

# Views that decide entitlement per object rather than per app.
#
# The app-wide gate above is a blunt instrument: it asks "may this account reach
# the files domain at all", and for one route that question is wrong. Managed
# file delivery serves both premium study material and profile avatars, and
# ``can_access_managed_file`` already states that an avatar is readable by any
# authenticated account. Gating the whole app on ``content.premium`` therefore
# broke every avatar in the product the moment a subscription lapsed -- on the
# account screen and on the renewal screen itself.
#
# Naming the view here does not remove the check; it moves it. The view is
# required to call ``require_subscription_access`` for every object that is not
# an avatar, which is a strictly narrower and more accurate test than the app
# name. ``apps.files.tests`` holds the regression that keeps premium closed.
PER_OBJECT_ENTITLEMENT_VIEWS = frozenset({"files:delivery"})

# Only these content endpoints may be used by a questions-only subscriber.
# Every PDF, study workspace, file delivery and admin path stays premium-gated.
QUESTION_CONTENT_ROUTES = frozenset(
    {
        "catalog-questions",
        "catalog-mixed-questions",
        "catalog-sheet-questions",
        "catalog-sheet-question-answer",
        "catalog-sheet-question-retry",
        "practice-directory",
        "practice-set",
        "practice-check",
        "practice-hint",
    }
)


WRITTEN_QUESTION_ROUTES = frozenset(
    {
        "written-directory",
        "written-subject",
        "written-answer",
        "written-exam-directory",
        "written-exam-subject",
        "written-exam-start",
        "written-exam-history",
        "written-exam-session",
        "written-exam-submit",
        "written-exam-retry",
    }
)

# Routes that enforce resource-level Free Access 1.0 inside the view when
# FREE_ACCESS_V1_ENABLED is True. Paid-only apps (study_plans, biweekly) and
# paid-only endpoints (document-study-assistance, document-translation,
# personal-sheets, lofi-scenes, youtube-search) remain strictly blocked here.
FREE_ACCESS_RESOURCE_ROUTES = frozenset(
    {
        # Content catalog & workspace (enforced per-sheet inside views)
        "content:catalog-materials",
        "content:catalog-added-subjects",
        "content:catalog-document-resolve",
        "content:catalog-workspace",
        "content:recent-workspaces",
        "content:document-summaries",
        "content:sheet-summaries",
        "content:sheet-summary-detail",
        "content:catalog-questions",
        "content:catalog-sheet-questions",
        "content:catalog-sheet-question-answer",
        "content:catalog-sheet-question-retry",
        "content:practice-directory",
        "content:practice-set",
        "content:practice-check",
        "content:practice-hint",
        # Focus Workspace, Annotations, Sessions & Active Study (enforced per-sheet)
        "focus:focus-document",
        "focus:focus-annotations",
        "focus:focus-sessions",
        "focus:focus-session-workspace",
        "focus:focus-session-action",
        "focus:active-study-start",
        "focus:active-study-quiz",
        "focus:active-study-continue",
        "focus:managed-active-study-availability",
        "focus:managed-active-study-start",
        "focus:managed-active-study-questions",
        "focus:managed-active-study-answer",
        "focus:managed-active-study-submit",
        "focus:managed-active-study-action",
        # Written questions and exams enforce their resource scopes inside the views.
        *(f"questions:{route}" for route in WRITTEN_QUESTION_ROUTES),
        # Assessments / past-year exams (enforced per-quiz)
        "assessments:quiz-list",
        "assessments:quiz-detail",
        "assessments:quiz-attempts",
        "assessments:attempt-detail",
        "assessments:attempt-resume",
        "assessments:attempt-submit",
        "assessments:attempt-activities",
        "assessments:attempt-answer",
        "assessments:assessment-result",
        "assessments:assessment-review",
        # Discovery search (enforced via lock metadata & no paid snippet leakage)
        "discovery:search",
        # Progress & Answer Review (user's own study history, no locked answer leakage)
        # Do not include general bookmarks or subject-level answer collections.
        # New progress/review routes must opt in explicitly.
        "progress:learning-dashboard",
        "progress:catalog-bookmark-detail",
        "progress:learning-progress",
        "progress:lesson-complete",
        "progress:resume-list",
        "review:attempt",
        "review:queue",
        "review:bank",
        "review:daily",
        "review:source",
        "review:bank-answer",
        "review:weekly",
        "review:weekly-answer",
    }
)


def subscription_access_decision(*, user: User, entitlement_code: str) -> EntitlementDecision:
    """Decide authoritative subscription entitlement without creating legacy trials."""

    return entitlement_decision(user=user, entitlement_code=entitlement_code)


DEMO_BLOCKED_FINANCIAL_APPS = frozenset({"payments", "wallet2", "refunds"})
_UNSAFE_HTTP_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


class DemoFinancialIsolationPermission(BasePermission):
    """Prevent demo accounts from initiating real payments, wallet deposits, or refunds."""

    message = (
        "Real payments, wallet deposits, and financial transactions are disabled for demo accounts."
    )

    def has_permission(self, request: "Request", view: "APIView") -> bool:
        user = getattr(request, "user", None)
        if not isinstance(user, User) or not user.is_authenticated or not user.is_demo:
            return True
        if request.method not in _UNSAFE_HTTP_METHODS:
            return True
        match = request.resolver_match
        app_name = match.app_names[-1] if match and match.app_names else ""
        if app_name in DEMO_BLOCKED_FINANCIAL_APPS:
            raise PermissionDenied(self.message, code="demo_financial_blocked")
        view_module = getattr(view.__class__, "__module__", "") or ""
        if any(
            view_module.startswith(f"apps.{blocked_app}.")
            for blocked_app in DEMO_BLOCKED_FINANCIAL_APPS
        ):
            raise PermissionDenied(self.message, code="demo_financial_blocked")
        return True


class SubscriptionProtectedPermission(BasePermission):
    """Global, server-side subscription gate for study API domains."""

    message = "An active Lock-in subscription is required for this study feature."

    def has_permission(self, request: "Request", view: "APIView") -> bool:
        from .free_access_policy import is_free_access_v1_enabled

        match = request.resolver_match
        app_name = match.app_names[-1] if match and match.app_names else ""
        entitlement = PROTECTED_APP_ENTITLEMENTS.get(app_name)
        if match is None or entitlement is None:
            return True
        route_key = f"{app_name}:{match.url_name}"
        if route_key in PER_OBJECT_ENTITLEMENT_VIEWS:
            return True
        user = request.user
        if not isinstance(user, User) or not user.is_authenticated:
            return False
        allows_questions_access = (
            app_name in {"assessments", "review", "biweekly"}
            or (app_name == "questions" and match.url_name in WRITTEN_QUESTION_ROUTES)
            or (app_name == "content" and match.url_name in QUESTION_CONTENT_ROUTES)
        )
        if entitlement_decision(user=user, entitlement_code=entitlement).allowed:
            return True
        if (
            allows_questions_access
            and entitlement_decision(user=user, entitlement_code="questions.access").allowed
        ):
            return True
        # Resource-level Free Access 1.0: let whitelisted routes reach their view,
        # where object-level policies strictly enforce free vs locked resources.
        return bool(
            user.is_active
            and user.status == User.Status.ACTIVE
            and route_key in FREE_ACCESS_RESOURCE_ROUTES
            and is_free_access_v1_enabled()
        )


def require_subscription_access(*, user: User, entitlement_code: str) -> None:
    """Apply the subscription gate inside a view listed in ``PER_OBJECT_ENTITLEMENT_VIEWS``."""

    if not subscription_access_decision(user=user, entitlement_code=entitlement_code).allowed:
        raise PermissionDenied(SubscriptionProtectedPermission.message)
