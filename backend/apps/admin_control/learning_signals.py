"""Aggregate learning evidence for the current published version of a sheet."""

from datetime import timedelta
from uuid import UUID

from django.db.models import Count, F, Q
from django.utils import timezone
from rest_framework.generics import get_object_or_404
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.administration.catalog import Capability
from apps.administration.permissions import HasOperationalCapability
from apps.content.models import LearningObject
from apps.knowledge.models import ExplainAttempt
from apps.review.models import MistakeEvent


class SheetLearningSignalsView(APIView):
    permission_classes = [HasOperationalCapability]
    required_capability = Capability.ANALYTICS_VIEW

    def get(self, request: Request, sheet_id: UUID) -> Response:
        sheet = get_object_or_404(LearningObject, pk=sheet_id)
        since = timezone.now() - timedelta(days=30)
        concepts = []
        pages = []
        if sheet.published_version_id:
            concepts = list(
                ExplainAttempt.objects.filter(
                    source__concept__sheet=sheet,
                    source__source_version_id=sheet.published_version_id,
                    source__concept__published=True,
                    self_rating__in=("partial", "needs_review", "understood"),
                    created_at__gte=since,
                )
                .values(title=F("source__concept__title"), concept_id=F("source__concept_id"))
                .annotate(
                    rated=Count("id"),
                    needs_review=Count("id", filter=Q(self_rating__in=("partial", "needs_review"))),
                )
                .filter(needs_review__gt=0)
                .order_by("-needs_review", "-rated", "concept_id")[:10]
            )
            pages = list(
                MistakeEvent.objects.filter(
                    answered_at__gte=since,
                    source_reference_snapshot__sheet_id=str(sheet.pk),
                    source_reference_snapshot__version_id=str(sheet.published_version_id),
                    source_reference_snapshot__edition="university",
                    source_page_snapshot__gte=1,
                )
                .values(page=F("source_page_snapshot"))
                .annotate(mistakes=Count("id"))
                .order_by("-mistakes", "page")[:10]
            )
        response = Response({"days": 30, "concepts": concepts, "pages": pages})
        response["Cache-Control"] = "private, no-store"
        return response
