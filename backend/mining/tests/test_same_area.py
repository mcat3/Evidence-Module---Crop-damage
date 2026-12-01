"""The routes that find every analysis of one area. The database does the matching, so these tests stand in for it."""
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.mining.app import db
from backend.mining.app.main import app

client = TestClient(app)  # not used as a context manager, so start-up (database and storage) doesn't run
ID = uuid.uuid4()
CASES = [(f"/api/explore/areas/{ID}/analyses", "get_area", "jobs_on_area"), (f"/api/jobs/{ID}/same-area", "get_job", "jobs_like")]


@pytest.mark.parametrize("path, find, jobs", CASES)
def test_analyses_of_an_area_are_listed_for_the_right_id(monkeypatch, path, find, jobs):
    asked = []
    monkeypatch.setattr(db, find, lambda row_id: {"id": row_id})
    monkeypatch.setattr(db, jobs, lambda row_id: asked.append(row_id) or [{"id": "newest"}, {"id": "oldest"}])
    reply = client.get(path)
    assert reply.status_code == 200
    assert [job["id"] for job in reply.json()] == ["newest", "oldest"]
    assert asked == [ID]


@pytest.mark.parametrize("path, find, jobs", CASES)
def test_an_unknown_area_or_job_is_a_404_not_an_empty_list(monkeypatch, path, find, jobs):
    monkeypatch.setattr(db, find, lambda _: None)
    monkeypatch.setattr(db, jobs, lambda _: pytest.fail("should not be searched"))
    assert client.get(path).status_code == 404
    assert client.get(path.replace(str(ID), "not-an-id")).status_code == 422
