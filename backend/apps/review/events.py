from dataclasses import dataclass
from uuid import UUID

from platform_core.events import DomainEvent


@dataclass(frozen=True, slots=True, kw_only=True)
class ReviewAnswerRecorded(DomainEvent):
    event_name = "review.answer_recorded"

    user_id: UUID
    answer_id: UUID
