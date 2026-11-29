"""Dependency health probes for PostGIS, Redis and MinIO.

Every probe returns an explicit status dict and never raises, so a dead dependency
is reported as DOWN with a reason instead of crashing the caller.
"""
from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import psycopg
import redis
from minio import Minio

from backend.config import Settings, get_settings


def _timed(fn) -> dict[str, Any]:
    start = time.perf_counter()
    try:
        detail = fn()
        return {"status": "UP", "latency_ms": round((time.perf_counter() - start) * 1000, 1), **detail}
    except Exception as exc:  # noqa: BLE001 - health probes must report, not raise
        return {"status": "DOWN", "reason": f"{type(exc).__name__}: {exc}"}


def check_postgis(s: Settings) -> dict[str, Any]:
    def probe():
        with psycopg.connect(s.database_dsn, connect_timeout=3) as conn:
            postgis = conn.execute("SELECT PostGIS_Full_Version()").fetchone()[0]
            tables = [
                r[0]
                for r in conn.execute(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_schema='public' AND table_name IN ('assessment_jobs','dedup_events') "
                    "ORDER BY table_name"
                ).fetchall()
            ]
            # Real geometry round-trip proves the extension is functional, not just installed.
            area = conn.execute(
                "SELECT ST_Area(ST_GeomFromText('POLYGON((0 0,1 0,1 1,0 1,0 0))', 4326))"
            ).fetchone()[0]
        return {"postgis_version": postgis.split('"')[1], "schema_tables": tables, "geometry_check": area == 1.0}

    return _timed(probe)


def check_redis(s: Settings) -> dict[str, Any]:
    def probe():
        client = redis.Redis.from_url(s.redis_url, socket_connect_timeout=3)
        client.ping()
        return {"redis_version": client.info("server")["redis_version"]}

    return _timed(probe)


def check_minio(s: Settings, ensure_buckets: bool = False) -> dict[str, Any]:
    def probe():
        client = Minio(
            s.minio_endpoint,
            access_key=s.minio_root_user,
            secret_key=s.minio_root_password,
            secure=s.minio_secure,
        )
        if ensure_buckets:
            for bucket in s.bucket_list:
                if not client.bucket_exists(bucket):
                    client.make_bucket(bucket)
        existing = {b.name for b in client.list_buckets()}
        return {"buckets": {b: (b in existing) for b in s.bucket_list}}

    return _timed(probe)


MODEL_PATH = (Path(__file__).resolve().parents[2] / "core" / "models" / "agri" / "artifacts"
              / "agriproof_rf.joblib")


def check_model() -> dict[str, Any]:
    def probe():
        if not MODEL_PATH.exists():
            raise FileNotFoundError("model artifact missing: run the pipeline `train` command")
        return {"artifact": MODEL_PATH.name, "size_mb": round(MODEL_PATH.stat().st_size / 1e6, 1)}

    return _timed(probe)


def check_all(ensure_buckets: bool = False, include_model: bool = True) -> dict[str, Any]:
    s = get_settings()
    deps = {
        "postgis": check_postgis(s),
        "redis": check_redis(s),
        "minio": check_minio(s, ensure_buckets=ensure_buckets),
    }
    if include_model:
        deps["model"] = check_model()
    overall = "UP" if all(d["status"] == "UP" for d in deps.values()) else "DEGRADED"
    return {"status": overall, "dependencies": deps}
