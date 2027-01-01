"""Idempotent Django management command to seed, update, and validate Lock-in Demo.

Creates an isolated educational track (``Lock-in Demo``) completely independent
of real universities, academic years, student cohorts, subscriptions, and
production content. Refuses to run in Production.

Usage:
    python manage.py seed_lockin_demo
    python manage.py seed_lockin_demo --validate-only
"""

from __future__ import annotations

import hashlib
import uuid
from typing import Any, cast

from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from platform_core.demo_catalog_data import (
    DEMO_SUBJECTS as MEDICAL_DEMO_SUBJECTS,
)
from platform_core.demo_catalog_data import (
    DemoQuestionSpec,
    DemoSheetSpec,
    DemoSubjectSpec,
    build_educational_pdf,
)
from platform_core.demo_environment import (
    DEMO_COHORT_CODE,
    DEMO_PROGRAM_CODE,
    DEMO_ROOT_SLUG,
    is_demo_environment,
)
from platform_core.demo_general_catalog import GENERAL_DEMO_SUBJECTS

DEMO_SUBJECTS = MEDICAL_DEMO_SUBJECTS + GENERAL_DEMO_SUBJECTS

DEMO_NAMESPACE = uuid.UUID("7a49c993-0f42-4d7c-9c4f-24a78c8b6e10")
DEMO_CURATOR_EMAIL = "demo.curator@demo.lockin.local"


def _demo_uuid(key: str) -> uuid.UUID:
    return uuid.uuid5(DEMO_NAMESPACE, key)


def _active_study_question_payload(
    *,
    questions: tuple[DemoQuestionSpec, ...],
    number_of_parts: int,
    per_part: int,
    final: int,
) -> dict[str, object]:
    mcq_pool = [q for q in questions if q.question_type == "single_choice"]
    if not mcq_pool:
        mcq_pool = list(questions)
    counter = 0

    def _next_item(label: str) -> dict[str, object]:
        nonlocal counter
        spec = mcq_pool[counter % len(mcq_pool)]
        counter += 1
        opts = list(spec.options)
        while len(opts) < 4:
            opts.append((f"None of the above ({len(opts) + 1})", False))
        letters = ("A", "B", "C", "D")
        correct_letter = "A"
        option_map: dict[str, str] = {}
        for idx, (text, is_correct) in enumerate(opts[:4]):
            letter = letters[idx]
            option_map[letter] = text
            if is_correct:
                correct_letter = letter
        return {
            "question": f"{spec.prompt} ({label})",
            "options": option_map,
            "correct_answer": correct_letter,
            "explanation": spec.explanation,
        }

    return {
        "parts": [
            {
                "part": part,
                "questions": [
                    _next_item(f"Part {part} · Q{pos}") for pos in range(1, per_part + 1)
                ],
            }
            for part in range(1, number_of_parts + 1)
        ],
        "final_exam": {"questions": [_next_item(f"Final · Q{pos}") for pos in range(1, final + 1)]},
    }


class Command(BaseCommand):
    help = "Idempotently create, update, and validate the isolated Lock-in Demo catalog."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--validate-only",
            action="store_true",
            default=False,
            help="Validate the Lock-in Demo catalog without writing changes.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        if not is_demo_environment():
            raise CommandError(
                "seed_lockin_demo is strictly forbidden in Production. "
                "Run only in Staging, local development, demo, or testing environments."
            )

        if options.get("validate_only"):
            summary = self._validate_catalog()
            self.stdout.write(self.style.SUCCESS(self._format_summary(summary)))
            return

        with transaction.atomic():
            curator = self._ensure_curator()
            cohort, root_node = self._ensure_demo_track()
            for subject_spec in DEMO_SUBJECTS:
                self._sync_subject(
                    curator=curator,
                    cohort=cohort,
                    root_node=root_node,
                    spec=subject_spec,
                )
            self._ensure_store_catalog()

        summary = self._validate_catalog()
        self.stdout.write(self.style.SUCCESS(self._format_summary(summary)))

    def _ensure_curator(self) -> Any:
        from django.contrib.auth.models import Group

        from apps.accounts.models import User
        from apps.accounts.roles import Role

        now = timezone.now()
        curator, created = User.objects.get_or_create(
            email=DEMO_CURATOR_EMAIL,
            defaults={
                "username": "lockin_demo_curator",
                "full_name": "Lock-in Demo Curator",
                "preferred_language": User.Language.ENGLISH,
                "status": User.Status.ACTIVE,
                "is_active": True,
                "is_staff": True,
                "is_demo": True,
                "email_verified_at": now,
                "policy_accepted_at": now,
                "policy_version": "demo-v1",
                "welcome_completed_at": now,
                "profile_completion_required": False,
            },
        )
        if created:
            curator.set_unusable_password()
            curator.save(update_fields=("password",))
        else:
            changed: list[str] = []
            if not curator.is_staff:
                curator.is_staff = True
                changed.append("is_staff")
            if not curator.is_demo:
                curator.is_demo = True
                changed.append("is_demo")
            if not curator.is_active:
                curator.is_active = True
                curator.status = User.Status.ACTIVE
                changed.extend(["is_active", "status"])
            if changed:
                curator.save(update_fields=[*changed, "updated_at"])
        admin_group, _ = Group.objects.get_or_create(name=Role.ADMINISTRATOR.value)
        curator.groups.add(admin_group)
        return curator

    def _ensure_demo_track(self) -> tuple[Any, Any]:
        from apps.education.models import AcademicProgram, EducationNode, StudentCohort
        from apps.education.policies import bump_cohort_paths_cache_epoch

        program, _ = AcademicProgram.objects.update_or_create(
            code=DEMO_PROGRAM_CODE,
            defaults={
                "name_en": "Lock-in Demo",
                "name_ar": "تجربة Lock-in",
                "is_active": True,
                "position": 999,
            },
        )
        cohort, _ = StudentCohort.objects.update_or_create(
            program=program,
            code=DEMO_COHORT_CODE,
            defaults={
                "name_en": "Lock-in Demo",
                "name_ar": "المسار التجريبي",
                "is_active": True,
                "is_demo": True,
                "position": 999,
            },
        )
        root_node, _ = EducationNode.objects.update_or_create(
            parent=None,
            slug=DEMO_ROOT_SLUG,
            defaults={
                "kind": EducationNode.Kind.INSTITUTION,
                "title": "Lock-in Demo",
                "description": "Isolated demonstration educational track for Lock-in.",
                "position": 999,
                "path": f"/{DEMO_ROOT_SLUG}/",
                "depth": 0,
                "status": EducationNode.Status.PUBLISHED,
                "is_discoverable": True,
            },
        )
        cohort.content_nodes.add(root_node)
        from apps.study_plans.v3_models import CohortRolloutRule

        CohortRolloutRule.objects.update_or_create(
            cohort=cohort,
            defaults={
                "enabled": True,
                "shadow_mode": False,
                "reason": "Enable Study Plan 3.0 for isolated Lock-in Demo cohort.",
            },
        )
        bump_cohort_paths_cache_epoch()
        return cohort, root_node

    def _sync_subject(
        self,
        *,
        curator: Any,
        cohort: Any,
        root_node: Any,
        spec: DemoSubjectSpec,
    ) -> None:
        from apps.content.models import CatalogSubject
        from apps.education.models import EducationNode

        subject_node, _ = EducationNode.objects.update_or_create(
            parent=root_node,
            slug=spec.slug,
            defaults={
                "kind": EducationNode.Kind.SUBJECT,
                "title": spec.title,
                "description": spec.description,
                "position": spec.position,
                "path": f"{root_node.path}{spec.slug}/",
                "depth": 1,
                "status": EducationNode.Status.PUBLISHED,
                "is_discoverable": True,
            },
        )

        cohort.content_nodes.add(subject_node)

        catalog_subject, _ = CatalogSubject.objects.update_or_create(
            material_slug=spec.material_slug,
            defaults={
                "cohort": cohort,
                "source_node": subject_node,
                "title": spec.title,
                "slug": spec.slug,
                "position": spec.position,
                "is_active": True,
            },
        )

        published_sheets: list[Any] = []
        subject_question_versions: list[Any] = []
        for sheet_spec in spec.sheets:
            sheet, q_versions = self._sync_sheet(
                curator=curator,
                subject_node=subject_node,
                subject_title=spec.title,
                sheet_spec=sheet_spec,
            )
            published_sheets.append(sheet)
            subject_question_versions.extend(q_versions)

        self._sync_final_exam(
            curator=curator,
            subject_node=subject_node,
            spec=spec,
            question_versions=subject_question_versions,
        )
        self._sync_written_content(
            curator=curator,
            catalog_subject=catalog_subject,
            primary_sheet=published_sheets[0],
            spec=spec,
        )

    def _sync_sheet(
        self,
        *,
        curator: Any,
        subject_node: Any,
        subject_title: str,
        sheet_spec: DemoSheetSpec,
    ) -> tuple[Any, list[Any]]:
        from apps.content.active_study import DIFFICULTIES
        from apps.content.active_study_readiness import edition_plan
        from apps.content.admin_services import (
            create_sheet,
            save_active_study_question_content,
            update_active_study_settings,
        )
        from apps.content.models import (
            ActiveStudyQuestionContent,
            ActiveStudySettings,
            LearningObject,
        )
        from apps.files.models import ManagedFile

        pdf_bytes = build_educational_pdf(
            subject_title=subject_title,
            sheet_title=sheet_spec.title,
            pages=sheet_spec.pages,
        )
        page_count = len(sheet_spec.pages)
        checksum = hashlib.sha256(pdf_bytes).hexdigest()

        sheet = (
            LearningObject.objects.filter(
                published_version__academic_node=subject_node,
                published_version__title=sheet_spec.title,
            )
            .select_related("published_version")
            .first()
        )
        if sheet is None:
            managed_file = ManagedFile.objects.create(
                owner=curator,
                original_name=sheet_spec.file_name,
                kind=ManagedFile.Kind.PDF,
                content_type="application/pdf",
                size_bytes=len(pdf_bytes),
                checksum_sha256=checksum,
                validation_status=ManagedFile.ValidationStatus.READY,
                scan_status=ManagedFile.ScanStatus.NOT_CONFIGURED,
                pdf_page_count=page_count,
                blob=ContentFile(pdf_bytes, name=sheet_spec.file_name),
            )
            sheet = create_sheet(
                actor=curator,
                subject=subject_node,
                managed_file=managed_file,
                title=sheet_spec.title,
                summary=sheet_spec.summary,
                position=sheet_spec.position,
                publish=True,
                notify_students=False,
                allow_download=True,
            )

        if sheet.active_study_page_bank_enabled:
            sheet.active_study_page_bank_enabled = False
            sheet.save(update_fields=("active_study_page_bank_enabled",))

        current_as = ActiveStudySettings.objects.filter(sheet=sheet, edition="university").first()
        if current_as is None or not current_as.enabled or current_as.total_pdf_pages != page_count:
            update_active_study_settings(
                actor=curator,
                sheet_id=sheet.id,
                expected_revision=current_as.revision if current_as else 0,
                enabled=True,
                total_pdf_pages=page_count,
                excluded_start_pages=0,
                excluded_end_pages=0,
                confirm_boundary_change=True,
            )

        plan, error = edition_plan(sheet=sheet, edition="university")
        if plan is None:
            raise CommandError(
                f"Could not plan Active Study for demo sheet {sheet_spec.slug}: {error}"
            )

        for difficulty in DIFFICULTIES:
            existing_bank = ActiveStudyQuestionContent.objects.filter(
                sheet=sheet, difficulty=difficulty.key
            ).first()
            if existing_bank is not None:
                continue
            rows = cast(list[dict[str, object]], plan["difficulties"])
            row = next(item for item in rows if item["difficulty"] == difficulty.key)
            save_active_study_question_content(
                actor=curator,
                sheet_id=sheet.id,
                difficulty_key=difficulty.key,
                payload=_active_study_question_payload(
                    questions=sheet_spec.questions,
                    number_of_parts=cast(int, row["number_of_parts"]),
                    per_part=difficulty.questions_per_checkpoint,
                    final=difficulty.final_exam_questions,
                ),
                expected_revision=0,
            )

        question_versions: list[Any] = []
        for q_spec in sheet_spec.questions:
            q_ver = self._sync_question(
                curator=curator,
                subject_node=subject_node,
                sheet=sheet,
                q_spec=q_spec,
            )
            question_versions.append(q_ver)

        return sheet, question_versions

    def _sync_question(
        self,
        *,
        curator: Any,
        subject_node: Any,
        sheet: Any,
        q_spec: DemoQuestionSpec,
    ) -> Any:
        from apps.questions.models import Question, QuestionOption, QuestionVersion

        q_id = _demo_uuid(f"question:{q_spec.slug}")
        v_id = _demo_uuid(f"question_version:{q_spec.slug}:v1")
        now = timezone.now()

        question, _ = Question.objects.get_or_create(
            id=q_id,
            defaults={
                "owner": curator,
                "workflow_status": Question.WorkflowStatus.PUBLISHED,
                "published_at": now,
            },
        )
        version, _ = QuestionVersion.objects.update_or_create(
            id=v_id,
            defaults={
                "question": question,
                "version_number": 1,
                "academic_node": subject_node,
                "source_learning_object": sheet,
                "question_type": q_spec.question_type,
                "prompt": q_spec.prompt,
                "explanation": q_spec.explanation,
                "topic": q_spec.topic,
                "source_page": q_spec.source_page,
                "difficulty": q_spec.difficulty,
                "language": "en",
                "source_kind": q_spec.source_kind,
                "metadata": {"source": q_spec.source_kind, "demo_slug": q_spec.slug},
                "created_by": curator,
            },
        )
        for pos, (opt_text, is_correct) in enumerate(q_spec.options, start=1):
            QuestionOption.objects.update_or_create(
                version=version,
                position=pos,
                defaults={"text": opt_text, "is_correct": is_correct},
            )
        if (
            question.current_version_id != version.id
            or question.published_version_id != version.id
            or question.workflow_status != Question.WorkflowStatus.PUBLISHED
        ):
            question.current_version = version
            question.published_version = version
            question.workflow_status = Question.WorkflowStatus.PUBLISHED
            question.published_at = question.published_at or now
            question.save(
                update_fields=(
                    "current_version",
                    "published_version",
                    "workflow_status",
                    "published_at",
                    "updated_at",
                )
            )
        return version

    def _sync_final_exam(
        self,
        *,
        curator: Any,
        subject_node: Any,
        spec: DemoSubjectSpec,
        question_versions: list[Any],
    ) -> None:
        from apps.assessments.models import Quiz, QuizVersion, QuizVersionQuestion

        quiz_id = _demo_uuid(f"final_exam:{spec.slug}")
        ver_id = _demo_uuid(f"final_exam_version:{spec.slug}:v1")
        now = timezone.now()

        quiz, _ = Quiz.objects.get_or_create(
            id=quiz_id,
            defaults={
                "owner": curator,
                "workflow_status": Quiz.WorkflowStatus.PUBLISHED,
                "published_at": now,
            },
        )
        selected_versions = question_versions[:12]
        quiz_version, _ = QuizVersion.objects.update_or_create(
            id=ver_id,
            defaults={
                "quiz": quiz,
                "version_number": 1,
                "academic_node": subject_node,
                "title": spec.final_exam_title,
                "instructions": (
                    f"Comprehensive final exam covering {spec.title}. "
                    "Includes Easy, Medium, and Hard MCQ and True/False items."
                ),
                "mode": QuizVersion.Mode.MASTERY,
                "selection_mode": QuizVersion.SelectionMode.FIXED,
                "question_count": len(selected_versions),
                "duration_seconds": 1200,
                "maximum_attempts": 0,
                "randomize_questions": False,
                "randomize_options": False,
                "result_release": QuizVersion.ResultRelease.IMMEDIATE,
                "pass_percent": 60,
                "ranking_eligible": False,
                "achievement_eligible": False,
                "focus_required": False,
                "allowed_difficulties": ["easy", "medium", "hard"],
                "language": "en",
                "metadata": {"demo": True, "exam_type": "final"},
                "created_by": curator,
            },
        )
        for pos, q_ver in enumerate(selected_versions, start=1):
            QuizVersionQuestion.objects.update_or_create(
                quiz_version=quiz_version,
                position=pos,
                defaults={"question_version": q_ver},
            )
        if (
            quiz.current_version_id != quiz_version.id
            or quiz.published_version_id != quiz_version.id
            or quiz.workflow_status != Quiz.WorkflowStatus.PUBLISHED
        ):
            quiz.current_version = quiz_version
            quiz.published_version = quiz_version
            quiz.workflow_status = Quiz.WorkflowStatus.PUBLISHED
            quiz.published_at = quiz.published_at or now
            quiz.save(
                update_fields=(
                    "current_version",
                    "published_version",
                    "workflow_status",
                    "published_at",
                    "updated_at",
                )
            )

    def _sync_written_content(
        self,
        *,
        curator: Any,
        catalog_subject: Any,
        primary_sheet: Any,
        spec: DemoSubjectSpec,
    ) -> None:
        from apps.questions.models import WrittenExam, WrittenExamSettings, WrittenQuestion

        WrittenExamSettings.objects.get_or_create(
            id=1, defaults={"enabled": True, "ai_enabled": False}
        )

        exam_items: list[dict[str, Any]] = []
        for idx, w_spec in enumerate(spec.written_questions, start=1):
            rubric_rows = [
                {"concept": concept, "weight": weight, "phrases": list(phrases)}
                for concept, weight, phrases in w_spec.rubric
            ]
            wq_id = _demo_uuid(f"written_question:{spec.slug}:{idx}")
            WrittenQuestion.objects.update_or_create(
                id=wq_id,
                defaults={
                    "subject": catalog_subject,
                    "source_learning_object": primary_sheet,
                    "prompt": w_spec.prompt,
                    "kind": w_spec.kind,
                    "response_slots": w_spec.response_slots,
                    "reference_answer": w_spec.reference_answer,
                    "rubric": rubric_rows,
                    "is_published": True,
                    "created_by": curator,
                },
            )
            exam_items.append(
                {
                    "kind": w_spec.exam_kind,
                    "prompt": w_spec.prompt,
                    "ordered": False,
                    "response_slots": w_spec.response_slots,
                    "reference_answer": w_spec.reference_answer,
                    "rubric": rubric_rows,
                }
            )

        exam_id = _demo_uuid(f"written_exam:{spec.slug}")
        WrittenExam.objects.update_or_create(
            id=exam_id,
            defaults={
                "sheet": primary_sheet,
                "subject": catalog_subject,
                "title": spec.written_exam_title,
                "total": len(exam_items),
                "questions": exam_items,
                "source_reviewed": True,
                "is_published": True,
            },
        )

    def _ensure_store_catalog(self) -> None:
        try:
            from apps.cosmetics.lock_coin_services import ensure_store_v1_catalog

            ensure_store_v1_catalog()
        except Exception:
            return

    def _validate_catalog(self) -> dict[str, int]:
        from apps.assessments.models import Quiz
        from apps.content.models import (
            ActiveStudyQuestionContent,
            ActiveStudySettings,
            CatalogSubject,
            LearningObject,
        )
        from apps.education.models import StudentCohort
        from apps.questions.models import Question, WrittenExam, WrittenQuestion

        cohort = StudentCohort.objects.filter(
            code=DEMO_COHORT_CODE, program__code=DEMO_PROGRAM_CODE, is_demo=True, is_active=True
        ).first()
        if cohort is None:
            raise CommandError("Lock-in Demo cohort is missing.")

        subjects = CatalogSubject.objects.filter(cohort=cohort, is_active=True)
        subject_nodes = list(subjects.values_list("source_node_id", flat=True))
        sheets = LearningObject.objects.filter(
            workflow_status=LearningObject.WorkflowStatus.PUBLISHED,
            published_version__academic_node_id__in=subject_nodes,
        )
        questions = Question.objects.filter(
            workflow_status=Question.WorkflowStatus.PUBLISHED,
            published_version__academic_node_id__in=subject_nodes,
        )
        mcq_count = questions.filter(published_version__question_type="single_choice").count()
        tf_count = questions.filter(published_version__question_type="true_false").count()
        easy_count = questions.filter(published_version__difficulty="easy").count()
        medium_count = questions.filter(published_version__difficulty="medium").count()
        hard_count = questions.filter(published_version__difficulty="hard").count()
        final_exams = Quiz.objects.filter(
            workflow_status=Quiz.WorkflowStatus.PUBLISHED,
            published_version__academic_node_id__in=subject_nodes,
        ).count()
        written_questions = WrittenQuestion.objects.filter(
            subject__in=subjects, is_published=True
        ).count()
        written_exams = WrittenExam.objects.filter(subject__in=subjects, is_published=True).count()
        active_study_sheets = ActiveStudySettings.objects.filter(
            sheet__in=sheets, enabled=True
        ).count()
        active_study_banks = ActiveStudyQuestionContent.objects.filter(sheet__in=sheets).count()

        summary = {
            "subjects": subjects.count(),
            "sheets": sheets.count(),
            "questions_total": questions.count(),
            "questions_mcq": mcq_count,
            "questions_true_false": tf_count,
            "questions_easy": easy_count,
            "questions_medium": medium_count,
            "questions_hard": hard_count,
            "final_exams": final_exams,
            "written_questions": written_questions,
            "written_exams": written_exams,
            "active_study_sheets": active_study_sheets,
            "active_study_banks": active_study_banks,
        }

        expected_subjects = len(DEMO_SUBJECTS)
        expected_sheets = sum(len(spec.sheets) for spec in DEMO_SUBJECTS)
        expected_questions = sum(
            len(sheet.questions) for spec in DEMO_SUBJECTS for sheet in spec.sheets
        )
        expected_written = sum(len(spec.written_questions) for spec in DEMO_SUBJECTS)
        missing_subjects = {spec.slug for spec in DEMO_SUBJECTS} - set(
            subjects.values_list("slug", flat=True)
        )
        if missing_subjects:
            raise CommandError(f"Missing demo study paths: {sorted(missing_subjects)}")
        minimum_counts = {
            "subjects": expected_subjects,
            "sheets": expected_sheets,
            "questions_total": expected_questions,
            "final_exams": expected_subjects,
            "written_questions": expected_written,
            "written_exams": expected_subjects,
            "active_study_sheets": expected_sheets,
            "active_study_banks": expected_sheets * 3,
        }
        for field, minimum in minimum_counts.items():
            if summary[field] < minimum:
                raise CommandError(f"Expected >= {minimum} demo {field}, got {summary[field]}.")
        if min(mcq_count, tf_count, easy_count, medium_count, hard_count) == 0:
            raise CommandError(
                "Demo catalog must include both question types and all difficulties."
            )

        return summary

    def _format_summary(self, summary: dict[str, int]) -> str:
        return (
            "Lock-in Demo catalog validated: "
            f"{summary['subjects']} subjects, {summary['sheets']} PDF sheets, "
            f"{summary['questions_total']} questions "
            f"(MCQ={summary['questions_mcq']}, T/F={summary['questions_true_false']}; "
            f"Easy={summary['questions_easy']}, Medium={summary['questions_medium']}, "
            f"Hard={summary['questions_hard']}), "
            f"{summary['final_exams']} final exams, "
            f"{summary['written_questions']} written questions, "
            f"{summary['written_exams']} written exams, "
            f"{summary['active_study_sheets']} Active Study sheets "
            f"({summary['active_study_banks']} difficulty banks)."
        )
