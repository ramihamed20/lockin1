from collections.abc import Iterator, Sequence

from django.db.models import F, Q, QuerySet
from django.utils import timezone

from apps.content.editions import UNIVERSITY
from apps.content.models import CatalogDocument, CatalogSubject, LearningObjectVersion
from apps.content.selectors import published_learning_objects
from apps.files.services import managed_file_delivery_ready

from .models import BotCohort, Bulletin


def listed_cohorts() -> QuerySet[BotCohort]:
    return (
        BotCohort.objects.filter(
            is_listed=True, cohort__is_active=True, cohort__program__is_active=True
        )
        .select_related("cohort__program")
        .order_by("university", "cohort__program__position", "cohort__position", "id")
    )


def subjects_for(cohort: BotCohort) -> QuerySet[CatalogSubject]:
    return (
        CatalogSubject.objects.filter(cohort_id=cohort.cohort_id, is_active=True)
        .select_related("source_node")
        .order_by("position", "title", "id")
    )


def published_documents(subjects: Sequence[CatalogSubject]) -> QuerySet[CatalogDocument]:
    scope = Q(pk__in=[])
    for subject in subjects:
        if subject.source_node is not None:
            scope |= Q(
                material_slug=subject.material_slug,
                version__academic_node__path__startswith=subject.source_node.path,
            )
    available_sheets = published_learning_objects(
        content_type=LearningObjectVersion.ContentType.PDF
    )
    return CatalogDocument.objects.filter(
        scope,
        edition=UNIVERSITY,
        is_active=True,
        version_id=F("version__learning_object__published_version_id"),
        version__learning_object_id__in=available_sheets.order_by().values("id"),
    ).select_related("managed_file", "version__learning_object")


def deliverable_documents(documents: QuerySet[CatalogDocument]) -> Iterator[CatalogDocument]:
    return (
        document
        for document in documents.iterator(chunk_size=100)
        if managed_file_delivery_ready(document.managed_file)
    )


def bulletins_for(kind: str, cohort: BotCohort | None) -> QuerySet[Bulletin]:
    audience = Q(cohort__isnull=True)
    if cohort is not None:
        audience |= Q(cohort=cohort)
    return Bulletin.objects.filter(audience, kind=kind, published_at__lte=timezone.now())
