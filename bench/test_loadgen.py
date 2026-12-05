import asyncio
from random import Random

from loadgen import Catalogue, scenario_assessment, scenario_browsing, scenario_files


class Client:
    def __init__(self):
        self.calls = []

    async def request(self, method, path, *, label, **kwargs):
        self.calls.append(
            (method, path, label, kwargs.get("json_body"), kwargs.get("extra_headers"))
        )
        if label == "attempt-start":
            return 201, {
                "resumed": False,
                "attempt": {
                    "id": "attempt",
                    "questions": [
                        {
                            "id": "first",
                            "option_snapshot": [{"id": "option"}],
                            "answer": None,
                        },
                        {"id": "saved", "answer": {"selected_option_ids": ["option"]}},
                    ],
                },
            }
        if label == "attempt-submit":
            return 200, {"id": "result"}
        return 200, {}


def test_assessment_drives_writes_from_the_current_attempt_envelope():
    client = Client()
    asyncio.run(scenario_assessment(client, Catalogue(quiz_ids=["quiz"]), Random(0)))

    start, answer, submit, result = client.calls[2:]
    assert set(start[3]) == {"idempotency_key"}
    assert answer[:4] == (
        "PUT",
        "/api/v1/attempts/attempt/questions/first/answer",
        "answer-save",
        {"selected_option_ids": ["option"], "client_revision": 1},
    )
    assert submit[1] == "/api/v1/attempts/attempt/submit"
    assert result[1] == "/api/v1/assessment-results/result"


def test_browsing_uses_catalog_instead_of_the_retired_education_tree():
    client = Client()
    asyncio.run(scenario_browsing(client, Catalogue(), Random(0)))
    assert client.calls[2][:3] == ("GET", "/api/v1/catalog/materials", "catalog")


def test_files_exercises_pdfjs_byte_range_burst():
    client = Client()
    # Seed 2 selects the byte-range path (rng.random() < 0.7).
    asyncio.run(
        scenario_files(
            client,
            Catalogue(file_view_urls=["/api/v1/files/file-1/view"]),
            Random(2),
        )
    )
    assert [(call[2], call[4]) for call in client.calls] == [
        ("file-range-header", {"Range": "bytes=0-65535"}),
        ("file-range-trailer", {"Range": "bytes=-16384"}),
        ("file-range-chunk", {"Range": "bytes=65536-327679"}),
    ]
