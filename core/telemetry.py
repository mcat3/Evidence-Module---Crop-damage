"""What a run did and how long each part took, saved with the job as it goes. Both apps' workers use it: Mining
(`backend/mining/app/tasks.py`) and Agriculture (`backend/worker/tasks.py`).

The model reports stages through `progress(stage, details=None)` (core/plugins/contract.py). A new name starts a stage and
ends the one before it; the same name again adds details to it. Log lines from the model's own loggers are kept with the
stage they happened in, so the page can show them while the run is still going.
"""
from __future__ import annotations

import logging
import os
import platform
import resource
import socket
import statistics
import sys
import time
from datetime import datetime, timezone

VERSION = 1
LOG_LINES_PER_STEP = 40
# Log lines alone never write to the database more often than this. A new stage always does.
FLUSH_EVERY_S = 1.0
# Loggers whose lines are kept: the models and the apps.
LOGGERS = ("core", "backend")


def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).isoformat()


def _cpu_s() -> float:
    ru = resource.getrusage(resource.RUSAGE_SELF)
    return ru.ru_utime + ru.ru_stime


def _peak_rss_mb() -> float:
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return round(peak / (1024 * 1024 if sys.platform == "darwin" else 1024), 1)  # bytes on macOS, KiB on Linux


def _rss_mb() -> float | None:
    try:
        with open("/proc/self/statm") as f:
            return round(int(f.read().split()[1]) * os.sysconf("SC_PAGE_SIZE") / 2**20, 1)
    except (OSError, ValueError, IndexError):
        return None


def _jsonable(value):
    """Details as JSON: numpy numbers become plain ones, anything else unknown becomes text."""
    if isinstance(value, dict):
        return {str(k): _jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(v) for v in value]
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if hasattr(value, "item"):
        return value.item()
    return str(value)


class _StepLog(logging.Handler):
    def __init__(self, recorder: "RunRecorder"):
        super().__init__(logging.INFO)
        self.recorder = recorder

    def emit(self, record: logging.LogRecord) -> None:
        try:
            self.recorder._log(record)
        except Exception:  # a log line must never break the run
            pass


class RunRecorder:
    """Times each stage of one run and saves it with `write(stage, telemetry)` after every change."""

    def __init__(self, write, *, model: str, queued_at: datetime | None = None, clock=time.time):
        """`write(stage, telemetry)` saves it; `queued_at` (when the job was sent) adds the wait as a "Queued" stage."""
        self._write, self._clock = write, clock
        self._last_flush = 0.0
        now = clock()
        self.data: dict = {
            "version": VERSION,
            "status": "running",
            "started_at": _iso(now),
            "finished_at": None,
            "worker": {"host": socket.gethostname(), "pid": os.getpid(), "python": platform.python_version(),
                       "cpus": os.cpu_count(), "model": model},
            "steps": [],
        }
        if queued_at is not None:
            queued = queued_at.timestamp()
            self.data["steps"].append({"name": "Queued", "started_at": _iso(queued), "ended_at": _iso(now),
                                       "duration_s": round(max(0.0, now - queued), 2), "status": "done",
                                       "details": {}, "log": [], "warnings": 0})
        self._handler = _StepLog(self)
        self._t0, self._cpu0 = now, _cpu_s()

    # ---------------------------------------------------------------- the model's progress callback

    def __call__(self, stage: str, details: dict | None = None) -> None:
        step = self.current
        if step is None or step["name"] != stage:
            self._end(step, "done")
            step = {"name": stage, "started_at": _iso(self._clock()), "ended_at": None, "duration_s": None,
                    "status": "running", "details": {}, "log": [], "warnings": 0, "_t": self._clock(),
                    "_cpu": _cpu_s()}
            self.data["steps"].append(step)
        if details:
            step["details"].update(_jsonable(details))
        self.flush(force=True)

    @property
    def current(self) -> dict | None:
        steps = self.data["steps"]
        return steps[-1] if steps and steps[-1]["status"] == "running" else None

    def finish(self, status: str, error: str | None = None) -> None:
        """`status` is "done" or "failed"; a failure marks the stage it happened in."""
        self._end(self.current, "failed" if status == "failed" else "done", error)
        now = self._clock()
        self.data.update(status=status, finished_at=_iso(now), duration_s=round(now - self._t0, 2),
                         cpu_s=round(_cpu_s() - self._cpu0, 2), peak_rss_mb=_peak_rss_mb())
        self.flush(force=True)

    # ---------------------------------------------------------------- logging

    def __enter__(self) -> "RunRecorder":
        for name in LOGGERS:
            logging.getLogger(name).addHandler(self._handler)
        return self

    def __exit__(self, *exc) -> None:
        for name in LOGGERS:
            logging.getLogger(name).removeHandler(self._handler)

    def _log(self, record: logging.LogRecord) -> None:
        step = self.current
        if step is None:
            return
        if record.levelno >= logging.WARNING:
            step["warnings"] += 1
        if len(step["log"]) >= LOG_LINES_PER_STEP:
            step["log_dropped"] = step.get("log_dropped", 0) + 1
        else:
            step["log"].append({"t": round(record.created - self._t0, 2), "level": record.levelname.lower(),
                                "msg": record.getMessage()[:500]})
        self.flush()

    # ---------------------------------------------------------------- saving

    def _end(self, step: dict | None, status: str, error: str | None = None) -> None:
        if step is None:
            return
        now = self._clock()
        step.update(status=status, ended_at=_iso(now), duration_s=round(now - step.pop("_t"), 2),
                    cpu_s=round(_cpu_s() - step.pop("_cpu"), 2), peak_rss_mb=_peak_rss_mb(), rss_mb=_rss_mb())
        if error:
            step["error"] = error

    def snapshot(self) -> dict:
        """The telemetry as saved: no private timers, and the running stage's numbers so far."""
        out = {**self.data, "steps": []}
        for step in self.data["steps"]:
            step = {k: v for k, v in step.items() if not k.startswith("_")}
            if step["status"] == "running":
                step["rss_mb"] = _rss_mb()
            out["steps"].append(step)
        return out

    def flush(self, *, force: bool = False) -> None:
        now = self._clock()
        if not force and now - self._last_flush < FLUSH_EVERY_S:
            return
        self._last_flush = now
        step = self.current
        try:
            self._write(step["name"] if step else None, self.snapshot())
        except Exception:  # telemetry must never stop the run it describes
            logging.getLogger(__name__).warning("couldn't save run telemetry", exc_info=True)


# -------------------------------------------------------------------- projections from earlier runs

def estimate(history: list[dict], *, has_baseline: bool) -> dict | None:
    """Typical time for each stage and for the whole run, from earlier successful runs of the same model.

    `history` rows have `telemetry` (or None for runs from before it was recorded), `total_s` and `has_baseline`.
    Runs with the same kind of dates are preferred, since a baseline adds a second image and change detection.
    """
    alike = [h for h in history if h["has_baseline"] == has_baseline]
    rows = alike if len(alike) >= 2 else history
    if not rows:
        return None
    steps: dict[str, list[float]] = {}
    for h in rows:
        for step in (h.get("telemetry") or {}).get("steps", []):
            if step.get("status") == "done" and step.get("duration_s") is not None and step["name"] != "Queued":
                steps.setdefault(step["name"], []).append(step["duration_s"])
    totals = [h["total_s"] for h in rows if h.get("total_s")]
    timed = sum(1 for h in rows if h.get("telemetry"))
    return {
        "runs": len(rows),
        "timed_runs": timed,
        "total_s": round(statistics.median(totals), 1) if totals else None,
        "total_range_s": [round(min(totals), 1), round(max(totals), 1)] if totals else None,
        "steps": {name: round(statistics.median(v), 2) for name, v in steps.items()},
    }
