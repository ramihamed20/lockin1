from django.urls import path
from rest_framework.permissions import IsAuthenticated

from .paper_workspace_views import (
    LofiSceneAdminView,
    LofiSceneOrderAdminView,
    LofiScenesAdminView,
    LofiScenesView,
    PaperWorkspaceYouTubeSearchView,
)
from .rescue_views import RescueSessionView, RescueSuggestionsView
from .social_views import InviteFriendView, TeamInvitationResponseView, TeamInvitationsView
from .views import (
    ActiveStudyContinueView,
    ActiveStudyQuizView,
    ActiveStudyStartView,
    FocusAnnotationsView,
    FocusDocumentView,
    FocusSessionActionView,
    FocusSessionListCreateView,
    FocusWorkspaceStateView,
    LockInActionView,
    LockInAvailabilityView,
    LockInBootstrapView,
    LockInGoalView,
    LockInLeaderboardView,
    LockInNoteView,
    LockInSessionView,
    LockInTasksView,
    LockInTaskToggleView,
    LockInTeamActionView,
    LockInTeamDetailView,
    LockInTeamImageView,
    LockInTeamJoinView,
    LockInTeamMessagesView,
    LockInTeamsView,
    ManagedActiveStudyAnswerView,
    ManagedActiveStudyAvailabilityView,
    ManagedActiveStudyQuestionsView,
    ManagedActiveStudyRunView,
    ManagedActiveStudyStartView,
    ManagedActiveStudySubmitView,
)

app_name = "focus"

urlpatterns = [
    path(
        "focus/curriculum-study/sheets/<uuid:sheet_id>",
        ManagedActiveStudyAvailabilityView.as_view(
            pilot=True, permission_classes=[IsAuthenticated]
        ),
    ),
    path(
        "focus/curriculum-study/start",
        ManagedActiveStudyStartView.as_view(pilot=True, permission_classes=[IsAuthenticated]),
    ),
    path(
        "focus/curriculum-study/<uuid:run_id>/questions",
        ManagedActiveStudyQuestionsView.as_view(pilot=True, permission_classes=[IsAuthenticated]),
    ),
    path(
        "focus/curriculum-study/<uuid:run_id>/answer",
        ManagedActiveStudyAnswerView.as_view(pilot=True, permission_classes=[IsAuthenticated]),
    ),
    path(
        "focus/curriculum-study/<uuid:run_id>/submit",
        ManagedActiveStudySubmitView.as_view(pilot=True, permission_classes=[IsAuthenticated]),
    ),
    path(
        "focus/curriculum-study/<uuid:run_id>/<str:action>",
        ManagedActiveStudyRunView.as_view(pilot=True, permission_classes=[IsAuthenticated]),
    ),
    path("focus/lock-in/invitations", TeamInvitationsView.as_view()),
    path(
        "focus/lock-in/invitations/<uuid:invitation_id>/<str:action>",
        TeamInvitationResponseView.as_view(),
    ),
    path("focus/lock-in/teams/<uuid:team_id>/invitations", InviteFriendView.as_view()),
    path("focus/rescue/suggestions", RescueSuggestionsView.as_view()),
    path("focus/rescue/sessions/<uuid:session_id>", RescueSessionView.as_view()),
    path("focus/active-study/start", ActiveStudyStartView.as_view(), name="active-study-start"),
    path(
        "focus/active-study/<uuid:run_id>/quiz",
        ActiveStudyQuizView.as_view(),
        name="active-study-quiz",
    ),
    path(
        "focus/active-study/<uuid:run_id>/continue",
        ActiveStudyContinueView.as_view(),
        name="active-study-continue",
    ),
    path(
        "focus/managed-active-study/sheets/<uuid:sheet_id>",
        ManagedActiveStudyAvailabilityView.as_view(),
        name="managed-active-study-availability",
    ),
    path(
        "focus/managed-active-study/start",
        ManagedActiveStudyStartView.as_view(),
        name="managed-active-study-start",
    ),
    path("focus/paper-workspace/scenes", LofiScenesView.as_view(), name="lofi-scenes"),
    path(
        "focus/paper-workspace/youtube-search",
        PaperWorkspaceYouTubeSearchView.as_view(),
        name="paper-workspace-youtube-search",
    ),
    path(
        "operations/admin/lofi-scenes",
        LofiScenesAdminView.as_view(),
        name="lofi-scenes-admin",
    ),
    path(
        "operations/admin/lofi-scenes/order",
        LofiSceneOrderAdminView.as_view(),
        name="lofi-scenes-admin-order",
    ),
    path(
        "operations/admin/lofi-scenes/<uuid:scene_id>",
        LofiSceneAdminView.as_view(),
        name="lofi-scene-admin",
    ),
    path(
        "focus/managed-active-study/<uuid:run_id>/questions",
        ManagedActiveStudyQuestionsView.as_view(),
        name="managed-active-study-questions",
    ),
    path(
        "focus/managed-active-study/<uuid:run_id>/answer",
        ManagedActiveStudyAnswerView.as_view(),
        name="managed-active-study-answer",
    ),
    path(
        "focus/managed-active-study/<uuid:run_id>/submit",
        ManagedActiveStudySubmitView.as_view(),
        name="managed-active-study-submit",
    ),
    path(
        "focus/managed-active-study/<uuid:run_id>/<str:action>",
        ManagedActiveStudyRunView.as_view(),
        name="managed-active-study-action",
    ),
    path(
        "focus/documents/<uuid:document_version_id>",
        FocusDocumentView.as_view(),
        name="focus-document",
    ),
    path(
        "focus/documents/<uuid:document_version_id>/annotations",
        FocusAnnotationsView.as_view(),
        name="focus-annotations",
    ),
    path("focus/sessions", FocusSessionListCreateView.as_view(), name="focus-sessions"),
    path("focus/lock-in/availability", LockInAvailabilityView.as_view()),
    path("focus/lock-in", LockInBootstrapView.as_view()),
    path("focus/lock-in/teams", LockInTeamsView.as_view()),
    path("focus/lock-in/leaderboard", LockInLeaderboardView.as_view()),
    path("focus/lock-in/teams/<uuid:team_id>/image", LockInTeamImageView.as_view()),
    path("focus/lock-in/teams/join", LockInTeamJoinView.as_view()),
    path("focus/lock-in/teams/<uuid:team_id>", LockInTeamDetailView.as_view()),
    path("focus/lock-in/teams/<uuid:team_id>/messages", LockInTeamMessagesView.as_view()),
    path("focus/lock-in/teams/<uuid:team_id>/<str:action>", LockInTeamActionView.as_view()),
    path("focus/lock-in/<uuid:session_id>", LockInSessionView.as_view()),
    path("focus/lock-in/<uuid:session_id>/goal", LockInGoalView.as_view()),
    path("focus/lock-in/<uuid:session_id>/note", LockInNoteView.as_view()),
    path("focus/lock-in/<uuid:session_id>/tasks", LockInTasksView.as_view()),
    path(
        "focus/lock-in/<uuid:session_id>/tasks/<uuid:task_id>/toggle",
        LockInTaskToggleView.as_view(),
    ),
    path(
        "focus/lock-in/<uuid:session_id>/<str:action>",
        LockInActionView.as_view(),
    ),
    path(
        "focus/sessions/<uuid:session_id>/workspace",
        FocusWorkspaceStateView.as_view(),
        name="focus-session-workspace",
    ),
    path(
        "focus/sessions/<uuid:session_id>/<str:action>",
        FocusSessionActionView.as_view(),
        name="focus-session-action",
    ),
]
