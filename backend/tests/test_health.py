"""Milestone 1 smoke tests. Require the docker compose stack to be running."""
from fastapi.testclient import TestClient

from backend.main import app
from ml_pipeline.features import FEATURE_GROUPS, FEATURE_NAMES


def test_health_all_dependencies_up():
    resp = TestClient(app).get("/health")
    body = resp.json()
    assert resp.status_code == 200, body
    assert body["status"] == "UP"
    pg = body["dependencies"]["postgis"]
    assert pg["postgis_version"].startswith("3.4")
    assert pg["schema_tables"] == ["assessment_jobs", "dedup_events"]
    assert pg["geometry_check"] is True


def test_feature_contract_is_17_in_order():
    assert len(FEATURE_NAMES) == 17
    assert [len(g) for g in FEATURE_GROUPS.values()] == [7, 4, 6]
    assert FEATURE_NAMES[0] == "ndvi_target" and FEATURE_NAMES[-1] == "soil_moisture_root_m3"
