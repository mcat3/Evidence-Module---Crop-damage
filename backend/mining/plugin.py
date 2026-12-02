"""Mining activity, the built-in model: core/models/mining's pipeline, packaged as a model (core/plugins/contract.py).

This only connects the pipeline, the PDF and the stored result to the contract. It doesn't change what any of them do.
The pipeline is imported when a run starts, so listing models doesn't load the raster libraries.
"""
from __future__ import annotations

from pathlib import Path

from core.plugins.contract import Kpi, Manifest

from .app.config import settings
from .services.evidence_builder import PACKAGE_NAME, PUBLISHED_ARTIFACTS, REPORT_NAME

# The same as `window_days` in core/models/mining/ingestion.py (test_plugins.py checks it).
WINDOW_DAYS = 15

MANIFEST = Manifest(
    id="mining-activity",
    version="1.0.0",
    name="Mining activity",
    title="Land cover, change and minerals",
    about="Maps pits, stockpiles, vegetation, water and roads, measures what changed between two dates, and flags risks.",
    # Keep the same as core/models/mining/.
    steps=(
        ("Land cover", "labels each 10 m pixel as vegetation, pit, overburden or stockpile, water, or roads and buildings, "
                       "with a Random Forest."),
        ("Change", "measures how much each type grew or shrank, and finds new stockpiles."),
        ("Risks", "flags pit growth, new stockpiles, and vegetation loss, including near water."),
        ("Minerals", "estimates what pits and stockpiles are made of. It uses simulated hyperspectral data, so it isn't "
                     "a measurement."),
        ("Evidence", "checks the images and the model's confidence, then seals everything in a PDF and a data file."),
    ),
    notes=(
        "Change and Risks need a baseline date.",
        "The model learns from rules, not surveyed sites, so its confidence isn't a measure of accuracy.",
    ),
    baseline="optional",
    max_area_km2=settings.max_aoi_km2,
    satellite="Sentinel-2",
    window_days=WINDOW_DAYS,
    kpis=(
        Kpi("evidence_reliability_grade", "Evidence grade"),
        Kpi("mean_confidence_pct", "Mean confidence", "%"),
        Kpi("pit_expansion_ha", "Pit growth", "ha"),
        Kpi("pit_expansion_pct", "Pit growth", "%"),
        Kpi("overburden_change_ha", "Overburden change", "ha"),
        Kpi("vegetation_change_ha", "Vegetation change", "ha"),
        Kpi("vegetation_lost_to_mining_ha", "Vegetation lost to mining", "ha"),
        Kpi("new_stockpiles_detected", "New stockpiles"),
        Kpi("risk_flag_count", "Risk flags"),
    ),
)


class MiningActivity:
    manifest = MANIFEST

    def run(self, aoi_geojson, target_date, baseline_date, out_dir, *, site_name, progress):
        import core.models.mining  # noqa: F401  (sanitises PROJ/GDAL env vars before rasterio loads)
        from core.models.mining.pipeline import run_pipeline

        return run_pipeline(aoi_geojson, target_date, baseline_date, out_dir, site_name=site_name, progress=progress)

    def package(self, summary, out_dir, job_id):
        from .services.pdf_report import build_evidence

        return build_evidence(summary, out_dir, job_id=job_id)

    def published_artifacts(self, summary):
        return (*PUBLISHED_ARTIFACTS, PACKAGE_NAME, REPORT_NAME)

    def build_result(self, summary, evidence, artifacts, out_dir: Path):
        from .services.job_results import build_job_result

        return build_job_result(summary, evidence, artifacts, out_dir)


plugin = MiningActivity()
