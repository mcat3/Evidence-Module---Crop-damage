import logging
import shutil

from core.plugins import registry
from core.plugins.contract import EVIDENCE_PACKAGE

from backend.mining.services.job_results import publish_artifacts

from . import db
from .celery_app import celery_app
from .config import settings

log = logging.getLogger(__name__)


@celery_app.task(name="terraproof.run_analysis")
def run_analysis(job_id: str) -> dict | None:
    job = db.get_job(job_id)
    if job is None:
        raise ValueError(f"job {job_id} not found")
    model = registry.get(job["model_id"])
    if model is None:
        db.update_job(job_id, status="FAILED", stage="Failed",
                      error=f"The model {job['model_id']!r} isn't installed, so this analysis can't run.")
        return None
    db.update_job(job_id, status="RUNNING", stage="Queued for processing")
    work_dir = settings.work_dir / job_id
    try:
        summary = model.run(
            job["aoi_geojson"], job["target_date"].isoformat(),
            job["baseline_date"].isoformat() if job["baseline_date"] else None, work_dir,
            site_name=job["site_name"], progress=lambda stage: db.update_job(job_id, stage=stage))
        db.update_job(job_id, stage="Stage 5: evidence packaging (SHA-256 + PDF)")
        evidence = model.package(summary, work_dir, job_id)
        db.update_job(job_id, stage="Uploading artifacts to object storage")
        names = dict.fromkeys((*model.published_artifacts(summary), EVIDENCE_PACKAGE))
        artifacts = publish_artifacts(job_id, work_dir, names)
        if EVIDENCE_PACKAGE not in artifacts:
            raise RuntimeError(f"the model didn't write {EVIDENCE_PACKAGE}, so the results can't be checked")
        result = model.build_result(summary, evidence, artifacts, work_dir)
        db.update_job(job_id, status="SUCCESS", stage="Complete", result=result,
                      evidence_sha256=evidence["package_sha256"])
        return {"job_id": job_id, "package_sha256": evidence["package_sha256"]}
    except Exception as exc:
        log.exception("job %s failed", job_id)
        db.update_job(job_id, status="FAILED", stage="Failed", error=f"{type(exc).__name__}: {exc}"[:2000])
        raise
    finally:
        shutil.rmtree(work_dir, ignore_errors=True)
