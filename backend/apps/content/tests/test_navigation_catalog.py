import pytest

from apps.accounts.tests.helpers import create_user

from .test_catalog_directory_visibility import DIRECTORY, World, _client

pytestmark = pytest.mark.django_db


def test_subject_projection_filters_within_the_authorized_catalog() -> None:
    world = World()
    world.sheet("first", "First sheet")
    world.sheet("second", "Second sheet")
    slug = world.subjects["second"].material_slug

    response = _client(world.student).get(DIRECTORY, {"material": slug})

    assert response.status_code == 200
    assert response.json() == {"count": 1, "results": [world.listed("second")]}
    outsider = create_user(email="navigation-outsider@example.com")
    assert _client(outsider).get(DIRECTORY, {"material": slug}).json() == {
        "count": 0,
        "results": [],
    }


def test_paper_projection_matches_the_primary_edition_without_reader_metadata() -> None:
    world = World()
    world.sheet("first", "Ready sheet", ready=True)
    world.sheet("first", "Preparing sheet", ready=False, position=1)

    response = _client(world.student).get(DIRECTORY, {"view": "paper"})

    assert response.status_code == 200
    sources = world.listed("first")["sheets"]
    projected = response.json()["results"]
    assert [subject["slug"] for subject in projected] == [world.subjects["first"].material_slug]
    assert projected[0]["sheets"] == [
        {
            "learningObjectId": sheet["learningObjectId"],
            "title": sheet["title"],
            "pageCount": sheet["pageCount"],
            "hasActiveStudy": sheet["hasActiveStudy"],
            "editions": [{"edition": sheet["editions"][0]["edition"]}],
        }
        for sheet in sources
    ]
