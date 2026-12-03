"""URL routes for Lock-in Intelligence P1 Student & Admin 3.0 APIs."""

from django.urls import path

from .views import (
    AdminIntelligenceOverviewView,
    AdminOutboxRetryView,
    AdminQualityFlagDismissView,
    AdminQualityFlagListCreateView,
    AdminQualityFlagQuarantineView,
    AdminQualityFlagResolveView,
    AdminQuestionIssueReportsView,
    IntelligenceStatusView,
    StudentConceptDetailView,
    StudentLearningMemoryView,
    StudentMemoryExportView,
    StudentMemoryProfileView,
    StudentMemoryResetView,
)

urlpatterns = [
    # Student-facing Learning Memory & Privacy APIs
    path("intelligence/status", IntelligenceStatusView.as_view(), name="intelligence-status"),
    path("intelligence/memory", StudentLearningMemoryView.as_view(), name="intelligence-memory"),
    path(
        "intelligence/memory/profile",
        StudentMemoryProfileView.as_view(),
        name="intelligence-memory-profile",
    ),
    path(
        "intelligence/memory/export",
        StudentMemoryExportView.as_view(),
        name="intelligence-memory-export",
    ),
    path(
        "intelligence/memory/reset",
        StudentMemoryResetView.as_view(),
        name="intelligence-memory-reset",
    ),
    path(
        "intelligence/concepts/<uuid:concept_id>",
        StudentConceptDetailView.as_view(),
        name="intelligence-concept-detail",
    ),
    # Admin 3.0 Content Quality & Outbox Observability APIs
    path(
        "operations/admin/intelligence/overview",
        AdminIntelligenceOverviewView.as_view(),
        name="admin-intelligence-overview",
    ),
    path(
        "operations/admin/intelligence/outbox/<uuid:outbox_id>/retry",
        AdminOutboxRetryView.as_view(),
        name="admin-intelligence-outbox-retry",
    ),
    path(
        "operations/admin/intelligence/quality-flags",
        AdminQualityFlagListCreateView.as_view(),
        name="admin-intelligence-quality-flags",
    ),
    path(
        "operations/admin/intelligence/quality-flags/<uuid:flag_id>/quarantine",
        AdminQualityFlagQuarantineView.as_view(),
        name="admin-intelligence-quality-flag-quarantine",
    ),
    path(
        "operations/admin/intelligence/quality-flags/<uuid:flag_id>/resolve",
        AdminQualityFlagResolveView.as_view(),
        name="admin-intelligence-quality-flag-resolve",
    ),
    path(
        "operations/admin/intelligence/quality-flags/<uuid:flag_id>/dismiss",
        AdminQualityFlagDismissView.as_view(),
        name="admin-intelligence-quality-flag-dismiss",
    ),
    path(
        "operations/admin/intelligence/issue-reports",
        AdminQuestionIssueReportsView.as_view(),
        name="admin-intelligence-issue-reports",
    ),
]
