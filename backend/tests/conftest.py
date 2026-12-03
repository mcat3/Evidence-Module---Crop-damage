"""Test harness: isolated `agriproof_test` database + test bucket, eager Celery, offline pipeline.

Run inside the app image (Python 3.12) so PostGIS/Redis/MinIO resolve by service name:
    docker compose run --rm agri-api python -m pytest -q backend/tests
"""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

import psycopg
import pytest

# ---- environment must be fixed before backend modules read settings --------------------------
_base = os.environ.get("DATABASE_URL", "postgresql://agriproof:agriproof_dev@localhost:5434/agriproof")
TEST_DB = "agriproof_test"
os.environ["DATABASE_URL"] = _base.rsplit("/", 1)[0] + f"/{TEST_DB}"
os.environ["EVIDENCE_BUCKET"] = "agriproof-test-evidence"
os.environ["MINIO_BUCKETS"] = "agriproof-test-evidence"
os.environ["EXPLORE_BUCKET"] = "agriproof-test-rasters"
os.environ["SEED_DEMO_ON_STARTUP"] = "false"
os.environ["CELERY_ALWAYS_EAGER"] = "true"

from backend.config import get_settings  # noqa: E402

get_settings.cache_clear()

DEMO = Path(__file__).resolve().parents[2] / "demo" / "agri"


def _admin_dsn() -> str:
    return _base


@pytest.fixture(scope="session", autouse=True)
def test_database():
    with psycopg.connect(_admin_dsn(), autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (TEST_DB,)).fetchone():
            conn.execute(f'CREATE DATABASE "{TEST_DB}"')
    from backend.db.session import apply_migrations, reset_pool
    from backend.services.storage import ensure_buckets

    apply_migrations(os.environ["DATABASE_URL"])
    apply_migrations(os.environ["DATABASE_URL"])  # idempotency check
    ensure_buckets()
    yield
    reset_pool()


@pytest.fixture
def db():
    from backend.db.session import connection

    with connection() as conn:
        conn.execute("TRUNCATE dedup_events, assessment_jobs, explore_areas RESTART IDENTITY CASCADE")
        conn.commit()
    with connection() as conn:
        yield conn
        conn.rollback()


def load_demo(case: str = "beed_soybean_2023") -> dict:
    return json.loads((DEMO / case / "assessment.json").read_text(encoding="utf-8"))


@pytest.fixture
def demo_payload():
    return load_demo()


@pytest.fixture
def offline_pipeline(monkeypatch):
    """Replace the live satellite pipeline with a deterministic runner.

    `state["payload"]` is returned (deep-copied) for every job; tests may swap it, or set
    `state["raise"]` to simulate a pipeline crash."""
    from backend.services.fingerprint import as_feature
    from backend.worker import tasks

    state = {"payload": load_demo(), "calls": 0, "raise": None}

    def runner(job):
        state["calls"] += 1
        if state["raise"]:
            raise state["raise"]
        p = copy.deepcopy(state["payload"])
        p["request"]["aoi"] = as_feature(job["canonical_geojson"])
        p["request"]["baseline_date"] = job["baseline_date"].isoformat()
        p["request"]["target_date"] = job["target_date"].isoformat()
        return p

    monkeypatch.setattr(tasks, "PIPELINE_RUNNER", runner)
    return state


@pytest.fixture
def client(db, offline_pipeline):
    from fastapi.testclient import TestClient

    from backend.main import app

    with TestClient(app) as c:
        yield c


# ---- geometry helpers --------------------------------------------------------------------------
BEED = (18.96744, 75.74274)


def square(lat: float = BEED[0], lon: float = BEED[1], side_m: float = 200.0,
           shift_east_m: float = 0.0, shift_north_m: float = 0.0) -> dict:
    import math

    dlat = 1 / 111_320.0
    dlon = 1 / (111_320.0 * math.cos(math.radians(lat)))
    cy, cx = lat + shift_north_m * dlat, lon + shift_east_m * dlon
    h = side_m / 2
    ring = [[cx - h * dlon, cy - h * dlat], [cx + h * dlon, cy - h * dlat],
            [cx + h * dlon, cy + h * dlat], [cx - h * dlon, cy + h * dlat]]
    ring.append(ring[0])
    return {"type": "Polygon", "coordinates": [ring]}
