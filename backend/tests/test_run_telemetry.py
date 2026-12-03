"""A run's stages, times and findings (core/telemetry.py) are saved with the job and returned with its status."""
from __future__ import annotations

from backend.tests.conftest import square
from backend.worker import tasks

REQ = {"aoi": square(), "baseline_date": "2023-07-15", "target_date": "2023-09-15", "crop_type": "soybean"}


def names(telemetry):
    return [step["name"] for step in telemetry["steps"]]


def test_a_finished_run_keeps_each_stage_with_its_time_and_findings(client, offline_pipeline):
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    status = client.get(f"/api/v1/jobs/{job_id}").json()
    assert status["status"] == "COMPLETED" and status["stage"] == "Complete"
    assert "server_time" in status and "estimate" not in status  # projections are only for runs still going
    tele = status["telemetry"]
    assert tele["status"] == "done" and tele["worker"]["model"] == "agriculture-damage"
    assert names(tele) == ["Queued", tasks.STAGE_SIGN, tasks.STAGE_STORE]
    sign, store = tele["steps"][1:]
    evidence = client.get(f"/api/v1/evidence/{job_id}/json").json()
    assert sign["details"]["package_sha256"] == evidence["integrity"]["package_sha256"]
    assert store["details"]["files_uploaded"] == 2 and store["details"]["integrity_check"] == "pass"
    assert all(step["duration_s"] is not None and step["status"] == "done" for step in tele["steps"])


def test_a_runner_that_takes_progress_reports_its_own_stages(client, offline_pipeline, monkeypatch):
    plain = tasks.PIPELINE_RUNNER

    def reporting(job, progress=None):
        progress("Land cover: ESA WorldCover")
        progress("Land cover: ESA WorldCover", {"cropland_fraction": 0.97})
        progress("Sentinel-2 optical")
        return plain(job)

    monkeypatch.setattr(tasks, "PIPELINE_RUNNER", reporting)
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    tele = client.get(f"/api/v1/jobs/{job_id}").json()["telemetry"]
    assert names(tele)[1:3] == ["Land cover: ESA WorldCover", "Sentinel-2 optical"]
    assert tele["steps"][1]["details"] == {"cropland_fraction": 0.97}


def test_a_failed_run_marks_the_stage_it_failed_in(client, offline_pipeline, monkeypatch):
    def failing(job, progress=None):
        progress("Sentinel-1 SAR")
        raise RuntimeError("STAC outage")

    monkeypatch.setattr(tasks, "PIPELINE_RUNNER", failing)
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    status = client.get(f"/api/v1/jobs/{job_id}").json()
    assert status["status"] == "FAILED"
    step = status["telemetry"]["steps"][-1]
    assert step["name"] == "Sentinel-1 SAR" and step["status"] == "failed" and "STAC outage" in step["error"]


def test_a_waiting_job_is_projected_from_earlier_live_runs(client, offline_pipeline, db):
    done = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    again = client.post("/api/v1/assess", json={**REQ, "force_recompute": True}).json()["job_id"]
    db.execute("UPDATE assessment_jobs SET completed_at = created_at + interval '80 seconds' WHERE job_id = %s", (done,))
    db.execute("UPDATE assessment_jobs SET status = 'RUNNING', completed_at = NULL WHERE job_id = %s", (again,))
    db.commit()
    est = client.get(f"/api/v1/jobs/{again}").json()["estimate"]
    assert est["runs"] == 1 and est["total_s"] == 80
    assert est["steps"][tasks.STAGE_SIGN] >= 0  # the finished run recorded its stages
