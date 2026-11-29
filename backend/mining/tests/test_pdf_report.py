"""PDF report tests (offline: no database, MinIO or network). Run from the repo root or in the mining image:

    docker compose --profile mining run --rm --no-deps mining-api python -m pytest -q -p no:cacheprovider backend/mining/tests
"""
import json
from pathlib import Path

import pytest

from backend.mining.services.pdf_report import _executive_summary, build_pdf_report

DEMO = Path(__file__).resolve().parents[3] / "demo" / "mining" / "gevra_2021_2024"


def package(pit_ha: float, pit_pct: float | None) -> dict:
    """The Gevra evidence package with a different pit change. `pit_pct` is None when the baseline has no pit."""
    pkg = json.loads((DEMO / "evidence_package.json").read_text(encoding="utf-8"))
    pkg["outputs"]["kpis"].update(pit_expansion_ha=pit_ha, pit_expansion_pct=pit_pct)
    pit = next(v for v in pkg["outputs"]["change_detection"]["per_class"].values() if v["class_id"] == 1)
    pit.update(change_ha=pit_ha, change_pct=pit_pct)
    if pit_pct is None:
        pit.update(baseline_ha=0.0, target_ha=pit_ha)
    return pkg


@pytest.mark.parametrize("pit_ha, pit_pct, expected", [
    (5.0, None, "active pit area grew from none to 5.0 ha (% change n/a: no pit in baseline)"),
    (0.0, None, "active pit area stayed at zero (none detected on either date)"),
    (12.5, 25.0, "active pit area expanded by 12.5 ha (+25.0%)"),
    (-12.5, -25.0, "active pit / exposed coal area decreased by 12.5 ha (-25.0%), consistent with"),
])
def test_summary_describes_pit_change(pit_ha, pit_pct, expected):
    summary = _executive_summary(package(pit_ha, pit_pct))
    assert expected in summary
    assert "None" not in summary


@pytest.mark.parametrize("pit_ha", [5.0, 0.0])
def test_pdf_builds_when_baseline_has_no_pit(tmp_path, pit_ha):
    out = tmp_path / "report.pdf"
    build_pdf_report(package(pit_ha, None), DEMO, out)
    assert out.read_bytes().startswith(b"%PDF-")
