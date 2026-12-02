"""Models that can be installed and removed (core/plugins). The test models are in fixtures/echo_plugin.py."""
import inspect
import json
import logging
import uuid
from dataclasses import replace
from importlib.metadata import EntryPoint
from datetime import date

import pytest
from fastapi.testclient import TestClient

from backend.mining import plugin as mining_plugin
from backend.mining.app import db, main, storage, tasks
from core.plugins import registry
from core.plugins.contract import ENTRY_POINT_GROUP, EVIDENCE_PACKAGE

client = TestClient(main.app)  # not used as a context manager, so start-up (database and storage) doesn't run
FIXTURES = "backend.mining.tests.fixtures.echo_plugin"
SQUARE = {"type": "Polygon", "coordinates": [[[82.54, 22.33], [82.55, 22.33], [82.55, 22.34], [82.54, 22.34], [82.54, 22.33]]]}


def installed_as_packages(monkeypatch, *names: str) -> None:
    """Registers test models as if packages had added them to the entry point group."""
    entries = [EntryPoint(name=name, value=f"{FIXTURES}:{name}" if ":" not in name else name, group=ENTRY_POINT_GROUP)
               for name in names]
    monkeypatch.setattr(registry, "_discovered", lambda: entries)
    registry.refresh()


@pytest.fixture(autouse=True)
def fresh_registry():
    registry.refresh()
    yield
    registry.refresh()


@pytest.fixture
def echo(monkeypatch):
    installed_as_packages(monkeypatch, "plugin")


# ---------------------------------------------------------------- finding models

def test_with_nothing_installed_only_mining_activity_is_listed(monkeypatch):
    installed_as_packages(monkeypatch)
    assert list(registry.installed()) == ["mining-activity"]
    listed = client.get("/api/models").json()
    assert [model["id"] for model in listed] == ["mining-activity"]
    assert listed[0]["window_days"] == 15 and listed[0]["satellite"] == "Sentinel-2"
    assert [name for name, _ in listed[0]["steps"]] == ["Land cover", "Change", "Risks", "Minerals", "Evidence"]


def test_an_installed_model_is_listed_after_the_built_in_one(echo):
    assert [model["id"] for model in client.get("/api/models").json()] == ["mining-activity", "echo"]


def test_a_removed_model_is_no_longer_listed(monkeypatch, echo):
    assert registry.get("echo")
    installed_as_packages(monkeypatch)  # pip uninstall, then a restart
    assert registry.get("echo") is None
    assert "echo" not in [model["id"] for model in client.get("/api/models").json()]


def test_broken_old_and_copycat_models_are_left_out_and_the_reason_is_logged(monkeypatch, caplog):
    caplog.set_level(logging.ERROR, logger=registry.__name__)
    installed_as_packages(monkeypatch, "plugin", "old", "copycat", "not_a_model", f"{FIXTURES}_missing:plugin")
    models = registry.installed()
    assert list(models) == ["mining-activity", "echo"]
    assert models["mining-activity"] is mining_plugin.plugin  # a package can't replace a built-in model
    logged = caplog.text
    assert "contract version 0" in logged
    assert "already uses the ID 'mining-activity'" in logged
    assert "doesn't have a manifest" in logged
    assert "couldn't be loaded" in logged


def test_mining_activity_searches_the_same_days_as_the_pipeline():
    from core.models.mining.ingestion import ingest

    assert inspect.signature(ingest).parameters["window_days"].default == mining_plugin.WINDOW_DAYS


# ---------------------------------------------------------------- starting a run

@pytest.fixture
def created(monkeypatch):
    calls = []
    monkeypatch.setattr(db, "aoi_area_km2", lambda aoi: (1.2, True))
    monkeypatch.setattr(db, "create_job", lambda *args, **kwargs: calls.append(kwargs) or uuid.uuid4())
    monkeypatch.setattr(db, "get_job", lambda job_id: job_row(job_id, **calls[-1]))
    monkeypatch.setattr(main.celery_app, "send_task", lambda *args, **kwargs: None)
    return calls


def job_row(job_id, *, model_id="mining-activity", model_version=None, **job):
    return {"id": job_id, "status": "PENDING", "is_demo": False, "site_name": "Test", "target_date": date(2024, 3, 1),
            "baseline_date": date(2023, 3, 1), "aoi_geojson": SQUARE, "model_id": model_id, "model_version": model_version,
            **job}


def request(**extra):
    return {"aoi_geojson": SQUARE, "target_date": "2024-03-01", "baseline_date": "2023-03-01", **extra}


def test_a_page_that_sends_no_model_runs_mining_activity(created):
    reply = client.post("/api/jobs", json=request())
    assert reply.status_code == 202
    assert created == [{"model_id": "mining-activity", "model_version": mining_plugin.MANIFEST.version}]
    assert reply.json()["model_id"] == "mining-activity"


def test_a_run_is_tagged_with_its_model_and_version(created, echo):
    reply = client.post("/api/jobs", json=request(model_id="echo"))
    assert reply.status_code == 202
    assert created == [{"model_id": "echo", "model_version": "0.1.0"}]
    assert reply.json()["model_id"] == "echo"


@pytest.mark.parametrize("extra, message", [
    ({"model_id": "echo"}, "isn't installed"),
    ({"model_id": "mining-activity", "baseline_date": None}, None),
])
def test_only_installed_models_can_run(created, extra, message):
    reply = client.post("/api/jobs", json=request(**extra))
    if message:
        assert reply.status_code == 422 and message in reply.json()["detail"]
        assert created == []
    else:
        assert reply.status_code == 202


def test_a_model_s_own_rules_are_checked(monkeypatch, created, echo):
    assert "needs a baseline" in client.post("/api/jobs", json=request(model_id="echo", baseline_date=None)).json()["detail"]
    monkeypatch.setattr(db, "aoi_area_km2", lambda aoi: (12.0, True))
    assert "the limit is 10 km2" in client.post("/api/jobs", json=request(model_id="echo")).json()["detail"]
    monkeypatch.setattr(registry.installed()["echo"], "manifest", replace(registry.get("echo").manifest, baseline="none"))
    assert "doesn't use a baseline" in client.post("/api/jobs", json=request(model_id="echo")).json()["detail"]
    assert created == []


# ---------------------------------------------------------------- running it

@pytest.fixture
def worker(monkeypatch, tmp_path):
    """The worker, with the database and storage standing in. Returns the job's updates."""
    updates = []
    monkeypatch.setattr(tasks, "settings", replace(tasks.settings, work_dir=tmp_path))
    monkeypatch.setattr(tasks.db, "update_job", lambda job_id, **change: updates.append(change))
    monkeypatch.setattr(storage, "upload_file", lambda job_id, path, name: f"jobs/{job_id}/{name}")
    return updates


def run(monkeypatch, model_id):
    job_id = str(uuid.uuid4())
    monkeypatch.setattr(tasks.db, "get_job", lambda _: job_row(job_id, model_id=model_id))
    return job_id, tasks.run_analysis(job_id)


def test_the_worker_runs_the_job_s_own_model(monkeypatch, worker, echo, tmp_path):
    job_id, finished = run(monkeypatch, "echo")
    done = worker[-1]
    assert done["status"] == "SUCCESS"
    assert finished["package_sha256"] == done["evidence_sha256"]
    assert done["result"]["kpis"] == {"corners": 4}
    assert set(done["result"]["artifacts"]) == {"echo.geojson", EVIDENCE_PACKAGE}  # files it didn't write are skipped
    assert any(u.get("stage") == "Echoing" for u in worker)
    steps = [step["name"] for step in done["telemetry"]["steps"]]
    assert steps == ["Echoing", "Stage 5: evidence packaging (SHA-256 + PDF)", "Uploading artifacts to object storage"]
    assert done["telemetry"]["status"] == "done"
    assert done["telemetry"]["steps"][-1]["details"]["files_uploaded"] == 2
    assert not (tmp_path / job_id).exists()  # the work folder is cleaned up


def test_a_model_that_writes_no_evidence_package_fails(monkeypatch, worker):
    installed_as_packages(monkeypatch, "no_package")
    with pytest.raises(RuntimeError):
        run(monkeypatch, "no-package")
    assert worker[-1]["status"] == "FAILED" and EVIDENCE_PACKAGE in worker[-1]["error"]


def test_a_run_whose_model_was_removed_fails_without_running(monkeypatch, worker):
    installed_as_packages(monkeypatch)
    _, finished = run(monkeypatch, "echo")
    assert finished is None
    assert worker == [{"status": "FAILED", "stage": "Failed",
                       "error": "The model 'echo' isn't installed, so this analysis can't run."}]


def test_past_runs_of_a_removed_model_still_open(monkeypatch):
    installed_as_packages(monkeypatch)
    job_id = uuid.uuid4()
    monkeypatch.setattr(db, "get_job", lambda _: job_row(job_id, model_id="echo", status="SUCCESS", evidence_sha256="ab" * 32,
                                                          result={"kpis": {"corners": 4}, "artifacts": {}}))
    reply = client.get(f"/api/jobs/{job_id}")
    assert reply.status_code == 200
    assert reply.json()["model_id"] == "echo" and reply.json()["result"]["kpis"] == {"corners": 4}


def test_rows_from_before_models_count_as_mining_activity(monkeypatch):
    monkeypatch.setattr(db, "get_job", lambda job_id: {**job_row(job_id), "model_id": None})
    assert client.get(f"/api/jobs/{uuid.uuid4()}").json()["model_id"] == "mining-activity"


def test_the_demo_is_mining_activity():
    # The demo loader doesn't pass a model, so it gets create_job's default, which must be the built-in model.
    assert inspect.signature(db.create_job).parameters["model_id"].default == registry.DEFAULT_MODEL == mining_plugin.MANIFEST.id
    assert json.loads(json.dumps(mining_plugin.MANIFEST.to_json()))["id"] == "mining-activity"
