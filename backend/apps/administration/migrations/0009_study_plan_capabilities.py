from django.db import migrations


def seed_study_plan_capabilities(apps, schema_editor):  # type: ignore[no-untyped-def]
    capability_model = apps.get_model("administration", "OperationalCapability")
    role_model = apps.get_model("administration", "OperationalRole")
    new_caps = (
        (
            "study_plan.view",
            "View Study Plan operations",
            "Read Study Plan cohorts, configs, difficulty ratings and aggregate metrics.",
        ),
        (
            "study_plan.manage",
            "Manage Study Plan configuration",
            "Manage exams, sheet difficulty, planner configs and AI settings.",
        ),
        (
            "study_plan.rollout",
            "Control Study Plan rollout",
            "Toggle Study Plan cohort rollout, shadow mode and kill switches.",
        ),
    )
    cap_objects = {}
    for code, name, description in new_caps:
        cap_objects[code], _ = capability_model.objects.update_or_create(
            code=code,
            defaults={"name": name, "description": description},
        )
    grants = {
        "platform_administrator": ("study_plan.view", "study_plan.manage", "study_plan.rollout"),
        "content_manager": ("study_plan.view", "study_plan.manage"),
        "analytics_viewer": ("study_plan.view",),
    }
    for role_code, cap_codes in grants.items():
        role = role_model.objects.filter(code=role_code).first()
        if role is not None:
            role.capabilities.add(*(cap_objects[c] for c in cap_codes))


class Migration(migrations.Migration):
    dependencies = [("administration", "0008_automation_artifact")]
    operations = [migrations.RunPython(seed_study_plan_capabilities, migrations.RunPython.noop)]
