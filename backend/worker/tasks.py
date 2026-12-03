"""Assessment job execution: run the ML pipeline, validate, package, store, render."""
from __future__ import annotations

import inspect
import logging
from typing import Any, Callable

from psycopg.types.json import Jsonb

from core.telemetry import RunRecorder

from backend.db.session import connection
from backend.schemas.evidence import EvidencePayload
from backend.services import dedup, storage
from backend.services.fingerprint import as_feature
from backend.services.packaging import build_envelope, verify_envelope
from backend.worker.celery_app import celery_app

log = logging.getLogger(__name__)


def _default_runner(job: dict[str, Any], progress=None) -> dict[str, Any]:
    # Imported lazily: the pipeline needs rasterio/GDAL, which only the worker image must carry.
    from core.models.agri.common.aoi import AOI
    from core.models.agri.pipelines.assessment.assess import run_assessment

    aoi = AOI.from_geojson(as_feature(job["canonical_geojson"], f"job {job['job_id']}"))
    return run_assessment(aoi, job["baseline_date"], job["target_date"], job["crop_type"],
                          case_meta={"case_id": f"job_{job['job_id']}", "title": "Agriculture Reports assessment"},
                          ground_truth_loss_pct=job["ground_truth_loss_pct"],
                          reference_yield_t_ha=job["reference_yield_t_ha"], progress=progress,
                          scenes=job.get("chosen_scenes"))


# Tests replace this with an offline runner; production uses the live satellite pipeline. A runner that takes
# `progress` hears about each stage (core/telemetry.py); one that doesn't is still fine.
PIPELINE_RUNNER: Callable[..., dict[str, Any]] = _default_runner

# Added by this worker after the pipeline's own stages. The site lists them by these names.
STAGE_SIGN = "Signing evidence package (SHA-256 + HMAC)"
STAGE_STORE = "Storing evidence and dossier"


def _run_pipeline(job: dict[str, Any], record: RunRecorder) -> dict[str, Any]:
    takes_progress = "progress" in inspect.signature(PIPELINE_RUNNER).parameters
    return PIPELINE_RUNNER(job, progress=record) if takes_progress else PIPELINE_RUNNER(job)


def _save_telemetry(job_id: str, stage: str | None, telemetry: dict[str, Any]) -> None:
    """On its own connection. Never call it while another open transaction has updated the job's row: it would wait
    for that row forever."""
    stage = stage or {"done": "Complete", "failed": "Failed"}.get(telemetry.get("status"))
    with connection() as conn:
        conn.execute("SET LOCAL lock_timeout = '5s'")  # a stuck save is logged and skipped, never a stuck run
        conn.execute("UPDATE assessment_jobs SET telemetry = %s, stage = COALESCE(%s, stage) WHERE job_id = %s",
                      (Jsonb(telemetry), stage, job_id))
        conn.commit()


def finalize_job(conn, job: dict[str, Any], evidence: dict[str, Any], record: RunRecorder | None = None) -> str:
    """Validate the evidence, write the signed package + rendered dossier, mark COMPLETED."""
    from backend.services.render import render_dossier

    def stage(name: str, details: dict | None = None) -> None:
        if record:
            record(name, details)

    stage(STAGE_SIGN)
    EvidencePayload.model_validate(evidence)  # zero-silent-nulls gate
    raw, sha = build_envelope(job, evidence)
    stage(STAGE_SIGN, {"package_sha256": sha, "bytes_package": len(raw), "schema_validated": True})
    stage(STAGE_STORE)
    json_uri = storage.put_bytes(f"jobs/{job['job_id']}/evidence.json", raw, "application/json")
    envelope, report = verify_envelope(raw, sha)
    html = render_dossier(envelope, report).encode("utf-8")
    html_uri = storage.put_bytes(f"jobs/{job['job_id']}/evidence.html", html, "text/html; charset=utf-8")
    stage(STAGE_STORE, {"files_uploaded": 2, "bytes_uploaded": len(raw) + len(html),
                        "integrity_check": "pass" if report.get("verified") else "fail"})
    dedup.set_status(conn, job["job_id"], "COMPLETED", evidence_json_uri=json_uri,
                     evidence_html_uri=html_uri, package_sha256=sha, error_message=None)
    return sha


@celery_app.task(name="agriproof.run_assessment_job", bind=True, max_retries=0)
def run_assessment_job(self, job_id: str) -> str:
    with connection() as conn:
        job = dedup.get_job(conn, job_id)
        if job is None:
            raise LookupError(f"job {job_id} not found")
        if job["status"] == "COMPLETED":
            return job["status"]
        dedup.set_status(conn, job_id, "RUNNING")
        conn.commit()
    record = RunRecorder(lambda stage, data: _save_telemetry(job_id, stage, data),
                         model="agriculture-damage", queued_at=job.get("created_at"))
    record.flush(force=True)  # the time it waited in the queue
    with record:
        try:
            evidence = _run_pipeline(job, record)
            with connection() as conn:
                finalize_job(conn, job, evidence, record)
                conn.commit()
            # Only after the commit: until then `conn` holds the job's row, and this saves on another connection.
            record.finish("done")
            log.info("job %s COMPLETED", job_id)
            return "COMPLETED"
        except Exception as exc:  # noqa: BLE001 - failures are persisted, not swallowed
            log.exception("job %s FAILED", job_id)
            error = f"{type(exc).__name__}: {exc}"[:2000]
            try:
                record.finish("failed", error)
            except Exception:  # noqa: BLE001 - telemetry must never hide the failure itself
                log.exception("job %s: couldn't save its telemetry", job_id)
            with connection() as conn:
                dedup.set_status(conn, job_id, "FAILED", error_message=error)
                conn.commit()
            return "FAILED"


def enqueue(job_id: str) -> None:
    run_assessment_job.delay(job_id)

