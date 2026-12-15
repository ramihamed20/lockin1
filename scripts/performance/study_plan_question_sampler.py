#!/usr/bin/env python3
"""Measure real stratified sampler queries with synthetic rows in a PostgreSQL test database."""

import argparse
import json
import math
from statistics import median
from time import perf_counter

import django


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--questions", type=int, default=100_000)
    parser.add_argument("--repeats", type=int, default=25)
    args = parser.parse_args()
    if args.questions < 100 or args.repeats < 1:
        parser.error("Supply at least 100 synthetic questions and one repeat.")

    django.setup()

    from django.conf import settings
    from django.db import connection, transaction
    from django.test.utils import CaptureQueriesContext

    from apps.accounts.tests.helpers import create_user
    from apps.content.models import LearningObject
    from apps.education.tests.helpers import create_admin, published_path
    from apps.questions.models import Question, QuestionVersion
    from apps.study_plans.question_sampler_v3 import sample_stratified_questions
    from apps.study_plans.v3_models import default_planner_config

    if settings.ENVIRONMENT != "testing" or connection.vendor != "postgresql":
        parser.error("Run only against a migrated PostgreSQL database with the test settings.")
    with transaction.atomic():
        owner = create_admin()
        student = create_user()
        _, node, _ = published_path(admin=owner)
        sheet = LearningObject.objects.create(owner=owner)
        for offset in range(0, args.questions, 2_000):
            count = min(2_000, args.questions - offset)
            questions = Question.objects.bulk_create(
                [
                    Question(owner=owner, workflow_status=Question.WorkflowStatus.PUBLISHED)
                    for _ in range(count)
                ]
            )
            versions = QuestionVersion.objects.bulk_create(
                [
                    QuestionVersion(
                        question=question,
                        version_number=1,
                        academic_node=node,
                        created_by=owner,
                        source_learning_object=sheet,
                    question_type=QuestionVersion.QuestionType.SINGLE_CHOICE,
                        prompt=f"Benchmark prompt {index + offset}",
                        difficulty=("easy", "medium", "hard")[(offset + index) % 3],
                        source_kind=("exam", "ai-sheet")[(offset + index) % 2],
                    )
                    for index, question in enumerate(questions)
                ]
            )
            for question, version in zip(questions, versions, strict=True):
                question.published_version = question.current_version = version
            Question.objects.bulk_update(
                questions, ["published_version", "current_version"], batch_size=500
            )
        with connection.cursor() as cursor:
            cursor.execute("SHOW server_version")
            version = cursor.fetchone()[0]
            cursor.execute("ANALYZE questions_questionversion")
            cursor.execute("ANALYZE questions_question")

        def sample():
            return sample_stratified_questions(
                user=student, sheet_id=sheet.pk, batch_size=20, config=default_planner_config()
            )

        with CaptureQueriesContext(connection) as captured:
            sample()
        samples = []
        for _ in range(args.repeats):
            start = perf_counter()
            result = sample()
            samples.append((perf_counter() - start) * 1000)
            if len(set(result.question_ids)) != 20:
                raise RuntimeError("The sampler returned an incomplete or duplicate batch.")
        print(
            json.dumps(
                {
                    "postgresql": version,
                    "questions": args.questions,
                    "trials": args.repeats,
                    "p50_ms": round(median(samples), 2),
                    "p95_ms": round(sorted(samples)[math.ceil(0.95 * len(samples)) - 1], 2),
                    "queries_per_batch": len(captured),
                }
            )
        )
        if captured:
            # The executed ORM statement contains only IDs from this synthetic fixture.
            with connection.cursor() as cursor:
                cursor.execute("EXPLAIN (ANALYZE, BUFFERS) " + captured[0]["sql"])
                for (line,) in cursor.fetchall():
                    print(line)
        transaction.set_rollback(True)


if __name__ == "__main__":
    main()
