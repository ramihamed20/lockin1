"""Grant only question and review capabilities to the Year 1 question-only offers."""

from django.db import migrations


PLAN_CODES = (
    "tripoli_y1_questions_pre",
    "tripoli_y1_questions_post",
    "tripoli_y1_questions_year",
)
SCOPE = {"program_code": "dentistry-tripoli", "cohort_code": "year-1"}


def seed_question_entitlements(apps, schema_editor):  # type: ignore[no-untyped-def]
    Definition = apps.get_model("entitlements", "EntitlementDefinition")
    Rule = apps.get_model("entitlements", "PlanEntitlementRule")
    Plan = apps.get_model("product_catalog", "Plan")

    entitlement, _ = Definition.objects.get_or_create(
        code="questions.access",
        defaults={
            "title": "Questions and review",
            "description": "Question banks, previous exams, practice and review; not PDF study materials.",
            "value_type": "boolean",
            "is_active": True,
        },
    )
    for plan in Plan.objects.filter(code__in=PLAN_CODES).select_related("current_version"):
        if plan.current_version_id:
            # Never grant premium PDFs or focus workspace for question-only offers.
            Rule.objects.filter(plan_version_id=plan.current_version_id).exclude(
                entitlement=entitlement
            ).delete()
            Rule.objects.get_or_create(
                plan_version_id=plan.current_version_id,
                entitlement=entitlement,
                defaults={"configuration": SCOPE},
            )


class Migration(migrations.Migration):
    dependencies = [
        ("entitlements", "0009_freeaccessconfig_subjectfreeaccesspolicy_and_more"),
        ("product_catalog", "0012_tripoli_y1_question_only_plans"),
    ]
    operations = [
        migrations.RunPython(seed_question_entitlements, migrations.RunPython.noop),
    ]
