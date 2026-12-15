"""Adopt the fixed 12h automatic replan cadence without rewriting revision history."""

from datetime import timedelta

from django.db import migrations, models
from django.db.models import F, Q
from django.db.models.functions import Coalesce


def shorten_existing_due_times(apps, schema_editor):
    StudyPlan = apps.get_model("study_plans", "StudyPlan")
    due = models.ExpressionWrapper(
        Coalesce("last_replan_at", "created_at") + timedelta(hours=12),
        output_field=models.DateTimeField(),
    )
    # Do not postpone already-due work or touch paused/opted-out plans.
    (
        StudyPlan.objects.using(schema_editor.connection.alias)
        .filter(status__in=("active", "rescue_active"), auto_replan_enabled=True)
        .annotate(cadence_due=due)
        .filter(Q(next_replan_at__isnull=True) | Q(next_replan_at__gt=F("cadence_due")))
        .update(next_replan_at=F("cadence_due"))
    )


class Migration(migrations.Migration):
    dependencies = [("study_plans", "0023_planpatchproposal")]

    operations = [
        migrations.AlterField(
            model_name="planrevision",
            name="trigger",
            field=models.CharField(
                choices=[
                    ("manual_apply", "Manual apply"),
                    ("auto_12h", "Automatic 12h replan"),
                    ("auto_24h", "Automatic 24h replan"),
                    ("auto_48h", "Automatic 48h replan"),
                    ("welcome_back", "Welcome-back rebalance"),
                    ("rollback", "Rollback"),
                    ("assistant", "AI assistant action"),
                    ("settings_change", "Settings or goal change"),
                    ("shadow", "Shadow comparison"),
                ],
                max_length=20,
            ),
        ),
        migrations.RunPython(shorten_existing_due_times, migrations.RunPython.noop),
    ]
