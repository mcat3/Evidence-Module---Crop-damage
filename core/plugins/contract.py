"""What every analysis model must provide, so the app can run it, store it and show it without knowing which model it is.

A model is a Python object with a `manifest` and four methods (`ModelPlugin`). The built-in Mining activity model is one;
another package can add more by naming its object under the `solaris.models` entry point group, for example in its
pyproject.toml:

    [project.entry-points."solaris.models"]
    reclamation = "solaris_reclamation:plugin"

Installing that package adds the model and uninstalling it removes it, once the API and worker restart. Runs it already
made stay listed and keep their files, PDF and integrity check, because none of those need the model's code.
"""
from __future__ import annotations

from collections.abc import Callable, Iterable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Literal, Protocol, runtime_checkable

# Raise this when the methods below change in a way that older models can't follow. Models that declare another version
# are refused, so a model is never run against a contract it wasn't written for.
CONTRACT_VERSION = 1
ENTRY_POINT_GROUP = "solaris.models"
# Every model must write this file and publish it, or its run fails. The integrity check (/api/jobs/{id}/verify) reads
# it, and only passes packages in the mining.evidence format (backend/mining/services/evidence_builder.py).
EVIDENCE_PACKAGE = "evidence_package.json"


@dataclass(frozen=True)
class Kpi:
    """One number a model reports, as a key in its result's `kpis`."""
    id: str
    label: str
    unit: str = ""


@dataclass(frozen=True)
class Manifest:
    """What a model is, what it needs and what it reports. Served at /api/models, and shown in the ML models window."""
    id: str
    version: str
    name: str
    title: str
    about: str
    # What it does, step by step: (name, what that step does). Must match the model's code.
    steps: tuple[tuple[str, str], ...]
    notes: tuple[str, ...] = ()
    contract_version: int = CONTRACT_VERSION
    # "required": refuse a run without a baseline date. "none": refuse a run with one.
    baseline: Literal["required", "optional", "none"] = "optional"
    # The largest AOI it can analyse. The app's own limit (MAX_AOI_KM2) still applies.
    max_area_km2: float | None = None
    # The satellite whose images it uses, and how many days either side of each date it searches.
    satellite: str | None = None
    window_days: int | None = None
    kpis: tuple[Kpi, ...] = field(default=())

    def to_json(self) -> dict:
        return asdict(self)


# `progress(stage)` starts a stage and ends the one before it. `progress(stage, details)` with the same name adds details
# to it (plain JSON values, such as scene IDs, counts and areas), which the page shows while the run goes on. Models that
# only ever pass a name still work.
Progress = Callable[..., None]


@runtime_checkable
class ModelPlugin(Protocol):
    manifest: Manifest

    def run(self, aoi_geojson: dict, target_date: str, baseline_date: str | None, out_dir: Path, *,
            site_name: str, progress: Progress) -> dict:
        """Analyse the AOI, write the output files to `out_dir`, and return a summary for `package` and `build_result`."""

    def package(self, summary: dict, out_dir: Path, job_id: str) -> dict:
        """Write EVIDENCE_PACKAGE (and any report) to `out_dir`. Returns at least {"package_sha256": ...}."""

    def published_artifacts(self, summary: dict) -> Iterable[str]:
        """The names of the files in `out_dir` to upload, including EVIDENCE_PACKAGE. Missing files are skipped."""

    def build_result(self, summary: dict, evidence: dict, artifacts: dict, out_dir: Path) -> dict:
        """The JSON stored with the job. It must include `kpis` (keyed by the manifest's Kpi ids) and `artifacts`."""
