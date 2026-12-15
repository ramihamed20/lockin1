from dataclasses import dataclass
from uuid import UUID

from platform_core.events import DomainEvent


@dataclass(frozen=True, slots=True, kw_only=True)
class QuestionPublished(DomainEvent):
    event_name = "question.published"

    question_id: UUID
    version_id: UUID
    academic_node_id: UUID


@dataclass(frozen=True, slots=True, kw_only=True)
class QuestionAnswerRecorded(DomainEvent):
    event_name = "questions.answer_recorded"

    user_id: UUID
    answer_id: UUID


@dataclass(frozen=True, slots=True, kw_only=True)
class WrittenAttemptGraded(DomainEvent):
    event_name = "questions.written_attempt_graded"

    user_id: UUID
    attempt_id: UUID


@dataclass(frozen=True, slots=True, kw_only=True)
class WrittenExamCompleted(DomainEvent):
    event_name = "questions.written_exam_completed"

    user_id: UUID
    session_id: UUID
