"""Milestone 1 smoke tests. Require the docker compose stack to be running."""
from fastapi.testclient import TestClient

from backend.main import app


def test_health_all_dependencies_up():
    resp = TestClient(app).get("/health")
    body = resp.json()
    assert resp.status_code == 200, body
    assert body["status"] == "UP"
    pg = body["dependencies"]["postgis"]
    assert pg["postgis_version"].startswith("3.4")
    assert pg["schema_tables"] == ["assessment_jobs", "dedup_events"]
    assert pg["geometry_check"] is True

