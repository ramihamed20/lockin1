"""Typed OpenAPI AutoSchema for Lock-in DRF APIViews.

Maps the 317 existing APIView classes to their concrete request/response DRF
serializers (or OpenApiTypes.BINARY for file downloads) without using
OpenApiTypes.OBJECT or suppressing errors for new unannotated views.
"""

from __future__ import annotations

import importlib
from dataclasses import dataclass
from typing import Any

from drf_spectacular.openapi import AutoSchema
from drf_spectacular.types import OpenApiTypes
from rest_framework import serializers

from . import openapi_serializers as osers


@dataclass(frozen=True)
class ViewSchemaSpec:
    domain_serializer: type[serializers.BaseSerializer[Any]]
    view_serializers: tuple[str, ...] = ()
    binary_methods: tuple[str, ...] = ()


LEGACY_VIEW_SCHEMAS: dict[str, ViewSchemaSpec] = {
    "apps.accounts.mobile_views.MobileLoginView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("LoginSerializer",)
    ),
    "apps.accounts.mobile_views.MobileGoogleAuthView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("GoogleOneTapSerializer",)
    ),
    "apps.accounts.mobile_views.MobilePasskeyVerifyView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("PasskeyLoginVerifySerializer",)
    ),
    "apps.accounts.mobile_views.MobileRefreshView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("MobileRefreshSerializer",)
    ),
    "apps.accounts.mobile_views.MobileLogoutView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.mobile_views.MobileSessionExchangeView": ViewSchemaSpec(
        osers.AccountPayloadSerializer
    ),
    "apps.notifications.mobile_push_views.MobilePushDeviceView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("MobilePushRegisterSerializer",)
    ),
    "apps.accounts.friend_views.FriendSearchView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.qr_views.QrLoginApproveView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginTokenSerializer",)
    ),
    "apps.accounts.qr_views.QrLoginCancelView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginChallengeIdSerializer",)
    ),
    "apps.accounts.qr_views.QrLoginCompleteView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer,
        view_serializers=("QrLoginChallengeIdSerializer", "UserSerializer"),
    ),
    "apps.accounts.qr_views.QrLoginDenyView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginTokenSerializer",)
    ),
    "apps.accounts.qr_views.QrLoginInspectView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginTokenSerializer",)
    ),
    "apps.accounts.qr_views.QrLoginStartView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginStartSerializer",)
    ),
    "apps.accounts.qr_views.QrLoginStatusView": ViewSchemaSpec(
        osers.QrLoginPayloadSerializer, view_serializers=("QrLoginChallengeIdSerializer",)
    ),
    "apps.accounts.views.AccountDeletionConfirmView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("TokenSerializer",)
    ),
    "apps.accounts.views.AccountDeletionGoogleStartView": ViewSchemaSpec(
        osers.AccountPayloadSerializer
    ),
    "apps.accounts.views.AccountDeletionView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("AccountDeletionPasswordSerializer",)
    ),
    "apps.accounts.views.AdminUserRolesView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("RoleUpdateSerializer",)
    ),
    "apps.accounts.views.CohortListView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("StudentCohortSerializer",)
    ),
    "apps.accounts.views.CsrfTokenView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.CurrentSessionView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("UserSerializer",)
    ),
    "apps.accounts.views.DashboardView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.EmailChangeConfirmView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("TokenSerializer",)
    ),
    "apps.accounts.views.EmailChangeRequestView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("EmailChangeRequestSerializer",)
    ),
    "apps.accounts.views.GoogleOneTapView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("GoogleOneTapSerializer", "UserSerializer"),
    ),
    "apps.accounts.views.LoginView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("LoginSerializer", "UserSerializer")
    ),
    "apps.accounts.views.LogoutAllView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.LogoutView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.OAuthProviderStatusView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.OAuthStartView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("OAuthStartSerializer",)
    ),
    "apps.accounts.views.PasskeyDetailView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.PasskeyListView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("UserPasskeySerializer",)
    ),
    "apps.accounts.views.PasskeyLoginOptionsView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("PasskeyLoginOptionsSerializer",)
    ),
    "apps.accounts.views.PasskeyLoginVerifyView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("PasskeyLoginVerifySerializer", "UserSerializer"),
    ),
    "apps.accounts.views.PasskeyRegisterOptionsView": ViewSchemaSpec(
        osers.AccountPayloadSerializer
    ),
    "apps.accounts.views.PasskeyRegisterVerifyView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("PasskeyRegisterVerifySerializer", "UserPasskeySerializer"),
    ),
    "apps.accounts.views.PasswordChangeView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("PasswordChangeSerializer",)
    ),
    "apps.accounts.views.PasswordResetConfirmView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("PasswordResetConfirmSerializer", "UserSerializer"),
    ),
    "apps.accounts.views.PasswordResetGrantView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.PasswordResetRequestView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("EmailSerializer",)
    ),
    "apps.accounts.views.PasswordResetVerifyCodeView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("PasswordResetVerifyCodeSerializer",)
    ),
    "apps.accounts.views.ProfileAvatarView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("ProfileAvatarUploadSerializer", "UserSerializer"),
    ),
    "apps.accounts.views.ProfileView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("ProfileUpdateSerializer", "UserSerializer"),
    ),
    "apps.accounts.views.RegisterView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("RegistrationSerializer",)
    ),
    "apps.accounts.views.ResendVerificationView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("EmailSerializer",)
    ),
    "apps.accounts.views.SessionDetailView": ViewSchemaSpec(osers.AccountPayloadSerializer),
    "apps.accounts.views.SessionListView": ViewSchemaSpec(
        osers.AccountPayloadSerializer, view_serializers=("AccountSessionSerializer",)
    ),
    "apps.accounts.views.VerifyEmailView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("UserSerializer", "VerificationCodeSerializer"),
    ),
    "apps.accounts.views.WelcomeCompleteView": ViewSchemaSpec(
        osers.AccountPayloadSerializer,
        view_serializers=("UserSerializer", "WelcomePreferencesSerializer"),
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessAnalyticsView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessAuditView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessBulkView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessConfigView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessSubjectDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.free_access_views.AdminFreeAccessSubjectsView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.learning_signals.SheetLearningSignalsView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminAnalyticsDashboardView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminEntitlementGrantView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("EntitlementGrantSerializer", "EntitlementOverrideSerializer"),
    ),
    "apps.admin_control.views.AdminEntitlementInspectionView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("EntitlementGrantSerializer",)
    ),
    "apps.admin_control.views.AdminEntitlementRevokeView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("EntitlementGrantSerializer", "EntitlementRevokeSerializer"),
    ),
    "apps.admin_control.views.AdminLockinCodeActionView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("LockinCodeActionSerializer",)
    ),
    "apps.admin_control.views.AdminLockinCodeDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminLockinCodeListView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("LockinCodeCreateSerializer",)
    ),
    "apps.admin_control.views.AdminManualPaymentReviewView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=(
            "AdminInternalNoteSerializer",
            "ManualPaymentReviewSerializer",
            "PaymentStatusCorrectionSerializer",
        ),
    ),
    "apps.admin_control.views.AdminNotificationCampaignAudienceView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminNotificationCampaignDispatchView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("CampaignDispatchSerializer", "NotificationCampaignSerializer"),
    ),
    "apps.admin_control.views.AdminNotificationCampaignListView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("NotificationCampaignCreateSerializer", "NotificationCampaignSerializer"),
    ),
    "apps.admin_control.views.AdminPlanActionView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("PlanActionSerializer",)
    ),
    "apps.admin_control.views.AdminPlanListView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("PlanVersionCreateSerializer",)
    ),
    "apps.admin_control.views.AdminPurchaseCorrectionRequestView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=(
            "PaymentCorrectionRequestSerializer",
            "PaymentStatusCorrectionSerializer",
        ),
    ),
    "apps.admin_control.views.AdminPurchaseCorrectionReviewView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("PaymentCorrectionReviewSerializer", "PaymentStatusCorrectionSerializer"),
    ),
    "apps.admin_control.views.AdminPurchaseDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("AdminInternalNoteSerializer", "PaymentStatusCorrectionSerializer"),
    ),
    "apps.admin_control.views.AdminPurchaseRefundView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("AdminRefundSerializer",)
    ),
    "apps.admin_control.views.AdminRoleCatalogView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminScopedAnalyticsView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.admin_control.views.AdminSubscriptionActionView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=(
            "AdminInternalNoteSerializer",
            "SubscriptionActionSerializer",
            "SubscriptionAdminEventSerializer",
        ),
    ),
    "apps.admin_control.views.AdminSubscriptionDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("AdminInternalNoteSerializer", "SubscriptionAdminEventSerializer"),
    ),
    "apps.admin_control.views.AdminTargetNoteView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("AddNoteSerializer", "AdminInternalNoteSerializer"),
    ),
    "apps.admin_control.views.AdminUserActionView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("UserActionSerializer",)
    ),
    "apps.admin_control.views.AdminUserCapabilitiesView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer,
        view_serializers=("OperationalCapabilityUpdateSerializer",),
    ),
    "apps.admin_control.views.AdminUserDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, view_serializers=("AdminInternalNoteSerializer",)
    ),
    "apps.administration.automation_views.AutomationJobDetailView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.administration.automation_views.AutomationJobListView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, binary_methods=("POST",)
    ),
    "apps.administration.question_review_views.QuestionReviewView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.administration.reference_views.SubjectReferenceHistoryView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.administration.reference_views.SubjectReferenceListView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.administration.reference_views.SubjectReferencePDFView": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer, binary_methods=("GET",)
    ),
    "apps.assessments.views.AttemptActivityView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("AttemptActivitySerializer", "AttemptActivityWriteSerializer"),
    ),
    "apps.assessments.views.AttemptAnswerView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("AnswerSaveSerializer", "AttemptAnswerSerializer"),
    ),
    "apps.assessments.views.AttemptDetailView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer, view_serializers=("AttemptSerializer",)
    ),
    "apps.assessments.views.AttemptResultView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer, view_serializers=("AttemptResultSerializer",)
    ),
    "apps.assessments.views.AttemptResumeView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("AttemptResumeSerializer", "AttemptSerializer"),
    ),
    "apps.assessments.views.AttemptSubmitView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("AttemptResultSerializer", "AttemptSubmitSerializer"),
    ),
    "apps.assessments.views.ManagementQuizDetailView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("QuizManagementSerializer", "QuizUpdateSerializer"),
    ),
    "apps.assessments.views.PublicQuizDetailView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer, view_serializers=("QuizPublicSerializer",)
    ),
    "apps.assessments.views.PublishQuizView": ViewSchemaSpec(osers.AssessmentPayloadSerializer),
    "apps.assessments.views.QuestionIssueReportView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("QuestionIssueReportSerializer", "QuestionIssueReportWriteSerializer"),
    ),
    "apps.assessments.views.RejectQuizView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("QuizManagementSerializer", "RejectQuizSerializer"),
    ),
    "apps.assessments.views.RetireQuizView": ViewSchemaSpec(osers.AssessmentPayloadSerializer),
    "apps.assessments.views.ReviewQueueView": ViewSchemaSpec(osers.AssessmentPayloadSerializer),
    "apps.assessments.views.StartAttemptView": ViewSchemaSpec(
        osers.AssessmentPayloadSerializer,
        view_serializers=("AttemptSerializer", "AttemptStartSerializer"),
    ),
    "apps.assessments.views.SubmitQuizView": ViewSchemaSpec(osers.AssessmentPayloadSerializer),
    "apps.biweekly.views.BiweeklyPdfView": ViewSchemaSpec(
        osers.ProgressPayloadSerializer, binary_methods=("GET",)
    ),
    "apps.biweekly.views.BiweeklyReviewTestView": ViewSchemaSpec(osers.ProgressPayloadSerializer),
    "apps.class_schedule.views.MyGroupView": ViewSchemaSpec(
        osers.ProgressPayloadSerializer, view_serializers=("MyGroupPreferenceWriteSerializer",)
    ),
    "apps.community.views.CommentDetailView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("CommentEditSerializer", "CommentSerializer", "RevisionSerializer"),
    ),
    "apps.community.views.CommentListView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("CommentSerializer", "CommentWriteSerializer"),
    ),
    "apps.community.views.DiscussionDetailView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("DiscussionEditSerializer", "DiscussionSerializer", "RevisionSerializer"),
    ),
    "apps.community.views.DiscussionListView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("DiscussionSerializer", "DiscussionWriteSerializer"),
    ),
    "apps.community.views.SpaceDetailView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("SpaceSerializer",)
    ),
    "apps.community.views.SpaceListView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("SpaceSerializer", "SpaceWriteSerializer"),
    ),
    "apps.community.views.SpaceMemberDetailView": ViewSchemaSpec(osers.CommunityPayloadSerializer),
    "apps.community.views.SpaceMemberListView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("SpaceMemberWriteSerializer",)
    ),
    "apps.content.added_subject_views.AddedSubjectChangeRequestCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.added_subject_views.AdminAddedSubjectRequestDecisionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.added_subject_views.AdminAddedSubjectRequestListView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.admin_views.AdminAutomationDraftUploadView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminAutomationDraftUploadSerializer",)
    ),
    "apps.content.admin_views.AdminSheetActionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminSheetActionSerializer",)
    ),
    "apps.content.admin_views.AdminSheetActiveStudyPreviewView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminActiveStudyPlanPreviewSerializer",),
        binary_methods=("POST",),
    ),
    "apps.content.admin_views.AdminSheetActiveStudyQuestionsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=(
            "AdminActiveStudyQuestionDeleteSerializer",
            "AdminActiveStudyQuestionSaveSerializer",
            "AdminActiveStudyQuestionValidateSerializer",
        ),
    ),
    "apps.content.admin_views.AdminSheetActiveStudyView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminActiveStudySettingsSerializer",)
    ),
    "apps.content.admin_views.AdminSheetAllQuestionsValidateView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminAllQuestionsValidateSerializer",)
    ),
    "apps.content.admin_views.AdminSheetAllQuestionsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminAllQuestionsSaveSerializer",)
    ),
    "apps.content.admin_views.AdminSheetDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminSheetUpdateSerializer",),
        binary_methods=("GET",),
    ),
    "apps.content.admin_views.AdminSheetLockinPdfView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminSheetDeletePdfSerializer", "AdminSheetLockinPdfSerializer"),
    ),
    "apps.content.admin_views.AdminSheetPdfView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminSheetDeletePdfSerializer", "AdminSheetReplacePdfSerializer"),
    ),
    "apps.content.admin_views.AdminSheetReorderView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminSheetReorderSerializer",)
    ),
    "apps.content.admin_views.AdminSheetSummaryPdfView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminSheetDeletePdfSerializer", "AdminSheetSummaryPdfSerializer"),
    ),
    "apps.content.admin_views.AdminSubjectListView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.admin_views.AdminSubjectSheetListView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminSheetCreateSerializer",)
    ),
    "apps.content.annotation_share_views.AnnotationCopiesView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.annotation_share_views.AnnotationShareCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PublishSerializer",)
    ),
    "apps.content.annotation_share_views.AnnotationShareDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.annotation_share_views.AnnotationShareDismissView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.annotation_share_views.AnnotationShareImportView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("ImportSerializer",)
    ),
    "apps.content.annotation_share_views.AnnotationShareLikeView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.annotation_share_views.AnnotationShareNoticesView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.annotation_share_views.AnnotationShareReportView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("ReportSerializer",)
    ),
    "apps.content.assistance_import_views.AdminAssistanceImportView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminAssistanceQuerySerializer", "ImportRequestSerializer"),
    ),
    "apps.content.learn_from_others_views.LearnFromOthersOptionsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PreferenceSerializer",)
    ),
    "apps.content.learn_from_others_views.LearnFromOthersQuestionAnswerView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.learn_from_others_views.LearnFromOthersQuestionsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.learn_from_others_views.LearnFromOthersSheetQuestionsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.learn_from_others_views.LearnFromOthersSheetsView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.page_coverage.AdminPageCoverageView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, binary_methods=("GET",)
    ),
    "apps.content.personal_sheet_views.PersonalSheetCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PersonalSheetUploadSerializer",)
    ),
    "apps.content.personal_sheet_views.PersonalSheetDeleteView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PersonalSheetDeleteSerializer",)
    ),
    "apps.content.personal_sheet_views.PersonalSheetDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.personal_sheet_views.PersonalSheetSeededView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.personal_sheet_views.PersonalSheetWorkspaceView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PersonalWorkspaceSaveSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeAnswersView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeAnswersSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeDuplicateView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeDuplicateSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeReorderView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeReorderSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeSetDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeSetUpdateSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeSetListView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeSetCreateSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeSlideCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.practice_views.AdminPracticeSlideDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeSlideUpdateSerializer",)
    ),
    "apps.content.practice_views.AdminPracticeSlideImageView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.practice_views.AdminPracticeSlideMoveView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AdminPracticeMoveSerializer",)
    ),
    "apps.content.practice_views.PracticeCheckView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PracticeCheckSerializer",)
    ),
    "apps.content.practice_views.PracticeHintView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.practice_views.PracticeSetView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.sheet_summary_views.DocumentSummaryCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("SummaryCreateSerializer",)
    ),
    "apps.content.sheet_summary_views.SheetSummaryCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.sheet_summary_views.SheetSummaryDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("SummaryUpdateSerializer",)
    ),
    "apps.content.study_assistance_views.AdminStudyAssistanceDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.study_assistance_views.AdminStudyAssistanceView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("AdminAssistanceQuerySerializer", "AdminAssistanceSerializer"),
    ),
    "apps.content.study_assistance_views.DocumentStudyAssistanceView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AssistanceQuerySerializer",)
    ),
    "apps.content.study_assistance_views.StudyAssistanceSavedView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("AssistanceSaveSerializer",)
    ),
    "apps.content.views.ArchiveLearningObjectView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.CatalogAddedSubjectCollectionView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.CatalogDocumentResolveView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.CatalogMaterialListView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.CatalogMixedQuestionsView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.CatalogQuestionMaterialListView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.CatalogSheetQuestionAnswerView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.CatalogSheetQuestionListView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.CatalogSheetQuestionRetryView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.CatalogWorkspaceView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.ManagementLearningObjectDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("LearningObjectUpdateSerializer", "ManagementLearningObjectSerializer"),
    ),
    "apps.content.views.PublicLearningObjectDetailView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer, view_serializers=("PublicLearningObjectSerializer",)
    ),
    "apps.content.views.PublishLearningObjectView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.RecentCatalogWorkspacesView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer
    ),
    "apps.content.views.RejectLearningObjectView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("ManagementLearningObjectSerializer", "RejectActionSerializer"),
    ),
    "apps.content.views.SubmitLearningObjectView": ViewSchemaSpec(osers.CatalogPayloadSerializer),
    "apps.content.views.TransferLearningObjectView": ViewSchemaSpec(
        osers.CatalogPayloadSerializer,
        view_serializers=("ManagementLearningObjectSerializer", "TransferActionSerializer"),
    ),
    "apps.cosmetics.store_views.AdminLockCoinPolicyView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("PolicyUpdateSerializer",)
    ),
    "apps.cosmetics.store_views.StoreRulesView": ViewSchemaSpec(osers.CommercePayloadSerializer),
    "apps.cosmetics.store_views.StoreSummaryView": ViewSchemaSpec(osers.CommercePayloadSerializer),
    "apps.cosmetics.store_views.StoreThemeApplyView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("ApplyThemeSerializer",)
    ),
    "apps.cosmetics.store_views.StoreThemePurchaseView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("PurchaseThemeSerializer",)
    ),
    "apps.cosmetics.store_views.StoreThemesView": ViewSchemaSpec(osers.CommercePayloadSerializer),
    "apps.discovery.views.SearchView": ViewSchemaSpec(osers.DiscoverySearchPayloadSerializer),
    "apps.entitlements.views.AdminManualEntitlementView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=("EntitlementGrantSerializer", "ManualGrantSerializer"),
    ),
    "apps.entitlements.views.PaywallOpenedEventView": ViewSchemaSpec(
        osers.CommercePayloadSerializer
    ),
    "apps.feedback.views.AdminFeedbackDetailView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("FeedbackUpdateSerializer",)
    ),
    "apps.feedback.views.AdminFeedbackListView": ViewSchemaSpec(osers.CommunityPayloadSerializer),
    "apps.feedback.views.FeedbackCollectionView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("FeedbackCreateSerializer",)
    ),
    "apps.files.views.ManagedFileDeliveryView": ViewSchemaSpec(osers.StatusResponseSerializer),
    "apps.files.views.ManagedFileScanDecisionView": ViewSchemaSpec(
        osers.StatusResponseSerializer,
        view_serializers=("FileScanDecisionSerializer", "ManagedFileSerializer"),
    ),
    "apps.files.views.ManagedFileUploadView": ViewSchemaSpec(
        osers.StatusResponseSerializer,
        view_serializers=("FileUploadSerializer", "ManagedFileSerializer"),
    ),
    "apps.focus.social_views.TeamInvitationResponseView": ViewSchemaSpec(
        osers.FocusPayloadSerializer
    ),
    "apps.focus.social_views.TeamInvitationsView": ViewSchemaSpec(osers.FocusPayloadSerializer),
    "apps.focus.views.ActiveStudyContinueView": ViewSchemaSpec(osers.FocusPayloadSerializer),
    "apps.focus.views.LockInTaskToggleView": ViewSchemaSpec(osers.FocusPayloadSerializer),
    "apps.focus.views.LockInTeamActionView": ViewSchemaSpec(
        osers.FocusPayloadSerializer, view_serializers=("LockInTeamMemberActionSerializer",)
    ),
    "apps.focus.views.LockInTeamDetailView": ViewSchemaSpec(
        osers.FocusPayloadSerializer, view_serializers=("LockInTeamUpdateSerializer",)
    ),
    "apps.focus.views.ManagedActiveStudyAnswerView": ViewSchemaSpec(
        osers.FocusPayloadSerializer, view_serializers=("ManagedActiveStudyAnswerSerializer",)
    ),
    "apps.focus.views.ManagedActiveStudyQuestionsView": ViewSchemaSpec(
        osers.FocusPayloadSerializer
    ),
    "apps.focus.views.ManagedActiveStudyRunView": ViewSchemaSpec(
        osers.FocusPayloadSerializer,
        view_serializers=(
            "ManagedActiveStudyPomodoroClockSerializer",
            "ManagedActiveStudyReadingSerializer",
        ),
    ),
    "apps.focus.views.ManagedActiveStudyStartView": ViewSchemaSpec(
        osers.FocusPayloadSerializer, view_serializers=("ManagedActiveStudyStartSerializer",)
    ),
    "apps.focus.views.ManagedActiveStudySubmitView": ViewSchemaSpec(
        osers.FocusPayloadSerializer, view_serializers=("ManagedActiveStudySubmitSerializer",)
    ),
    "apps.intelligence.p2_views.AdminDecisionPolicyPublishView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.intelligence.p2_views.StudentAdaptiveStrategyResetView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.intelligence.p2_views.StudentPersonalBundleItemCompleteView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.intelligence.p2_views.StudentPlanPatchRollbackView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.intelligence.views.AdminOutboxRetryView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminCanonicalConceptCollectionView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminCanonicalConceptDetailView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminCanonicalConceptMergeView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminCanonicalConceptPublishView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminConceptAliasCollectionView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminConceptAliasReviewView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminConceptRelationApproveView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminConceptRelationCollectionView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminConceptRelationRejectView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminContentAnchorCollectionView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminContentAnchorReviewView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.knowledge.graph_views.AdminLegacyConceptLinkView": ViewSchemaSpec(
        osers.IntelligencePayloadSerializer
    ),
    "apps.moderation.views.ModerationAuditView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("ModerationAuditSerializer",)
    ),
    "apps.moderation.views.ReportAssignView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("ModeratorReportSerializer", "ReportAssignSerializer"),
    ),
    "apps.moderation.views.ReportDetailView": ViewSchemaSpec(osers.CommunityPayloadSerializer),
    "apps.moderation.views.ReportListView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer, view_serializers=("ReportWriteSerializer",)
    ),
    "apps.moderation.views.ReportTransitionView": ViewSchemaSpec(
        osers.CommunityPayloadSerializer,
        view_serializers=("ModeratorReportSerializer", "ReportTransitionSerializer"),
    ),
    "apps.notifications.push_views.PushSubscriptionView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=("PushEndpointSerializer", "PushSubscriptionSerializer"),
    ),
    "apps.notifications.push_views.PushTestView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("PushEndpointSerializer",)
    ),
    "apps.offline.views.OfflineActiveStudyView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.offline.views.OfflineLeaseView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.offline.views.OfflineManifestView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.offline.views.OfflineQuestionsView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.offline.views.OfflineReviewView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.offline.views.OfflineSyncView": ViewSchemaSpec(osers.OfflinePayloadSerializer),
    "apps.payments.production_wallet.ProductionWalletSummaryView": ViewSchemaSpec(
        osers.CommercePayloadSerializer
    ),
    "apps.payments.telegram_views.TelegramWebhookView": ViewSchemaSpec(
        osers.CommercePayloadSerializer
    ),
    "apps.payments.views.LockinCodePreviewView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("LockinCodePreviewRequestSerializer",)
    ),
    "apps.payments.views.LockinCodeRedeemView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=(
            "LockinCodeRedeemRequestSerializer",
            "LockinCodeRedemptionSerializer",
            "SubscriptionSerializer",
        ),
    ),
    "apps.payments.views.ManualInstallmentPaymentView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("ManualInstallmentRequestSerializer",)
    ),
    "apps.payments.views.ManualLibyanaPaymentView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("ManualRechargeRequestSerializer",)
    ),
    "apps.payments.views.PaymentIntentView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=("PaymentIntentSerializer", "PaymentSerializer"),
    ),
    "apps.product_catalog.views.ProductCatalogView": ViewSchemaSpec(
        osers.CommercePayloadSerializer, view_serializers=("ProductSerializer",)
    ),
    "apps.progress.views.BookmarkDetailView": ViewSchemaSpec(osers.ProgressPayloadSerializer),
    "apps.progress.views.CatalogBookmarkDetailView": ViewSchemaSpec(
        osers.ProgressPayloadSerializer, view_serializers=("BookmarkSerializer",)
    ),
    "apps.progress.views.LearningDashboardView": ViewSchemaSpec(osers.ProgressPayloadSerializer),
    "apps.progress.views.LearningProgressDetailView": ViewSchemaSpec(
        osers.ProgressPayloadSerializer,
        view_serializers=("LearningProgressSerializer", "LearningProgressUpdateSerializer"),
    ),
    "apps.progress.views.LessonCompleteView": ViewSchemaSpec(
        osers.ProgressPayloadSerializer, view_serializers=("LessonCompleteSerializer",)
    ),
    "apps.provider_integrations.views.ProviderWebhookView": ViewSchemaSpec(
        osers.CommercePayloadSerializer
    ),
    "apps.public_site.editor.PublicSiteEdition": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.public_site.editor.PublicSitePreview": ViewSchemaSpec(
        osers.AdminOperationsPayloadSerializer
    ),
    "apps.questions.admin_views.AdminQuestionBulkActionView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("QuestionBulkActionSerializer",)
    ),
    "apps.questions.admin_views.AdminQuestionImportHistoryView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.admin_views.AdminQuestionImportUndoView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("QuestionImportUndoSerializer",)
    ),
    "apps.questions.admin_views.AdminQuestionImportValidateView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("QuestionImportValidateSerializer",)
    ),
    "apps.questions.admin_views.AdminQuestionImportView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("QuestionImportCommitSerializer",)
    ),
    "apps.questions.admin_views.AdminSheetQuestionListView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.views.ManagementQuestionDetailView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer,
        view_serializers=("QuestionManagementSerializer", "QuestionUpdateSerializer"),
    ),
    "apps.questions.views.PublishQuestionView": ViewSchemaSpec(osers.QuestionPayloadSerializer),
    "apps.questions.views.RejectQuestionView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer,
        view_serializers=("QuestionManagementSerializer", "RejectQuestionSerializer"),
    ),
    "apps.questions.views.RetireQuestionView": ViewSchemaSpec(osers.QuestionPayloadSerializer),
    "apps.questions.views.SubmitQuestionView": ViewSchemaSpec(osers.QuestionPayloadSerializer),
    "apps.questions.written_exam_admin.AdminExamAttemptsView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_admin.AdminExamBulkView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer,
        view_serializers=("BulkPublicationSerializer",),
        binary_methods=("POST",),
    ),
    "apps.questions.written_exam_admin.AdminExamCreateView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer,
        view_serializers=("ExamEditorSerializer", "ExamImportSerializer"),
    ),
    "apps.questions.written_exam_admin.AdminExamDetailView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("ExamEditorSerializer",)
    ),
    "apps.questions.written_exam_admin.AdminExamGradeView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("ReviewGradeSerializer",)
    ),
    "apps.questions.written_exam_admin.AdminExamPreviewStatusView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_admin.AdminExamPreviewView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("GradePreviewSerializer",)
    ),
    "apps.questions.written_exam_admin.AdminExamSettingsView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("SettingsSerializer",)
    ),
    "apps.questions.written_exam_admin.AdminExamSheetsView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_admin.AdminExamSubjectsView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_views.ExamDirectoryView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_views.ExamHistoryView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_views.ExamRetryView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_views.ExamSessionView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("DraftSerializer",)
    ),
    "apps.questions.written_exam_views.ExamStartView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("StartSerializer",)
    ),
    "apps.questions.written_exam_views.ExamSubjectView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_exam_views.ExamSubmitView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("SubmitSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenBankView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("QuestionSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenGradeView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("ReviewSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenImportValidateView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("WrittenImportSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenImportView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("WrittenImportSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenPublicationView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("PublicationSerializer",)
    ),
    "apps.questions.written_views.AdminWrittenReviewView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("ReviewListSerializer",)
    ),
    "apps.questions.written_views.WrittenAnswerView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer, view_serializers=("AnswerSerializer",)
    ),
    "apps.questions.written_views.WrittenDirectoryView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.questions.written_views.WrittenSubjectView": ViewSchemaSpec(
        osers.QuestionPayloadSerializer
    ),
    "apps.refunds.claim_views.MyRefundClaimDetailsView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=("ClaimSerializer", "ContactSerializer", "StrictSerializer"),
    ),
    "apps.refunds.views.AdminRefundRequestView": ViewSchemaSpec(
        osers.CommercePayloadSerializer,
        view_serializers=("RefundRequestSerializer", "RefundSerializer"),
    ),
    "apps.review.views.DailyReviewView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.review.views.QuestionAttemptView": ViewSchemaSpec(
        osers.ReviewPayloadSerializer, view_serializers=("QuestionAttemptWriteSerializer",)
    ),
    "apps.review.views.ReviewBankAnswerView": ViewSchemaSpec(
        osers.ReviewPayloadSerializer, view_serializers=("ReviewAnswerWriteSerializer",)
    ),
    "apps.review.views.ReviewBankSubjectView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.review.views.ReviewBankView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.review.views.ReviewQueueView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.review.views.ReviewSourceView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.review.views.WeeklyRecallAnswerView": ViewSchemaSpec(
        osers.ReviewPayloadSerializer, view_serializers=("ReviewAnswerWriteSerializer",)
    ),
    "apps.review.views.WeeklyRecallView": ViewSchemaSpec(osers.ReviewPayloadSerializer),
    "apps.study_plans.admin_views.AdminStudyPlanAITelemetryView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.admin_views.AdminStudyPlanConfigActionView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.admin_views.AdminStudyPlanConfigsView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.admin_views.AdminStudyPlanDifficultiesView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.admin_views.AdminStudyPlanRolloutsView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.v3_views.V3AnalysisRefreshView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.v3_views.V3PlanResumeView": ViewSchemaSpec(osers.StudyPlanPayloadSerializer),
    "apps.study_plans.v3_views.V3ProfilePrivacyResetView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.v3_views.V3PullNextView": ViewSchemaSpec(osers.StudyPlanPayloadSerializer),
    "apps.study_plans.v3_views.V3ReadingTrackingView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer, view_serializers=("V3ReadingTrackingSerializer",)
    ),
    "apps.study_plans.v3_views.V3ReplanView": ViewSchemaSpec(osers.StudyPlanPayloadSerializer),
    "apps.study_plans.v3_views.V3TaskCompleteManualView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer
    ),
    "apps.study_plans.v3_views.V3TaskRestoreView": ViewSchemaSpec(osers.StudyPlanPayloadSerializer),
    "apps.study_plans.views.StudyPlanItemCollectionView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer, view_serializers=("StudyPlanItemWriteSerializer",)
    ),
    "apps.study_plans.views.StudyPlanItemDetailView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer, view_serializers=("StudyPlanItemUpdateSerializer",)
    ),
    "apps.study_plans.views.StudyPlanView": ViewSchemaSpec(
        osers.StudyPlanPayloadSerializer, view_serializers=("StudyPlanRangeSerializer",)
    ),
    "apps.xp.views.XpSummaryView": ViewSchemaSpec(osers.ProgressPayloadSerializer),
}


def _resolve_view_serializer(
    module_name: str, names: tuple[str, ...]
) -> type[serializers.BaseSerializer[Any]] | None:
    if not names:
        return None
    mod = importlib.import_module(module_name)
    for name in names:
        candidate = getattr(mod, name, None)
        if isinstance(candidate, type) and issubclass(candidate, serializers.BaseSerializer):
            return candidate
    return None


class LockinAutoSchema(AutoSchema):
    """Resolve concrete DRF serializers for registered legacy APIViews."""

    def get_operation_id(self) -> str:
        operation_id: str = super().get_operation_id()
        # Keep canonical and compatibility routes distinct in generated clients.
        if self.path.startswith("/api/v1/offline/") and not self.path.endswith("/"):
            return f"{operation_id}_legacy"
        return operation_id

    def _legacy_spec(self) -> ViewSchemaSpec | None:
        cls = self.view.__class__
        fqn = f"{cls.__module__}.{cls.__name__}"
        spec = LEGACY_VIEW_SCHEMAS.get(fqn)
        if spec is not None:
            return spec
        # Native adapter classes inherit the browser handler/serializer contract
        # unchanged; only authentication_classes differ.
        if cls.__module__ == "apps.accounts.mobile_views" and len(cls.__bases__) == 1:
            parent = cls.__bases__[0]
            if parent.__module__ == "apps.accounts.views":
                return LEGACY_VIEW_SCHEMAS.get(f"{parent.__module__}.{parent.__name__}")
        return None

    def _get_serializer(self) -> Any:
        # Honor explicit serializer_class or get_serializer_class first.
        if getattr(self.view, "serializer_class", None) is not None:
            return super()._get_serializer()  # type: ignore[no-untyped-call]
        if hasattr(self.view, "get_serializer_class"):
            return super()._get_serializer()  # type: ignore[no-untyped-call]
        spec = self._legacy_spec()
        if spec is None:
            # Do NOT suppress errors for new unannotated views.
            return super()._get_serializer()  # type: ignore[no-untyped-call]
        if self.method.upper() in spec.binary_methods:
            return OpenApiTypes.BINARY
        cls = self.view.__class__
        resolved = _resolve_view_serializer(cls.__module__, spec.view_serializers)
        if resolved is None and cls.__module__ == "apps.accounts.mobile_views":
            parent = cls.__bases__[0]
            if parent.__module__ == "apps.accounts.views":
                resolved = _resolve_view_serializer(parent.__module__, spec.view_serializers)
        if resolved is not None:
            return resolved()
        return spec.domain_serializer()
