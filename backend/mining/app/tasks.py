import logging
import shutil

from core.plugins import registry
from core.plugins.contract import EVIDENCE_PACKAGE

from backend.mining.services.job_results import publish_artifacts

from . import db
from .celery_app import celery_app
from .config import settings
from .telemetry import RunRecorder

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
    record = RunRecorder(lambda stage, telemetry: db.update_job(job_id, stage=stage, telemetry=telemetry),
                         model=f"{model.manifest.id}@{model.manifest.version}", queued_at=job.get("created_at"))
    record.flush(force=True)  # the time it waited in the queue
    work_dir = settings.work_dir / job_id
    with record:
        try:
            summary = model.run(
                job["aoi_geojson"], job["target_date"].isoformat(),
                job["baseline_date"].isoformat() if job["baseline_date"] else None, work_dir,
                site_name=job["site_name"], progress=record)
            packaging = "Stage 5: evidence packaging (SHA-256 + PDF)"
            record(packaging)
            evidence = model.package(summary, work_dir, job_id)
            record(packaging, {"package_sha256": evidence["package_sha256"],
                               "files": _sizes(work_dir, (EVIDENCE_PACKAGE, "evidence_report.pdf"))})
            uploading = "Uploading artifacts to object storage"
            record(uploading)
            names = dict.fromkeys((*model.published_artifacts(summary), EVIDENCE_PACKAGE))
            artifacts = publish_artifacts(job_id, work_dir, names)
            record(uploading, {"files_uploaded": len(artifacts), "files_missing": len(names) - len(artifacts),
                               "bytes_uploaded": sum(a.get("bytes", 0) for a in artifacts.values())})
            if EVIDENCE_PACKAGE not in artifacts:
                raise RuntimeError(f"the model didn't write {EVIDENCE_PACKAGE}, so the results can't be checked")
            result = model.build_result(summary, evidence, artifacts, work_dir)
            record.finish("done")
            db.update_job(job_id, status="SUCCESS", stage="Complete", result=result,
                          evidence_sha256=evidence["package_sha256"], telemetry=record.snapshot())
            return {"job_id": job_id, "package_sha256": evidence["package_sha256"]}
        except Exception as exc:
            log.exception("job %s failed", job_id)
            error = f"{type(exc).__name__}: {exc}"[:2000]
            try:
                record.finish("failed", error)
            except Exception:
                log.exception("job %s: couldn't save its telemetry", job_id)
            db.update_job(job_id, status="FAILED", stage="Failed", error=error)
            raise
        finally:
            shutil.rmtree(work_dir, ignore_errors=True)


def _sizes(folder, names) -> dict:
    return {name: (folder / name).stat().st_size for name in names if (folder / name).exists()}
