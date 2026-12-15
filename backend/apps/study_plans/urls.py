from django.urls import path

from .admin_views import (
    AdminStudyPlanAITelemetryView,
    AdminStudyPlanConfigActionView,
    AdminStudyPlanConfigsView,
    AdminStudyPlanDifficultiesView,
    AdminStudyPlanOperationsView,
    AdminStudyPlanOverviewView,
    AdminStudyPlanRolloutsView,
)
from .exam_admin_views import (
    AdminExamPeriodDetailView,
    AdminExamPeriodsView,
    AdminExamSubjectView,
)
from .v2_views import (
    StudentExamListView,
    StudentLearningSnapshotView,
    StudentPlanApplyView,
    StudentPlanChangesView,
    StudentReadingPlanPreviewView,
    StudentReadingProgressView,
    StudentTaskProgressView,
)
from .v3_views import (
    V3AnalysisRefreshView,
    V3AnalyticsView,
    V3AssistantConfirmView,
    V3AssistantMessageView,
    V3AssistantStatusView,
    V3AvailabilityView,
    V3CalendarView,
    V3PlanCollectionView,
    V3PlanDetailView,
    V3PlanFeasibilityPreviewView,
    V3PlanPauseView,
    V3PlanResumeView,
    V3PoolView,
    V3ProfilePrivacyResetView,
    V3PullNextView,
    V3ReadingTrackingView,
    V3ReplanView,
    V3RevisionListView,
    V3RevisionRollbackView,
    V3TaskCompleteManualView,
    V3TaskDeferView,
    V3TaskDismissView,
    V3TaskProgressView,
    V3TaskReplaceView,
    V3TaskRestoreView,
    V3TaskUpdateView,
    V3TodayView,
)
from .views import (
    StudyPlanGenerateView,
    StudyPlanItemCollectionView,
    StudyPlanItemDetailView,
    StudyPlanPreviewView,
    StudyPlanProfileView,
    StudyPlanView,
)

app_name = "study_plans"

urlpatterns = [
    # Admin 3.0 Study Plan Control Center routes
    path(
        "operations/admin/study-plan/exam-periods",
        AdminExamPeriodsView.as_view(),
        name="admin-sp3-exam-periods",
    ),
    path(
        "operations/admin/study-plan/exam-periods/<uuid:period_id>",
        AdminExamPeriodDetailView.as_view(),
        name="admin-sp3-exam-period-detail",
    ),
    path(
        "operations/admin/study-plan/exam-periods/<uuid:period_id>/subjects/<uuid:subject_id>",
        AdminExamSubjectView.as_view(),
        name="admin-sp3-exam-subject",
    ),
    path(
        "operations/admin/study-plan/overview",
        AdminStudyPlanOverviewView.as_view(),
        name="admin-sp3-overview",
    ),
    path(
        "operations/admin/study-plan/difficulties",
        AdminStudyPlanDifficultiesView.as_view(),
        name="admin-sp3-difficulties",
    ),
    path(
        "operations/admin/study-plan/configs",
        AdminStudyPlanConfigsView.as_view(),
        name="admin-sp3-configs",
    ),
    path(
        "operations/admin/study-plan/configs/<uuid:config_id>/<str:action_name>",
        AdminStudyPlanConfigActionView.as_view(),
        name="admin-sp3-config-action",
    ),
    path(
        "operations/admin/study-plan/rollouts",
        AdminStudyPlanRolloutsView.as_view(),
        name="admin-sp3-rollouts",
    ),
    path(
        "operations/admin/study-plan/ai-telemetry",
        AdminStudyPlanAITelemetryView.as_view(),
        name="admin-sp3-ai-telemetry",
    ),
    path(
        "operations/admin/study-plan/operations",
        AdminStudyPlanOperationsView.as_view(),
        name="admin-sp3-operations",
    ),
    # Study Plan 3.0 routes
    path("study-plan/v3/availability", V3AvailabilityView.as_view(), name="v3-availability"),
    path("study-plan/v3/plans", V3PlanCollectionView.as_view(), name="v3-plans"),
    path(
        "study-plan/v3/plans/preview-feasibility",
        V3PlanFeasibilityPreviewView.as_view(),
        name="v3-plan-feasibility",
    ),
    path("study-plan/v3/plans/<uuid:plan_id>", V3PlanDetailView.as_view(), name="v3-plan-detail"),
    path(
        "study-plan/v3/plans/<uuid:plan_id>/pause",
        V3PlanPauseView.as_view(),
        name="v3-plan-pause",
    ),
    path(
        "study-plan/v3/plans/<uuid:plan_id>/resume",
        V3PlanResumeView.as_view(),
        name="v3-plan-resume",
    ),
    path("study-plan/v3/today", V3TodayView.as_view(), name="v3-today"),
    path("study-plan/v3/today/pull-next", V3PullNextView.as_view(), name="v3-today-pull-next"),
    path("study-plan/v3/replan", V3ReplanView.as_view(), name="v3-replan"),
    path("study-plan/v3/calendar", V3CalendarView.as_view(), name="v3-calendar"),
    path("study-plan/v3/pool", V3PoolView.as_view(), name="v3-pool"),
    path(
        "study-plan/v3/tasks/<uuid:task_id>",
        V3TaskUpdateView.as_view(),
        name="v3-task-update",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/dismiss",
        V3TaskDismissView.as_view(),
        name="v3-task-dismiss",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/restore",
        V3TaskRestoreView.as_view(),
        name="v3-task-restore",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/defer",
        V3TaskDeferView.as_view(),
        name="v3-task-defer",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/replace",
        V3TaskReplaceView.as_view(),
        name="v3-task-replace",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/complete-manual",
        V3TaskCompleteManualView.as_view(),
        name="v3-task-complete-manual",
    ),
    path(
        "study-plan/v3/tasks/<uuid:task_id>/progress",
        V3TaskProgressView.as_view(),
        name="v3-task-progress",
    ),
    path(
        "study-plan/v3/tracking/reading",
        V3ReadingTrackingView.as_view(),
        name="v3-reading-tracking",
    ),
    path("study-plan/v3/revisions", V3RevisionListView.as_view(), name="v3-revisions"),
    path(
        "study-plan/v3/revisions/<uuid:revision_id>/rollback",
        V3RevisionRollbackView.as_view(),
        name="v3-revision-rollback",
    ),
    path("study-plan/v3/analytics", V3AnalyticsView.as_view(), name="v3-analytics"),
    path(
        "study-plan/v3/analytics/refresh",
        V3AnalysisRefreshView.as_view(),
        name="v3-analytics-refresh",
    ),
    path(
        "study-plan/v3/profile/reset",
        V3ProfilePrivacyResetView.as_view(),
        name="v3-profile-reset",
    ),
    path(
        "study-plan/v3/assistant/status",
        V3AssistantStatusView.as_view(),
        name="v3-assistant-status",
    ),
    path(
        "study-plan/v3/assistant/message",
        V3AssistantMessageView.as_view(),
        name="v3-assistant-message",
    ),
    path(
        "study-plan/v3/assistant/confirm",
        V3AssistantConfirmView.as_view(),
        name="v3-assistant-confirm",
    ),
    # Study Plan v2 routes
    path(
        "study-plan/v2/exams/<uuid:period_id>/reading-progress",
        StudentReadingProgressView.as_view(),
        name="v2-reading-progress",
    ),
    path(
        "study-plan/items/<uuid:item_id>/progress",
        StudentTaskProgressView.as_view(),
        name="task-progress",
    ),
    path(
        "study-plan/v2/exams/<uuid:period_id>/apply",
        StudentPlanApplyView.as_view(),
        name="v2-apply",
    ),
    path(
        "study-plan/v2/exams/<uuid:period_id>/reading-preview",
        StudentReadingPlanPreviewView.as_view(),
        name="v2-reading-preview",
    ),
    path(
        "study-plan/v2/exams/<uuid:period_id>/changes",
        StudentPlanChangesView.as_view(),
        name="v2-changes",
    ),
    path("study-plan/v2/exams", StudentExamListView.as_view(), name="v2-exams"),
    path(
        "study-plan/v2/exams/<uuid:period_id>/snapshot",
        StudentLearningSnapshotView.as_view(),
        name="v2-snapshot",
    ),
    path("study-plan", StudyPlanView.as_view(), name="plan"),
    path("study-plan/profile", StudyPlanProfileView.as_view(), name="profile"),
    path("study-plan/preview", StudyPlanPreviewView.as_view(), name="preview"),
    path("study-plan/generate", StudyPlanGenerateView.as_view(), name="generate"),
    path("study-plan/items", StudyPlanItemCollectionView.as_view(), name="items"),
    path("study-plan/items/<uuid:item_id>", StudyPlanItemDetailView.as_view(), name="item"),
]
