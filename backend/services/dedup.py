"""SHA-256 fingerprint + PostGIS spatial/temporal deduplication (CLAUDE.md §4A).

A new request is a duplicate of an existing (non-FAILED) job when the crop type, ground-truth
input, reference yield and images chosen in Explore are identical AND either
  * EXACT_FINGERPRINT: the request fingerprints are equal, or
  * SPATIOTEMPORAL_OVERLAP:
        ST_Area(ST_Intersection(new, existing)) / ST_Area(new) >= 0.85   (areas on the spheroid)
        AND |baseline offset| <= 5 days AND |target offset| <= 5 days.
PENDING/RUNNING jobs also match, so an in-flight computation is never started twice.
Check-and-insert runs under a transaction-scoped advisory lock: two concurrent identical
requests cannot both MISS. Every decision is written to `dedup_events`.
"""
from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from datetime import date
from typing import Any

import psycopg

from backend.config import get_settings
from backend.services.fingerprint import canonicalize_aoi, request_fingerprint

log = logging.getLogger(__name__)
DEDUP_LOCK_KEY = 0x41475250  # "AGRP"
MIN_AREA_HA, MAX_AREA_HA = 0.05, 500.0


class AOIAreaOutOfRange(ValueError):
    pass


@dataclass
class Submission:
    canonical_aoi: dict[str, Any]
    fingerprint: str
    baseline: date
    target: date
    crop_type: str
    force_recompute: bool = False
    ground_truth_loss_pct: float | None = None
    reference_yield_t_ha: float | None = None
    source: str = "api"
    chosen_scenes: dict[str, dict[str, str]] | None = None

    @classmethod
    def build(cls, aoi: dict[str, Any], baseline: date, target: date, crop_type: str, **kw: Any) -> "Submission":
        canon = canonicalize_aoi(aoi)
        scenes = kw.get("chosen_scenes") or None
        kw["chosen_scenes"] = scenes
        return cls(canon, request_fingerprint(canon, baseline, target, crop_type, scenes), baseline, target,
                   crop_type.lower(), **kw)

    @property
    def scenes_json(self) -> str | None:
        return json.dumps(self.chosen_scenes, sort_keys=True) if self.chosen_scenes else None


@dataclass
class DedupDecision:
    status: str                          # OVERLAP_HIT | MISS | FORCED_RECOMPUTE
    job: dict[str, Any]                  # the job the caller should follow
    match: dict[str, Any] | None = None  # set for OVERLAP_HIT (and FORCED_RECOMPUTE if one existed)


_MATCH_SQL = """
WITH req AS (SELECT ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326) AS g)
SELECT * FROM (
    SELECT j.job_id::text AS job_id, j.status, j.request_fingerprint,
           (j.request_fingerprint = %(fp)s) AS exact,
           ST_Area(ST_Intersection(j.geom, req.g)::geography)
               / NULLIF(ST_Area(req.g::geography), 0)  AS ratio_request,
           ST_Area(ST_Intersection(j.geom, req.g)::geography)
               / NULLIF(ST_Area(j.geom::geography), 0) AS ratio_existing,
           (j.baseline_date - %(b)s::date) AS baseline_offset,
           (j.target_date - %(t)s::date)   AS target_offset,
           j.created_at
    FROM assessment_jobs j, req
    WHERE j.status <> 'FAILED'
      AND j.crop_type = %(crop)s
      AND j.ground_truth_loss_pct IS NOT DISTINCT FROM %(gt)s::double precision
      AND j.reference_yield_t_ha  IS NOT DISTINCT FROM %(ry)s::double precision
      AND j.chosen_scenes         IS NOT DISTINCT FROM %(scenes)s::jsonb
      AND (
            j.request_fingerprint = %(fp)s
         OR (    j.geom && req.g
             AND ST_Intersects(j.geom, req.g)
             AND abs(j.baseline_date - %(b)s::date) <= %(tol)s
             AND abs(j.target_date   - %(t)s::date) <= %(tol)s)
      )
) m
WHERE m.exact OR m.ratio_request >= %(min_ratio)s
ORDER BY m.exact DESC,
         (m.status = 'COMPLETED') DESC,
         m.ratio_request DESC,
         abs(m.baseline_offset) + abs(m.target_offset),
         m.created_at DESC
LIMIT 1
"""


def find_match(conn: psycopg.Connection, sub: Submission) -> dict[str, Any] | None:
    s = get_settings()
    row = conn.execute(_MATCH_SQL, {
        "geom": json.dumps(sub.canonical_aoi), "fp": sub.fingerprint, "b": sub.baseline,
        "t": sub.target, "crop": sub.crop_type, "gt": sub.ground_truth_loss_pct,
        "ry": sub.reference_yield_t_ha, "scenes": sub.scenes_json, "tol": s.dedup_date_tolerance_days,
        "min_ratio": s.dedup_min_overlap_ratio,
    }).fetchone()
    if not row:
        return None
    return {
        "job_id": row["job_id"],
        "match_type": "EXACT_FINGERPRINT" if row["exact"] else "SPATIOTEMPORAL_OVERLAP",
        "overlap_pct_of_request": round(100 * float(row["ratio_request"] or 0), 2),
        "overlap_pct_of_existing": round(100 * float(row["ratio_existing"] or 0), 2),
        "baseline_offset_days": int(row["baseline_offset"]),
        "target_offset_days": int(row["target_offset"]),
        "job_status": row["status"],
    }


def _log_event(conn: psycopg.Connection, sub: Submission, match_type: str, match: dict | None,
               created_job_id: str | None) -> None:
    conn.execute(
        """INSERT INTO dedup_events (request_fingerprint, matched_job_id, match_type, overlap_ratio,
               overlap_ratio_of_existing, date_offset_days, force_recompute, created_job_id)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
        (sub.fingerprint, match["job_id"] if match else None, match_type,
         match["overlap_pct_of_request"] / 100 if match else None,
         match["overlap_pct_of_existing"] / 100 if match else None,
         max(abs(match["baseline_offset_days"]), abs(match["target_offset_days"])) if match else None,
         sub.force_recompute, created_job_id),
    )


def insert_job(conn: psycopg.Connection, sub: Submission, supersedes: str | None = None,
               status: str = "PENDING") -> dict[str, Any]:
    return conn.execute(
        """INSERT INTO assessment_jobs (request_fingerprint, geom, canonical_geojson, baseline_date,
               target_date, crop_type, status, ground_truth_loss_pct, reference_yield_t_ha,
               force_recompute, supersedes_job_id, aoi_area_ha, source, chosen_scenes)
           VALUES (%(fp)s, ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326), %(geom)s::jsonb, %(b)s, %(t)s,
                   %(crop)s, %(status)s, %(gt)s, %(ry)s, %(force)s, %(sup)s,
                   ST_Area(ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326)::geography) / 10000, %(src)s,
                   %(scenes)s::jsonb)
           RETURNING job_id::text AS job_id, status, request_fingerprint, aoi_area_ha""",
        {"fp": sub.fingerprint, "geom": json.dumps(sub.canonical_aoi), "b": sub.baseline,
         "t": sub.target, "crop": sub.crop_type, "status": status, "gt": sub.ground_truth_loss_pct,
         "ry": sub.reference_yield_t_ha, "force": sub.force_recompute, "sup": supersedes,
         "src": sub.source, "scenes": sub.scenes_json},
    ).fetchone()


def check_area(conn: psycopg.Connection, sub: Submission) -> float:
    ha = conn.execute("SELECT ST_Area(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)::geography) / 10000 AS ha",
                      (json.dumps(sub.canonical_aoi),)).fetchone()["ha"]
    if not (MIN_AREA_HA <= ha <= MAX_AREA_HA):
        raise AOIAreaOutOfRange(f"AOI area {ha:.3f} ha outside allowed range {MIN_AREA_HA}-{MAX_AREA_HA} ha")
    return float(ha)


def submit(conn: psycopg.Connection, sub: Submission) -> DedupDecision:
    """Dedup check + (if needed) job creation, atomically. Caller commits."""
    check_area(conn, sub)
    conn.execute("SELECT pg_advisory_xact_lock(%s)", (DEDUP_LOCK_KEY,))
    match = find_match(conn, sub)

    if match and not sub.force_recompute:
        _log_event(conn, sub, match["match_type"], match, None)
        job = get_job(conn, match["job_id"])
        log.info("dedup %s -> %s (%s, %.1f%%)", sub.fingerprint[:12], match["job_id"],
                 match["match_type"], match["overlap_pct_of_request"])
        return DedupDecision("OVERLAP_HIT", job, match)

    job = insert_job(conn, sub, supersedes=match["job_id"] if match else None)
    _log_event(conn, sub, "FORCED_RECOMPUTE" if sub.force_recompute else "MISS", match, job["job_id"])
    return DedupDecision("FORCED_RECOMPUTE" if sub.force_recompute else "MISS", get_job(conn, job["job_id"]), match)


def get_job(conn: psycopg.Connection, job_id: str) -> dict[str, Any] | None:
    return conn.execute(
        """SELECT job_id::text AS job_id, request_fingerprint, status, crop_type, baseline_date, target_date,
                  canonical_geojson, aoi_area_ha, ground_truth_loss_pct, reference_yield_t_ha,
                  force_recompute, supersedes_job_id::text AS supersedes_job_id, source,
                  evidence_json_uri, evidence_html_uri, package_sha256, error_message,
                  created_at, updated_at, completed_at, chosen_scenes
           FROM assessment_jobs WHERE job_id = %s""", (job_id,)).fetchone()


def set_status(conn: psycopg.Connection, job_id: str, status: str, **fields: Any) -> None:
    sets = ["status = %(status)s", "updated_at = now()"]
    if status == "COMPLETED":
        sets.append("completed_at = now()")
    for k in fields:
        sets.append(f"{k} = %({k})s")
    conn.execute(f"UPDATE assessment_jobs SET {', '.join(sets)} WHERE job_id = %(job_id)s",
                 {"status": status, "job_id": job_id, **fields})
