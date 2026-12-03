"""Read-only production/staging diagnostic. Run with Django manage.py shell -c.
Reports catalog-visible page scope, not a real authenticated student request.
"""
import json

from django.db import connection, transaction
from django.db.models import Count, Q

from apps.content.models import CatalogDocument, StudyAssistanceIdea
from apps.content.study_assistance import (
    AssistanceRuleError,
    published_ideas,
    scope_page_count,
)


def audit():
    report = []
    with transaction.atomic():
        with connection.cursor() as cursor:
            cursor.execute("SET TRANSACTION READ ONLY")
        docs = CatalogDocument.objects.filter(is_active=True).filter(
            Q(material_slug__icontains="oral-histology")
            | Q(material_slug__icontains="oral_histology")
            | Q(version__title__icontains="master")
        ).select_related("version", "version__learning_object", "managed_file")
        for doc in docs.iterator():
            version = doc.version
            for view in ("study", "summary"):
                rows = StudyAssistanceIdea.objects.filter(
                    source_version=version, edition=doc.edition, view=view
                )
                total = rows.count()
                if not total:
                    continue
                admin_rows = StudyAssistanceIdea.objects.filter(
                    source_version_id=version.learning_object.current_version_id,
                    edition=doc.edition,
                    view=view,
                )
                item = {
                    "material": doc.material_slug,
                    "title": version.title,
                    "sheet_id": str(version.learning_object_id),
                    "document_id": str(doc.id),
                    "edition": doc.edition,
                    "view": view,
                    "catalog_version": str(version.id),
                    "current_version": str(version.learning_object.current_version_id),
                    "published_version": str(version.learning_object.published_version_id),
                    "file_id": str(doc.managed_file_id),
                    "catalog_scope_total": total,
                    "catalog_scope_published": rows.filter(is_published=True).count(),
                    "admin_current_scope_total": admin_rows.count(),
                    "legacy_admin_first_200_max_page": max(
                        (p for p in admin_rows.values_list("page", flat=True)[:200] if p is not None),
                        default=None,
                    ),
                    "import_scope_exceeds_200": admin_rows.count() > 200,
                }
                try:
                    count = scope_page_count(version=version, edition=doc.edition, view=view)
                    eligible = published_ideas(document=doc, view=view)
                except AssistanceRuleError as exc:
                    item["scope_error"] = str(exc)
                    report.append(item)
                    continue
                published_counts = {
                    row["page"]: row["n"]
                    for row in rows.filter(is_published=True).values("page").annotate(n=Count("id")).order_by()
                }
                item["pdf_pages"] = count
                item["published_general_cards"] = published_counts.get(None, 0)
                item["pages_with_published_cards"] = sorted(
                    p for p in published_counts if p is not None and 1 <= p <= (count or 0)
                )
                item["physical_pages_without_published_cards"] = [
                    p for p in range(1, (count or 0) + 1) if not published_counts.get(p)
                ]
                item["published_cards_outside_pdf"] = sum(
                    n for p, n in published_counts.items() if p is not None and not 1 <= p <= (count or 0)
                )
                item["sample_pages"] = []
                for page in (47, 48, 49, 100, 198):
                    sample = {
                        "page": page,
                        "published_db_cards": published_counts.get(page, 0),
                    }
                    if count is not None and page > count:
                        sample["status"] = "outside_pdf"
                    else:
                        # Same filter/order/limit as the current student service.
                        visible = list(
                            eligible.filter(Q(page__isnull=True) | Q(page=page))
                            .values_list("page", "question")[:200]
                        )
                        specific = [title for p, title in visible if p == page]
                        sample.update(
                            scope_visible_cards=len(specific),
                            general_cards=sum(p is None for p, _ in visible),
                            first_question=specific[0] if specific else None,
                        )
                    item["sample_pages"].append(sample)
                report.append(item)
        transaction.set_rollback(True)
    return {
        "mode": "READ_ONLY",
        "scope": "active oral histology or master catalog aliases with companion cards",
        "notes": [
            "Physical-page gaps are not proof of missing required content; editorial exclusions must be applied.",
            "Scope-visible results reproduce the student service filter but do not test student authorization or the reader UI.",
            "Expected JSON counts must be compared separately.",
        ],
        "documents": report,
    }


print(json.dumps(audit(), ensure_ascii=False, indent=2, default=str))
