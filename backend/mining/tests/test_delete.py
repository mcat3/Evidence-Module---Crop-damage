"""Deleting analyses and saved AOIs from the AOIs page."""
import uuid

import pytest
from fastapi.testclient import TestClient

from backend.mining.app import db, storage
from backend.mining.app.main import app

client = TestClient(app)  # not used as a context manager, so start-up (database and storage) doesn't run
JOB_ID = uuid.uuid4()


@pytest.fixture
def deleted(monkeypatch):
    calls = []
    monkeypatch.setattr(storage, "delete_prefix", lambda job_id: calls.append(("files", job_id)))
    monkeypatch.setattr(db, "delete_job", lambda job_id: calls.append(("job", job_id)))
    return calls


def with_job(monkeypatch, **job):
    monkeypatch.setattr(db, "get_job", lambda job_id: {"id": job_id, "is_demo": False, "status": "SUCCESS", **job})


@pytest.mark.parametrize("status", ["SUCCESS", "FAILED", "PENDING"])
def test_an_analysis_and_its_evidence_files_are_deleted(monkeypatch, deleted, status):
    with_job(monkeypatch, status=status)
    assert client.delete(f"/api/jobs/{JOB_ID}").status_code == 204
    assert deleted == [("files", JOB_ID), ("job", JOB_ID)]


@pytest.mark.parametrize("job", [{"is_demo": True}, {"status": "RUNNING"}])
def test_the_demo_and_running_analyses_are_not_deleted(monkeypatch, deleted, job):
    with_job(monkeypatch, **job)
    reply = client.delete(f"/api/jobs/{JOB_ID}")
    assert reply.status_code == 409 and reply.json()["detail"]
    assert deleted == []


def test_deleting_an_unknown_analysis_is_a_404(monkeypatch, deleted):
    monkeypatch.setattr(db, "get_job", lambda _: None)
    assert client.delete(f"/api/jobs/{JOB_ID}").status_code == 404
    assert deleted == []


def test_a_saved_area_is_deleted(monkeypatch):
    calls = []
    monkeypatch.setattr(db, "delete_area", lambda area_id: calls.append(area_id) or True)
    assert client.delete(f"/api/explore/areas/{JOB_ID}").status_code == 204
    assert calls == [JOB_ID]


def test_deleting_an_unknown_saved_area_is_a_404(monkeypatch):
    monkeypatch.setattr(db, "delete_area", lambda _: False)
    assert client.delete(f"/api/explore/areas/{JOB_ID}").status_code == 404
