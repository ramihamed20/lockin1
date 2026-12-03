"""Django admin registrations for Lock-in Intelligence P1 models."""

from django.contrib import admin

from .models import (
    BackfillJobCursor,
    ContentQualityFlag,
    LearnerConceptState,
    LearnerMemoryProfile,
    LearningEvent,
    LearningEvidence,
    LearningOutboxEvent,
    ProcessedEvent,
)

admin.site.register(LearnerMemoryProfile)
admin.site.register(LearningEvent)
admin.site.register(LearningOutboxEvent)
admin.site.register(ProcessedEvent)
admin.site.register(BackfillJobCursor)
admin.site.register(ContentQualityFlag)
admin.site.register(LearningEvidence)
admin.site.register(LearnerConceptState)
