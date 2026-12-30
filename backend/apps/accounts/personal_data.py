"""Explicit personal learning-data boundary for export and reviewed erasure.

Published creator material and shared work require a separate operator review;
financial and security evidence are never silently swept up with study notes.
"""

from typing import Any

from django.apps import apps
from django.db.models import Q, QuerySet

from .models import User

PERSONAL_APPS = {
    "focus",
    "progress",
    "review",
    "study_plans",
    "class_schedule",
    "biweekly",
    "xp",
    "streaks",
    "achievements",
    "rankings",
    "offline",
    "knowledge",
    "notifications",
    "intelligence",
}
PERSONAL_MODELS = {
    "content.PersonalSheet",
    "content.PersonalSheetWorkspace",
    "content.PersonalSheetWorkspaceReceipt",
    "content.CatalogWorkspaceSnapshot",
    "content.CatalogWorkspaceReceipt",
    "content.PracticeSlideProgress",
    "content.SheetSummary",
    "content.SavedStudyAssistanceIdea",
    "content.AddedCatalogSubject",
    "content.AddedSubjectChangeRequest",
    "content.SharedAnnotationSet",
    "content.SharedAnnotationLike",
    "content.SharedAnnotationReport",
    "content.SharedAnnotationImport",
    "content.LearnFromOthersPreference",
    "content.LearnFromOthersAnswer",
    "questions.QuestionAnswer",
    "questions.QuestionRetryLog",
    "questions.WrittenAttempt",
    "questions.WrittenExamSession",
    "questions.WrittenExamAIRequest",
    "assessments.Attempt",
    "assessments.AttemptQuestion",
    "assessments.AttemptAnswer",
    "assessments.AttemptResult",
    "assessments.AttemptSubmissionReceipt",
    "assessments.AttemptActivity",
    "assessments.QuestionIssueReport",
    "community.SpaceMembership",
    "community.CommunityRateBucket",
    "moderation.ModerationRateBucket",
    "admin_control.NotificationCampaignDelivery",
    "cosmetics.CosmeticEquipment",
}
# Models in PERSONAL_APPS that reference multiple users per row (e.g. sender+recipient)
# are handled explicitly in export and erasure rather than single-owner cascade deletion.
EXPLICIT_ERASE_PERSONAL_MODELS = {
    "focus.FocusTeamInvitation",
    "accounts.Friendship",
}
OWNERSHIP_FK_FIELDS = frozenset(
    {"user", "owner", "author", "requested_by", "account", "recipient", "reporter"}
)

# Exhaustive classification for every non-personal User-linked or raw user_id/actor_id model.
# Enforced by CI regression test `test_all_user_fk_models_classified_in_personal_data_registry`.
NON_PERSONAL_USER_MODEL_CLASSIFICATIONS: dict[str, str] = {
    "accounts.AccountDeletionRequest": "retained_security_audit",
    "accounts.AccountSecurityEvent": "retained_security_audit",
    "accounts.AccountSession": "erased_on_begin_deletion",
    "accounts.MobileSessionToken": "erased_on_begin_deletion",
    "accounts.OAuthFlow": "erased_explicitly",
    "accounts.OneTimeToken": "scrubbed_on_erasure",
    "accounts.QrLoginChallenge": "erased_explicitly",
    "accounts.SocialIdentity": "erased_explicitly",
    "accounts.UserPasskey": "erased_explicitly",
    "accounts.WebAuthnChallenge": "erased_explicitly",
    "admin.LogEntry": "retained_security_audit",
    "admin_control.AdminInternalNote": "retained_security_audit",
    "admin_control.NotificationCampaign": "operator_metadata",
    "admin_control.PaymentStatusCorrection": "retained_financial",
    "admin_control.SubscriptionAdminEvent": "retained_financial",
    "administration.AutomationJob": "retained_security_audit",
    "administration.OperationalCapabilityAssignment": "erased_explicitly",
    "administration.OperationalRoleAssignment": "erased_explicitly",
    "analytics.AnalyticsFact": "scrubbed_raw_actor_uuid",
    "analytics.DailyActiveLearner": "erased_raw_user_uuid",
    "assessments.Quiz": "shared_creator_review",
    "assessments.QuizVersion": "operator_metadata",
    "audit.AuditRecord": "retained_security_audit",
    "community.Comment": "shared_creator_review",
    "community.CommentRevision": "operator_metadata",
    "community.CommunitySpace": "shared_creator_review",
    "community.Discussion": "shared_creator_review",
    "community.DiscussionRevision": "operator_metadata",
    "community.SpaceMembershipHistory": "retained_security_audit",
    "content.ActiveStudyBankVersion": "operator_metadata",
    "content.ActiveStudyQuestionContent": "operator_metadata",
    "content.LearningObject": "shared_creator_review",
    "content.LearningObjectVersion": "operator_metadata",
    "content.PracticeSet": "operator_metadata",
    "cosmetics.CosmeticGrant": "retained_financial",
    "cosmetics.CosmeticOwnership": "retained_financial",
    "cosmetics.LockCoinAccount": "retained_financial",
    "cosmetics.LockCoinLedgerEntry": "retained_financial",
    "cosmetics.LockCoinPolicy": "operator_metadata",
    "cosmetics.ThemePurchase": "retained_financial",
    "cosmetics.ThemeRelease": "operator_metadata",
    "education.CreatorScope": "operator_metadata",
    "entitlements.EntitlementGrant": "retained_financial",
    "entitlements.EntitlementGrantAudit": "retained_security_audit",
    "entitlements.FreeAccessConfig": "operator_metadata",
    "entitlements.FreeAccessEvent": "retained_security_audit",
    "entitlements.FreePastExamRule": "operator_metadata",
    "entitlements.FreeSheetRule": "operator_metadata",
    "entitlements.SubjectFreeAccessPolicy": "operator_metadata",
    "feedback.FeedbackSuggestion": "detached_on_erasure",
    "files.ManagedFile": "erased_explicitly_if_unreferenced",
    "focus.LofiScene": "operator_metadata",
    "intelligence.AIGatewayAuditLog": "retained_security_audit",
    "intelligence.AIModelRegistry": "operator_metadata",
    "intelligence.AIQuotaLedger": "operator_metadata",
    "intelligence.AIResponseCache": "operator_metadata",
    "intelligence.BackfillJobCursor": "operator_metadata",
    "intelligence.ContentQualityFlag": "operator_metadata",
    "intelligence.ContentSemanticEmbedding": "operator_metadata",
    "intelligence.DecisionPolicyVersion": "operator_metadata",
    "intelligence.PrivacySuppressionLedgerReceipt": "retained_security_audit",
    "intelligence.SharedBundleCache": "operator_metadata",
    "knowledge.CanonicalConcept": "operator_metadata",
    "knowledge.ConceptAlias": "operator_metadata",
    "knowledge.ConceptMergeRedirect": "operator_metadata",
    "knowledge.ConceptRelation": "operator_metadata",
    "knowledge.ContentAnchor": "operator_metadata",
    "moderation.ModerationAuditEntry": "retained_security_audit",
    "moderation.Report": "retained_moderation_evidence",
    "operational_actions.OperationalActionRun": "retained_security_audit",
    "payments.LockinCode": "operator_metadata",
    "payments.LockinCodeRedemption": "retained_financial",
    "payments.ManualRechargeSubmission": "retained_financial",
    "payments.TelegramPaymentOperator": "operator_metadata",
    "questions.Question": "shared_creator_review",
    "questions.QuestionImportBatch": "operator_metadata",
    "questions.QuestionVersion": "operator_metadata",
    "questions.WrittenQuestion": "operator_metadata",
    "refunds.Refund": "retained_financial",
    "refunds.RefundClaim": "retained_financial",
    "reporting.ReportExport": "retained_security_audit",
    "study_plans.CohortRolloutRule": "operator_metadata",
    "study_plans.PlannerConfigVersion": "operator_metadata",
    "study_plans.SheetDifficultyProfile": "operator_metadata",
    "subscriptions.SubscriptionAccount": "retained_financial_pseudonymized",
    "subscriptions.SubscriptionTransition": "retained_financial",
    "system_configuration.ConfigurationEntry": "operator_metadata",
    "wallet2.TransferTopup": "retained_financial",
    "wallet2.VoucherBatch": "retained_financial",
    "wallet2.VoucherFunding": "retained_financial",
    "wallet2.WalletRefundConsent": "retained_financial",
    "wallet2.WalletRestrictionEvent": "retained_financial",
}


def personal_queries(user: User) -> dict[str, QuerySet[Any]]:
    models = [
        model
        for model in apps.get_models()
        if (model._meta.app_label in PERSONAL_APPS or model._meta.label in PERSONAL_MODELS)
        and model._meta.label not in EXPLICIT_ERASE_PERSONAL_MODELS
        and model._meta.label not in NON_PERSONAL_USER_MODEL_CLASSIFICATIONS
    ]
    result: dict[str, QuerySet[Any]] = {}
    for model in models:
        own = Q()
        found = False
        for field in model._meta.fields:
            if (
                field.remote_field is not None
                and field.remote_field.model is User
                and field.name in OWNERSHIP_FK_FIELDS
            ):
                own |= Q(**{field.name: user})
                found = True
        if found:
            result[model._meta.label] = model._default_manager.filter(own)
    # Include notes, answer snapshots and other children of owned records.
    for _ in range(len(models)):
        additions = {}
        for model in models:
            if model._meta.label in result:
                continue
            scopes = Q()
            found = False
            for field in model._meta.fields:
                relation = getattr(field, "remote_field", None)
                label = (
                    relation.model._meta.label
                    if relation and hasattr(relation.model, "_meta")
                    else ""
                )
                if label in result:
                    scopes |= Q(**{f"{field.name}__in": result[label]})
                    found = True
            if found:
                additions[model._meta.label] = model._default_manager.filter(scopes)
        if not additions:
            break
        result.update(additions)
    return result


def export_study_rows(label: str, query: QuerySet[Any]) -> list[dict[str, Any]]:
    excluded = {"request_digest", "response_payload", "plan_signature"}
    if label == "assessments.AttemptQuestion":
        # Platform question keys are not personal notes. An export must not
        # bypass the release policy for an active assessment.
        excluded |= {"correct_option_ids", "explanation", "option_snapshot", "prompt"}
    if label == "questions.WrittenExamSession":
        excluded |= {"snapshot", "grades", "start_key"}
    if label == "questions.WrittenExamAIRequest":
        excluded |= {"assessments"}
    if label == "intelligence.AIGeneratedArtifact":
        excluded |= {"reviewed_by_id", "review_notes"}
    fields = [field.attname for field in query.model._meta.fields if field.name not in excluded]
    return list(query.values(*fields))


def export_personal_data(user: User) -> dict[str, Any]:
    from apps.feedback.models import FeedbackSuggestion
    from apps.focus.models import FocusTeamInvitation
    from apps.payments.selectors import payments_for_user
    from apps.payments.serializers import PaymentSerializer

    from .models import Friendship
    from .serializers import UserSerializer

    study_data = {
        label: export_study_rows(label, query) for label, query in personal_queries(user).items()
    }
    study_data["accounts.Friendship"] = export_study_rows(
        "accounts.Friendship",
        Friendship.objects.filter(Q(first=user) | Q(second=user)),
    )
    study_data["focus.FocusTeamInvitation"] = export_study_rows(
        "focus.FocusTeamInvitation",
        FocusTeamInvitation.objects.filter(Q(sender=user) | Q(recipient=user)),
    )
    study_data["feedback.FeedbackSuggestion"] = export_study_rows(
        "feedback.FeedbackSuggestion",
        FeedbackSuggestion.objects.filter(user=user),
    )

    return {
        "profile": UserSerializer(user).data,
        "study_data": study_data,
        "payments": PaymentSerializer(payments_for_user(user=user), many=True).data,
        "notice": (
            "نسخة من البيانات المحفوظة على الخادم. قد توجد مسودات غير متزامنة "
            "على أجهزتك. للاستفسار أو نسخة أخرى تواصل مع الدعم."
        ),
    }
