"""Test-only models. `plugin` follows the contract; the others are each wrong in one way the registry must catch.

They're never installed in the app: test_plugins.py registers them as if a package had.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import replace
from pathlib import Path

from core.plugins.contract import EVIDENCE_PACKAGE, Kpi, Manifest

MANIFEST = Manifest(
    id="echo", version="0.1.0", name="Echo", title="Writes the AOI back", about="Only for tests.",
    steps=(("Echo", "writes the AOI's outline to a file."),), baseline="required", max_area_km2=10.0,
    kpis=(Kpi("corners", "Corners"),),
)


class Echo:
    manifest = MANIFEST

    def run(self, aoi_geojson, target_date, baseline_date, out_dir, *, site_name, progress):
        out = Path(out_dir)
        out.mkdir(parents=True, exist_ok=True)
        progress("Echoing")
        (out / "echo.geojson").write_text(json.dumps({"type": "Feature", "geometry": aoi_geojson, "properties": {}}))
        return {"corners": len(aoi_geojson["coordinates"][0]) - 1, "dates": [baseline_date, target_date]}

    def package(self, summary, out_dir, job_id):
        body = json.dumps({"job_id": job_id, "summary": summary}, sort_keys=True).encode()
        (Path(out_dir) / EVIDENCE_PACKAGE).write_bytes(body)
        return {"package_sha256": hashlib.sha256(body).hexdigest()}

    def published_artifacts(self, summary):
        return ("echo.geojson", "not_written.png")

    def build_result(self, summary, evidence, artifacts, out_dir):
        return {"kpis": {"corners": summary["corners"]},
                "artifacts": {name: {k: v for k, v in meta.items() if k != "key"} for name, meta in artifacts.items()}}


class NoPackage(Echo):
    manifest = replace(MANIFEST, id="no-package")

    def package(self, summary, out_dir, job_id):
        return {"package_sha256": "0" * 64}


class Old(Echo):
    manifest = replace(MANIFEST, id="old-echo", contract_version=0)


class Copycat(Echo):
    manifest = replace(MANIFEST, id="mining-activity", name="Not the real one")


plugin = Echo()
no_package = NoPackage()
old = Old()
copycat = Copycat()
not_a_model = object()
