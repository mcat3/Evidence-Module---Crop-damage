import json
import uuid
from contextlib import contextmanager

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .config import settings

SCHEMA_SQL = """
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS aois (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL,
    geom        GEOMETRY(Polygon, 4326) NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS aois_geom_idx ON aois USING GIST (geom);
CREATE TABLE IF NOT EXISTS analysis_jobs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    aoi_id          UUID NOT NULL REFERENCES aois(id) ON DELETE CASCADE,
    target_date     DATE NOT NULL,
    baseline_date   DATE,
    status          TEXT NOT NULL DEFAULT 'PENDING',
    is_demo         BOOLEAN NOT NULL DEFAULT FALSE,
    evidence_sha256 TEXT,
    result          JSONB,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS error TEXT;
-- The model that made the run (core/plugins). Runs from before models could be added are all Mining activity.
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS model_id TEXT NOT NULL DEFAULT 'mining-activity';
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS model_version TEXT;
-- How long each stage took and what it found (app/telemetry.py). Null for runs from before it was recorded.
ALTER TABLE analysis_jobs ADD COLUMN IF NOT EXISTS telemetry JSONB;
CREATE INDEX IF NOT EXISTS analysis_jobs_aoi_idx ON analysis_jobs (aoi_id);
CREATE TABLE IF NOT EXISTS explore_areas (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        TEXT NOT NULL,
    geom        GEOMETRY(Geometry, 4326) NOT NULL,
    satellite   TEXT NOT NULL,
    start_date  DATE NOT NULL,
    end_date    DATE NOT NULL,
    max_cloud   INTEGER NOT NULL,
    images      JSONB NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE explore_areas ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'all';
ALTER TABLE explore_areas ADD COLUMN IF NOT EXISTS frequency_days INTEGER;
"""

AREA_COLUMNS = ("id, name, ST_AsGeoJSON(geom, 15)::json AS geometry, satellite, start_date, end_date, max_cloud, "
                "frequency, frequency_days, images, created_at, updated_at")

JOB_COLUMNS = """
    j.id, j.status, j.stage, j.error, j.is_demo, j.model_id, j.model_version, j.target_date, j.baseline_date,
    j.evidence_sha256, j.result, j.telemetry, j.created_at, j.updated_at, now() AS server_time, a.name AS site_name,
    ST_AsGeoJSON(a.geom)::json AS aoi_geojson, ST_Area(a.geom::geography) / 10000 AS aoi_area_ha
"""

# Shown in lists of jobs. The target image's details are null until a job has finished.
JOB_SUMMARY = """
    j.id, j.status, j.stage, j.is_demo, j.model_id, j.target_date, j.baseline_date, j.evidence_sha256, j.created_at, j.updated_at,
    a.name AS site_name, j.result->'scenes'->'target'->>'scene_id' AS target_scene_id,
    j.result->'scenes'->'target'->'aoi_cloud_pct' AS target_cloud_pct
"""

# The same outline, wherever it starts and whichever way round it goes. JOB_COLUMNS rounds outlines to 9 decimals (under a
# millimetre), so running an analysis again can store a rounded copy. Areas that only overlap never match.
OUTLINE = "ST_Normalize(ST_GeomFromGeoJSON(ST_AsGeoJSON({}, 9)))"
SAME_OUTLINE = (f"a.geom && ST_Expand(t.geom, 0.000001) "
                f"AND ST_OrderingEquals({OUTLINE.format('a.geom')}, {OUTLINE.format('t.geom')})")


@contextmanager
def connect():
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        yield conn


def ensure_schema() -> None:
    with connect() as conn:
        conn.execute(SCHEMA_SQL)


def aoi_area_km2(aoi_geojson: dict) -> tuple[float, bool]:
    with connect() as conn:
        row = conn.execute(
            "SELECT ST_Area(g::geography) / 1e6 AS km2, ST_IsValid(g) AS valid "
            "FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326) AS g) s",
            (json.dumps(aoi_geojson),)).fetchone()
    return float(row["km2"]), bool(row["valid"])


def create_job(name: str, aoi_geojson: dict, target_date: str, baseline_date: str | None, *,
               job_id: uuid.UUID | None = None, is_demo: bool = False, model_id: str = "mining-activity",
               model_version: str | None = None) -> uuid.UUID:
    job_id = job_id or uuid.uuid4()
    with connect() as conn:
        aoi_id = conn.execute(
            "INSERT INTO aois (name, geom) VALUES (%s, ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)) RETURNING id",
            (name, json.dumps(aoi_geojson))).fetchone()["id"]
        conn.execute(
            "INSERT INTO analysis_jobs (id, aoi_id, target_date, baseline_date, status, is_demo, model_id, model_version) "
            "VALUES (%s, %s, %s, %s, 'PENDING', %s, %s, %s)",
            (job_id, aoi_id, target_date, baseline_date, is_demo, model_id, model_version))
    return job_id


def update_job(job_id, *, status: str | None = None, stage: str | None = None, error: str | None = None,
               result: dict | None = None, evidence_sha256: str | None = None, telemetry: dict | None = None) -> None:
    sets, params = ["updated_at = now()"], []
    for col, val in (("status", status), ("stage", stage), ("error", error), ("evidence_sha256", evidence_sha256)):
        if val is not None:
            sets.append(f"{col} = %s")
            params.append(val)
    for col, val in (("result", result), ("telemetry", telemetry)):
        if val is not None:
            sets.append(f"{col} = %s")
            params.append(Jsonb(val))
    with connect() as conn:
        conn.execute(f"UPDATE analysis_jobs SET {', '.join(sets)} WHERE id = %s", (*params, job_id))


def get_job(job_id) -> dict | None:
    with connect() as conn:
        return conn.execute(f"SELECT {JOB_COLUMNS} FROM analysis_jobs j JOIN aois a ON a.id = j.aoi_id "
                            "WHERE j.id = %s", (job_id,)).fetchone()


def run_history(model_id: str, limit: int = 20) -> list[dict]:
    """Earlier successful runs of a model, newest first, for projecting how long a new one will take. Demos are left out,
    because they're loaded, not run."""
    with connect() as conn:
        return conn.execute(
            "SELECT telemetry, baseline_date IS NOT NULL AS has_baseline, "
            "EXTRACT(EPOCH FROM updated_at - created_at)::float AS total_s FROM analysis_jobs "
            "WHERE status = 'SUCCESS' AND NOT is_demo AND model_id = %s ORDER BY created_at DESC LIMIT %s",
            (model_id, limit)).fetchall()


def list_jobs(limit: int = 50) -> list[dict]:
    with connect() as conn:
        return conn.execute(
            f"SELECT {JOB_SUMMARY} FROM analysis_jobs j JOIN aois a ON a.id = j.aoi_id "
            "ORDER BY j.created_at DESC LIMIT %s", (limit,)).fetchall()


def _jobs_on(outline_sql: str, row_id: uuid.UUID) -> list[dict]:
    with connect() as conn:
        return conn.execute(
            f"SELECT {JOB_SUMMARY} FROM analysis_jobs j JOIN aois a ON a.id = j.aoi_id "
            f"JOIN ({outline_sql}) t ON {SAME_OUTLINE} ORDER BY j.created_at DESC", (row_id,)).fetchall()


def jobs_on_area(area_id: uuid.UUID) -> list[dict]:
    """Every job with the same outline as a saved AOI, newest first."""
    return _jobs_on("SELECT geom FROM explore_areas WHERE id = %s", area_id)


def jobs_like(job_id: uuid.UUID) -> list[dict]:
    """Every job with the same outline as this one, including itself, newest first."""
    return _jobs_on("SELECT o.geom FROM aois o JOIN analysis_jobs k ON k.aoi_id = o.id WHERE k.id = %s", job_id)


def delete_job(job_id) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM aois WHERE id = (SELECT aoi_id FROM analysis_jobs WHERE id = %s)", (job_id,))


def delete_area(area_id: uuid.UUID) -> bool:
    """Returns False if there was no area with this ID."""
    with connect() as conn:
        return conn.execute("DELETE FROM explore_areas WHERE id = %s RETURNING id", (area_id,)).fetchone() is not None


def list_areas(limit: int = 200) -> list[dict]:
    with connect() as conn:
        return conn.execute(f"SELECT {AREA_COLUMNS} FROM explore_areas ORDER BY updated_at DESC LIMIT %s", (limit,)).fetchall()


def get_area(area_id: uuid.UUID) -> dict | None:
    with connect() as conn:
        return conn.execute(f"SELECT {AREA_COLUMNS} FROM explore_areas WHERE id = %s", (area_id,)).fetchone()


def rename_area(area_id: uuid.UUID, name: str) -> dict | None:
    """Changes only the name. Returns None if there's no area with this ID."""
    with connect() as conn:
        return conn.execute(f"UPDATE explore_areas SET name = %s, updated_at = now() WHERE id = %s RETURNING {AREA_COLUMNS}",
                            (name, area_id)).fetchone()


def save_area(area_id: uuid.UUID | None, area: dict) -> dict | None:
    """Create an area, or update the one with this ID. Returns None if that ID doesn't exist."""
    values = (area["name"], json.dumps(area["geometry"]), area["satellite"], area["start_date"], area["end_date"],
              area["max_cloud"], area["frequency"], area["frequency_days"], Jsonb(area["images"]))
    with connect() as conn:
        if area_id is None:
            return conn.execute(
                "INSERT INTO explore_areas (name, geom, satellite, start_date, end_date, max_cloud, frequency, "
                "frequency_days, images) "
                "VALUES (%s, ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326), %s, %s, %s, %s, %s, %s, %s) "
                f"RETURNING {AREA_COLUMNS}", values).fetchone()
        return conn.execute(
            "UPDATE explore_areas SET name = %s, geom = ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326), satellite = %s, "
            "start_date = %s, end_date = %s, max_cloud = %s, frequency = %s, frequency_days = %s, images = %s, updated_at = now() "
            f"WHERE id = %s RETURNING {AREA_COLUMNS}", (*values, area_id)).fetchone()
