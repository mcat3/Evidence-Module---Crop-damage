"""Agriculture Reports v1 API.

POST /api/v1/assess                     dedup check first; 200 OVERLAP_HIT (cached) or 202 new job
                                        (images chosen in Explore are checked first: backend/api/explore.py)
GET  /api/v1/jobs/{job_id}              job status
GET  /api/v1/evidence/{job_id}/json     signed evidence package + integrity verification
GET  /api/v1/evidence/{job_id}/html     printable HTML Evidence Dossier
GET  /api/v1/demo/cases                 pre-cached demo requests (for the UI)
"""
from __future__ import annotations

import json
import uuid
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse

from backend.api.explore import check_chosen_scenes
from backend.db.session import connection
from backend.schemas.evidence import AssessRequest
from backend.services import dedup, storage
from backend.services.fingerprint import InvalidAOI
from backend.services.packaging import verify_envelope
from backend.services.render import render_dossier, render_pending
from core import telemetry

router = APIRouter(prefix="/api/v1")
DEMO_DIR = Path(__file__).resolve().parents[2] / "demo" / "agri"


def _jsonable(v: Any) -> Any:
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    if isinstance(v, uuid.UUID):
        return str(v)
    return v


def _links(job_id: str) -> dict[str, str]:
    return {"job": f"/api/v1/jobs/{job_id}", "evidence_json": f"/api/v1/evidence/{job_id}/json",
            "evidence_html": f"/api/v1/evidence/{job_id}/html"}


def _load_job(job_id: str) -> dict[str, Any]:
    try:
        uuid.UUID(job_id)
    except ValueError:
        raise HTTPException(404, detail={"error": "JOB_NOT_FOUND", "job_id": job_id})
    with connection() as conn:
        job = dedup.get_job(conn, job_id)
    if job is None:
        raise HTTPException(404, detail={"error": "JOB_NOT_FOUND", "job_id": job_id})
    return job


def _job_status(job: dict[str, Any]) -> dict[str, Any]:
    out = {k: _jsonable(job[k]) for k in ("job_id", "status", "request_fingerprint", "crop_type",
                                          "baseline_date", "target_date", "aoi_area_ha", "source",
                                          "created_at", "updated_at", "chosen_scenes") if job.get(k) is not None}
    if job.get("completed_at"):
        out["completed_at"] = _jsonable(job["completed_at"])
    if job["status"] == "FAILED":
        out["error"] = job.get("error_message") or "UNKNOWN"
    out["links"] = _links(job["job_id"])
    return out


def _load_envelope(job: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    raw = storage.get_bytes(job["evidence_json_uri"])
    return verify_envelope(raw, job["package_sha256"])


@router.post("/assess", responses={200: {"description": "OVERLAP_HIT: cached evidence"},
                                   202: {"description": "MISS / FORCED_RECOMPUTE: job queued"}})
def assess(req: AssessRequest) -> JSONResponse:
    from backend.worker.tasks import enqueue

    try:
        scenes = req.chosen_scenes.as_dict() if req.chosen_scenes else None
        sub = dedup.Submission.build(req.aoi, req.baseline_date, req.target_date, req.crop_type,
                                     force_recompute=req.force_recompute,
                                     ground_truth_loss_pct=req.ground_truth_loss_pct,
                                     reference_yield_t_ha=req.reference_yield_t_ha, chosen_scenes=scenes)
        if scenes:
            check_chosen_scenes(sub.canonical_aoi, req.baseline_date, req.target_date, scenes)
        with connection() as conn:
            decision = dedup.submit(conn, sub)
            conn.commit()
    except (InvalidAOI, dedup.AOIAreaOutOfRange) as exc:
        raise HTTPException(422, detail={"error": "INVALID_AOI", "message": str(exc)})

    job = decision.job
    body: dict[str, Any] = {
        "job_id": job["job_id"],
        "status": job["status"],
        "deduplication_status": decision.status,
        "request_fingerprint": sub.fingerprint,
        "links": _links(job["job_id"]),
    }
    if decision.match:
        key = "match" if decision.status == "OVERLAP_HIT" else "superseded_match"
        body[key] = decision.match
        body["overlap_pct"] = decision.match["overlap_pct_of_request"]
        body["overlapping_job_id"] = decision.match["job_id"]

    if decision.status == "OVERLAP_HIT":
        if job["status"] == "COMPLETED":
            envelope, report = _load_envelope(job)
            body["evidence_package"] = envelope
            body["integrity"] = report
        else:
            body["evidence_status"] = job["status"]  # in-flight: follow links.evidence_json
        return JSONResponse(body, status_code=200)

    enqueue(job["job_id"])
    return JSONResponse(body, status_code=202)


@lru_cache(maxsize=1)
def _demo_titles() -> dict[str, dict[str, str]]:
    """Demo cases by request fingerprint, so the UI can name the parcels the demos were seeded on."""
    out = {}
    for p in sorted(DEMO_DIR.glob("*/assessment.json")):
        ev = json.loads(p.read_text(encoding="utf-8"))
        r = ev["request"]
        try:
            sub = dedup.Submission.build(r["aoi"], date.fromisoformat(r["baseline_date"]),
                                         date.fromisoformat(r["target_date"]), r["crop_type"])
        except (InvalidAOI, KeyError, ValueError):
            continue
        out[sub.fingerprint] = {"case_id": ev.get("case", {}).get("case_id", p.parent.name),
                                "case_title": ev.get("case", {}).get("title", p.parent.name)}
    return out


@router.get("/jobs")
def list_jobs(limit: int = 25) -> list[dict[str, Any]]:
    """Most recent jobs, for the UI's parcels table.

    `aoi` is the outline, rounded to 9 decimals, and `aoi_key` is a hash of it: jobs on exactly the same outline share
    a key, so the UI can group them into one parcel. Outlines that only overlap never do.
    """
    with connection() as conn:
        rows = conn.execute(
            """SELECT job_id::text AS job_id, status, source, crop_type, baseline_date, target_date,
                      aoi_area_ha, created_at, completed_at, request_fingerprint, chosen_scenes,
                      ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lon,
                      ST_AsGeoJSON(geom, 9)::jsonb AS aoi, md5(ST_AsGeoJSON(geom, 9)) AS aoi_key
               FROM assessment_jobs ORDER BY created_at DESC LIMIT %s""",
            (max(1, min(limit, 500)),)).fetchall()
    demos = _demo_titles()
    out = []
    for r in rows:
        row = {k: _jsonable(v) for k, v in r.items() if v is not None and k != "request_fingerprint"}
        if r["source"] == "demo_seed" and r["request_fingerprint"] in demos:
            row |= demos[r["request_fingerprint"]]
        out.append(row | {"links": _links(r["job_id"])})
    return out


@router.get("/jobs/{job_id}")
def job_status(job_id: str) -> dict[str, Any]:
    """The job, plus how its run is going: each stage's times and findings (`telemetry`), the database's clock
    (`server_time`, so the page can time a running stage), and while it waits or runs, how long earlier live runs took
    (`estimate`)."""
    job = _load_job(job_id)
    out = _job_status(job)
    with connection() as conn:
        live = conn.execute("SELECT stage, telemetry, now() AS server_time FROM assessment_jobs WHERE job_id = %s",
                            (job_id,)).fetchone()
        history = conn.execute(
            """SELECT telemetry, TRUE AS has_baseline, EXTRACT(EPOCH FROM completed_at - created_at)::float AS total_s
               FROM assessment_jobs WHERE status = 'COMPLETED' AND source <> 'demo_seed' AND completed_at IS NOT NULL
               ORDER BY created_at DESC LIMIT 20""").fetchall() if job["status"] in ("PENDING", "RUNNING") else []
    out["server_time"] = _jsonable(live["server_time"])
    if live["stage"]:
        out["stage"] = live["stage"]
    if live["telemetry"]:
        out["telemetry"] = live["telemetry"]
    if job["status"] in ("PENDING", "RUNNING"):
        out["estimate"] = telemetry.estimate(history, has_baseline=True)  # every assessment has two dates
    return out


@router.get("/evidence/{job_id}/verify")
def evidence_verify(job_id: str) -> JSONResponse:
    """Re-run the integrity check on the stored package (SHA-256 vs database + HMAC)."""
    job = _load_job(job_id)
    if job["status"] != "COMPLETED":
        return JSONResponse(_job_status(job), status_code=202 if job["status"] in ("PENDING", "RUNNING") else 409)
    from datetime import timezone

    _, report = _load_envelope(job)
    return JSONResponse({"job_id": job_id, "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                         "evidence_json_uri": job["evidence_json_uri"], **report},
                        status_code=200 if report["verified"] else 409)


@router.get("/evidence/{job_id}/json")
def evidence_json(job_id: str) -> JSONResponse:
    job = _load_job(job_id)
    if job["status"] in ("PENDING", "RUNNING"):
        return JSONResponse(_job_status(job), status_code=202)
    if job["status"] == "FAILED":
        return JSONResponse({"error": "JOB_FAILED", "job": _job_status(job)}, status_code=409)
    envelope, report = _load_envelope(job)
    if not report["verified"]:
        return JSONResponse({"error": "INTEGRITY_CHECK_FAILED", "job_id": job_id, "integrity": report},
                            status_code=409)
    return JSONResponse({**envelope, "verification": report},
                        headers={"X-AgriProof-Package-SHA256": report["recomputed_sha256"]})


@router.get("/evidence/{job_id}/html", response_class=HTMLResponse)
def evidence_html(job_id: str) -> HTMLResponse:
    job = _load_job(job_id)
    if job["status"] != "COMPLETED":
        code = 202 if job["status"] in ("PENDING", "RUNNING") else 409
        return HTMLResponse(render_pending(job), status_code=code)
    envelope, report = _load_envelope(job)
    # Rendered live from the verified package so a tampered package shows the failure banner.
    return HTMLResponse(render_dossier(envelope, report),
                        headers={"X-AgriProof-Package-SHA256": report["recomputed_sha256"]})


@router.get("/demo/cases")
def demo_cases() -> list[dict[str, Any]]:
    cases = []
    for p in sorted(DEMO_DIR.glob("*/assessment.json")):
        ev = json.loads(p.read_text(encoding="utf-8"))
        r = ev["request"]
        cases.append({"case_id": ev.get("case", {}).get("case_id", p.parent.name),
                      "title": ev.get("case", {}).get("title", p.parent.name),
                      "request": {"aoi": r["aoi"], "baseline_date": r["baseline_date"],
                                  "target_date": r["target_date"], "crop_type": r["crop_type"]}})
    return cases
