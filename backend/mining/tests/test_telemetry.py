"""How a run's stages are timed and saved (app/telemetry.py), and how long a new run is expected to take."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import numpy as np

from backend.mining.app import telemetry
from backend.mining.app.telemetry import RunRecorder


class Clock:
    def __init__(self):
        self.t = 1_000_000.0

    def __call__(self):
        return self.t


def recorder(clock, **kwargs):
    saved = []
    rec = RunRecorder(lambda stage, data: saved.append((stage, data)), model="echo@0.1.0", clock=clock, **kwargs)
    return rec, saved


def test_a_new_stage_ends_the_one_before_and_details_join_the_stage_they_name():
    clock = Clock()
    rec, saved = recorder(clock)
    rec("Stage 1: ingestion")
    clock.t += 12.5
    rec("Stage 1: ingestion", {"scenes": 2, "cloud": np.float32(0.5)})
    clock.t += 0.5
    rec("Stage 2: spectral")
    clock.t += 3
    rec.finish("done")
    data = saved[-1][1]
    first, second = data["steps"]
    assert first["status"] == "done" and first["duration_s"] == 13.0
    assert first["details"] == {"scenes": 2, "cloud": 0.5}  # numpy numbers are saved as plain ones
    assert second["status"] == "done" and second["duration_s"] == 3.0
    assert data["status"] == "done" and data["duration_s"] == 16.0
    assert not any(key.startswith("_") for step in data["steps"] for key in step)  # private timers aren't saved
    assert saved[0][0] == "Stage 1: ingestion"


def test_a_failure_marks_the_stage_it_happened_in():
    rec, saved = recorder(Clock())
    rec("Stage 1: ingestion")
    rec.finish("failed", "RuntimeError: no usable scene")
    step = saved[-1][1]["steps"][-1]
    assert step["status"] == "failed" and step["error"] == "RuntimeError: no usable scene"
    assert saved[-1][1]["status"] == "failed"


def test_time_in_the_queue_is_its_own_stage():
    clock = Clock()
    queued = datetime.fromtimestamp(clock.t, timezone.utc) - timedelta(seconds=7)
    rec, _ = recorder(clock, queued_at=queued)
    assert rec.data["steps"][0]["name"] == "Queued" and rec.data["steps"][0]["duration_s"] == 7.0


def test_log_lines_go_with_their_stage_and_are_capped():
    clock = Clock()
    rec, saved = recorder(clock)
    log = logging.getLogger("core.models.mining.ingestion")
    log.setLevel(logging.INFO)
    with rec:
        logging.getLogger("unrelated").warning("not ours")
        log.info("before any stage")  # nothing to attach it to
        rec("Stage 1: ingestion")
        log.warning("skipped one image")
        for i in range(telemetry.LOG_LINES_PER_STEP + 5):
            clock.t += 2  # past the flush interval, so every line is saved
            log.info("line %d", i)
    log.info("after the run")
    step = rec.snapshot()["steps"][0]
    assert step["log"][0] == {"t": step["log"][0]["t"], "level": "warning", "msg": "skipped one image"}
    assert len(step["log"]) == telemetry.LOG_LINES_PER_STEP and step["log_dropped"] == 6
    assert step["warnings"] == 1
    assert len(saved) > 2  # log lines are saved as they come, not only at the end


def test_log_lines_are_saved_at_most_once_a_second():
    clock = Clock()
    rec, saved = recorder(clock)
    with rec:
        rec("Stage 1: ingestion")
        before = len(saved)
        for _ in range(20):
            logging.getLogger("core").warning("burst")
    assert len(saved) == before


def run(total_s, has_baseline=True, steps=None):
    tele = None if steps is None else {"steps": [{"name": n, "status": "done", "duration_s": d} for n, d in steps.items()]}
    return {"telemetry": tele, "total_s": total_s, "has_baseline": has_baseline}


def test_the_projection_is_the_middle_of_earlier_runs_with_the_same_kind_of_dates():
    history = [run(60, steps={"Stage 1": 30, "Stage 2": 10}), run(100, steps={"Stage 1": 50, "Stage 2": 20}),
               run(80), run(10, has_baseline=False)]
    est = telemetry.estimate(history, has_baseline=True)
    assert est["runs"] == 3 and est["timed_runs"] == 2
    assert est["total_s"] == 80 and est["total_range_s"] == [60, 100]
    assert est["steps"] == {"Stage 1": 40, "Stage 2": 15}


def test_with_too_few_alike_runs_every_run_counts_and_with_none_there_is_no_projection():
    est = telemetry.estimate([run(50), run(10, has_baseline=False)], has_baseline=False)
    assert est["runs"] == 2 and est["steps"] == {}
    assert telemetry.estimate([], has_baseline=True) is None
