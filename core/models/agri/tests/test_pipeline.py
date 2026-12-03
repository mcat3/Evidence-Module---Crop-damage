"""Offline tests for the ML pipeline (no network). Run inside the pipeline image:

    docker compose --profile pipeline run --rm --entrypoint python agri-pipeline -m pytest -q core/models/agri/tests
"""
import json
from datetime import date, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from core.models.agri.common.aoi import AOI
from core.models.agri.pipelines.training.calibration import LOCATIONS
from core.models.agri.pipelines.feature_extraction.features import (FEATURE_GROUPS, FEATURE_NAMES,
                                                                     optical_features, spectral_indices)
from core.models.agri.pipelines.ingestion.base import Observation
from core.models.agri.pipelines.ingestion.openmeteo import weather_features
from core.models.agri.pipelines.ingestion.sentinel2 import EarthSearchS2Ingestor
from core.models.agri.common.missingness import Measured, ReasonCode, assert_no_silent_nulls
from core.models.agri.pipelines.training.regressor import regression_metrics, spatial_split

DEMO = Path(__file__).resolve().parents[4] / "demo" / "agri"


# ------------------------------------------------------------------ contract
def test_feature_vector_is_17_in_fixed_order():
    assert len(FEATURE_NAMES) == 17
    assert [len(g) for g in FEATURE_GROUPS.values()] == [7, 4, 6]
    assert FEATURE_NAMES[0] == "ndvi_target" and FEATURE_NAMES[10] == "sar_vh_delta"
    assert FEATURE_NAMES[-1] == "soil_moisture_root_m3"


def test_measured_envelope_and_require():
    m = Measured.missing(ReasonCode.NO_SAR_OVERPASS_IN_WINDOW, "none in window")
    assert m.to_dict() == {"status": "NOT_MEASURED", "value": None,
                           "reason": "NO_SAR_OVERPASS_IN_WINDOW", "detail": "none in window"}
    with pytest.raises(ValueError):
        m.require()
    with pytest.raises(ValueError):
        Measured.ok(float("nan"))


def test_silent_null_detector():
    assert_no_silent_nulls({"a": {"status": "NOT_MEASURED", "value": None, "reason": "X"}})
    with pytest.raises(AssertionError):
        assert_no_silent_nulls({"a": {"value": None}})
    with pytest.raises(AssertionError):
        assert_no_silent_nulls({"a": {"status": "NOT_MEASURED", "value": None}})  # no reason


# ------------------------------------------------------------------ optical
def _bands(**v):
    return {k: np.array([[v[k]]], dtype="float32") for k in ("B02", "B03", "B04", "B05", "B08", "B11")}


def test_spectral_index_formulas():
    b = _bands(B02=0.04, B03=0.07, B04=0.05, B05=0.12, B08=0.40, B11=0.20)
    ix = {k: float(v[0, 0]) for k, v in spectral_indices(b).items()}
    assert ix["ndvi"] == pytest.approx((0.40 - 0.05) / (0.40 + 0.05), rel=1e-5)
    assert ix["evi"] == pytest.approx(2.5 * 0.35 / (0.40 + 6 * 0.05 - 7.5 * 0.04 + 1), rel=1e-5)
    assert ix["ndwi"] == pytest.approx((0.07 - 0.40) / (0.07 + 0.40), rel=1e-5)
    assert ix["rendvi"] == pytest.approx((0.40 - 0.12) / (0.40 + 0.12), rel=1e-5)
    assert ix["bsi"] == pytest.approx((0.25 - 0.44) / (0.25 + 0.44), rel=1e-5)


def test_cloudy_baseline_yields_not_measured_deltas_not_zero():
    b = _bands(B02=0.04, B03=0.07, B04=0.05, B05=0.12, B08=0.40, B11=0.20)
    tgt = Observation("sentinel-2", date(2023, 9, 15), scene_id="T", acquired=datetime(2023, 9, 11),
                      bands=b, valid_mask=np.array([[True]]), clear_fraction=1.0)
    base = Observation("sentinel-2", date(2023, 7, 15), ReasonCode.CLOUD_OCCLUDED, "best 0.55 < 0.60")
    feats, _ = optical_features(base, tgt)
    assert feats["ndvi_target"].is_measured
    for n in ("ndvi_delta", "evi_delta"):
        assert feats[n].status == "NOT_MEASURED" and feats[n].value is None
        assert feats[n].reason == ReasonCode.BASELINE_NOT_MEASURED


# ------------------------------------------------------------------ Sentinel-2 offset (docs/agri/TASKS.md)
# From processing version 04.00, ESA adds 1000 to file values; it must be removed exactly once. Agriculture uses Mining's rule.
class _Scene:
    """A stand-in STAC item. `dn` is the file value of every visible pixel; `dark` is the darkest 1% of its whole blue band."""

    def __init__(self, sid, day, properties, dn=500.0, dark=300.0):
        self.id, self.properties, self.dn, self.dark = sid, properties, dn, dark
        self.datetime = datetime(2023, 9, day)
        keys = ("blue", "green", "red", "rededge1", "nir", "swir16", "scl", "B02", "B03", "B04", "B05", "B08", "B11", "SCL")
        self.assets = {k: SimpleNamespace(href=f"{sid}/{k}", extra_fields={"raster:bands": [{"scale": 1e-4, "offset": -0.1}]})
                       for k in keys}


@pytest.fixture
def stand_in_files(monkeypatch):
    """Reads come from the stand-in scenes, never the network. Every pixel is clear vegetation."""
    from core.models.agri.pipelines.ingestion import sentinel2
    from core.models.mining import radiometry
    scenes: dict[str, _Scene] = {}

    def read(href, grid, resampling=None, scale=1.0, offset=0.0):
        sid, key = href.split("/")
        if key in ("scl", "SCL"):
            return np.full((grid.height, grid.width), 4.0, dtype="float32")
        value = scenes[sid].dn * (3 if key in ("nir", "B08") else 1)
        return np.full((grid.height, grid.width), value, dtype="float32") * scale + offset

    def find(properties, catalog, link):
        return radiometry.find_radiometry(properties, catalog, link,
                                          read=lambda _: np.full((50, 50), scenes[link.split("/")[0]].dark))

    monkeypatch.setattr(sentinel2, "read_to_grid", read)
    monkeypatch.setattr(sentinel2, "find_radiometry", find)
    return scenes


def _grid():
    from affine import Affine
    from rasterio.crs import CRS
    from core.models.agri.common.aoi import AnalysisGrid
    return AnalysisGrid(CRS.from_epsg(32643), Affine.identity(), 20, 20, np.ones((20, 20), dtype=bool))


def _observe(ingestor, scenes, *items):
    for item in items:
        scenes[item.id] = item
    return ingestor.select_scene(list(items), None, _grid(), date(2023, 9, 15))


def test_offset_label_true_is_trusted(stand_in_files):
    scene = _Scene("A", 15, {"earthsearch:boa_offset_applied": True, "s2:processing_baseline": "05.09"}, dn=500)
    obs = _observe(EarthSearchS2Ingestor(), stand_in_files, scene)
    assert obs.ok and float(obs.bands["B04"][0, 0]) == pytest.approx(0.05)  # not -0.05: removed once, not twice
    assert obs.meta["radiometry"]["decided_by"] == "catalogue label" and obs.meta["radiometry"]["offset"] == 0.0
    assert obs.meta["radiometry"]["impossible_reflectance_pct"] == 0.0


@pytest.mark.parametrize("label", [False, None])
def test_wrong_or_missing_label_is_decided_by_the_file(stand_in_files, label):
    props = {"s2:processing_baseline": "05.09"}
    if label is not None:
        props["earthsearch:boa_offset_applied"] = label
    # Removed already (darkest blue 300 < 800), although the label doesn't say so: the old rule subtracted it again.
    obs = _observe(EarthSearchS2Ingestor(), stand_in_files, _Scene("B", 15, props, dn=500, dark=300))
    assert obs.ok and float(obs.bands["B04"][0, 0]) == pytest.approx(0.05)
    rad = obs.meta["radiometry"]
    assert rad["decided_by"] == "image file" and rad["darkest_blue_p1"] == 300
    assert rad["catalogue_label"] == ("missing" if label is None else False)
    assert_no_silent_nulls(rad)


def test_unclear_offset_skips_the_scene_and_never_guesses(stand_in_files):
    scene = _Scene("C", 15, {"earthsearch:boa_offset_applied": False, "s2:processing_baseline": "05.09"}, dn=1500, dark=1200)
    obs = _observe(EarthSearchS2Ingestor(), stand_in_files, scene)
    assert not obs.ok and obs.reason == ReasonCode.RADIOMETRY_UNVERIFIED
    assert "isn't clear" in obs.detail and "skipped" in obs.meta["candidates_evaluated"][0]


def test_the_next_clear_scene_is_used_when_one_is_skipped(stand_in_files):
    unclear = _Scene("D", 15, {"s2:processing_baseline": "05.09"}, dn=1500, dark=1200)
    labelled = _Scene("E", 18, {"earthsearch:boa_offset_applied": True, "s2:processing_baseline": "05.09"}, dn=500)
    obs = _observe(EarthSearchS2Ingestor(), stand_in_files, unclear, labelled)
    assert obs.ok and obs.scene_id == "E"


def test_microsoft_files_keep_the_offset_and_older_versions_have_none(stand_in_files):
    from core.models.agri.pipelines.ingestion.sentinel2 import PlanetaryComputerS2Ingestor
    pc = PlanetaryComputerS2Ingestor()
    pc._sign = lambda item: item
    obs = _observe(pc, stand_in_files, _Scene("F", 15, {"s2:processing_baseline": "05.09"}, dn=1500, dark=1200))
    assert obs.ok and float(obs.bands["B04"][0, 0]) == pytest.approx(0.05)
    assert obs.meta["radiometry"]["decided_by"] == "processing version"
    old = _observe(EarthSearchS2Ingestor(), stand_in_files, _Scene("G", 15, {"s2:processing_baseline": "03.01"}, dn=500))
    assert old.ok and float(old.bands["B04"][0, 0]) == pytest.approx(0.05)
    assert old.meta["radiometry"]["offset"] == 0.0


def test_impossible_reflectance_skips_the_scene(stand_in_files):
    from core.models.agri.pipelines.ingestion.sentinel2 import PlanetaryComputerS2Ingestor
    pc = PlanetaryComputerS2Ingestor()
    pc._sign = lambda item: item
    # Labelled as keeping the offset, but the file had it removed: subtracting it makes every visible value negative.
    obs = _observe(pc, stand_in_files, _Scene("H", 15, {"s2:processing_baseline": "05.09"}, dn=500))
    assert obs.reason == ReasonCode.RADIOMETRY_UNVERIFIED and "at or below zero" in obs.detail


def test_skipped_earth_search_scenes_fall_back_to_microsoft():
    from core.models.agri.pipelines.ingestion.sentinel2 import FallbackS2Ingestor
    ok = Observation("sentinel-2", date(2023, 9, 15), scene_id="MS", acquired=datetime(2023, 9, 11),
                     bands={}, valid_mask=np.array([[True]]), clear_fraction=1.0)
    fallback = FallbackS2Ingestor()
    fallback.chain = [
        SimpleNamespace(source_api="es", observe=lambda *_: Observation("sentinel-2", date(2023, 9, 15),
                                                                       ReasonCode.RADIOMETRY_UNVERIFIED, "skipped")),
        SimpleNamespace(source_api="ms", observe=lambda *_: ok),
    ]
    obs = fallback.observe(None, None, date(2023, 9, 15))
    assert obs.scene_id == "MS"
    assert [a["result"] for a in obs.meta["api_attempts"]] == ["RADIOMETRY_UNVERIFIED", "OK"]


# ------------------------------------------------------------------ weather
def _weather_frame(start: date, end: date, precip: float, tmax: float, tmin: float) -> pd.DataFrame:
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    return pd.DataFrame({"precip_mm": precip, "tmax_c": tmax, "tmin_c": tmin,
                         "vpd_kpa": 1.0, "sm_7_28_m3": 0.3}, index=days)


def test_weather_features_values():
    df = _weather_frame(date(2012, 1, 1), date(2023, 12, 31), precip=2.0, tmax=36.0, tmin=24.0)
    win = (df.index >= date(2023, 7, 15)) & (df.index <= date(2023, 9, 15))
    df.loc[win, "precip_mm"] = 1.0  # half the climatological rate
    f = weather_features(df, date(2023, 7, 15), date(2023, 9, 15))
    n = 63
    assert f["precip_cum_mm"].value == pytest.approx(63.0)
    assert f["precip_anomaly_pct"].value == pytest.approx(-50.0)
    assert f["gdd_cum"].value == pytest.approx(n * 20.0)
    assert f["heat_stress_days"].value == n
    assert f["vpd_mean_kpa"].value == pytest.approx(1.0)


def test_weather_gaps_are_not_measured():
    df = _weather_frame(date(2023, 7, 1), date(2023, 9, 30), 2.0, 30.0, 20.0)
    df.loc[df.index >= date(2023, 8, 1), "sm_7_28_m3"] = np.nan
    f = weather_features(df, date(2023, 7, 15), date(2023, 9, 15))
    assert f["soil_moisture_root_m3"].reason == ReasonCode.INCOMPLETE_WEATHER_RECORD
    # no 10-year history in this frame -> anomaly cannot be computed
    assert f["precip_anomaly_pct"].reason == ReasonCode.INSUFFICIENT_CLIMATOLOGY_HISTORY


# ------------------------------------------------------------------ model / evaluation
def test_metrics_mbe_sign_and_nrmse():
    y = np.array([0.0, 10.0, 20.0, 40.0])
    m = regression_metrics(y, y + 2.0)
    assert m["mbe_pct_points"] == pytest.approx(2.0)       # over-estimation => positive
    assert m["mae_pct_points"] == pytest.approx(2.0)
    assert m["nrmse_pct"] == pytest.approx(100 * 2.0 / 40.0)


def test_spatial_split_holds_out_20pct_from_distinct_regions():
    train, test = spatial_split(pd.DataFrame())
    region = {n: r for n, _, _, r in LOCATIONS}
    assert len(test) == round(0.2 * len(LOCATIONS))
    assert len({region[t] for t in test}) == len(test)
    assert not set(train) & set(test)


def test_aoi_square_area():
    aoi = AOI.square_around(18.96744, 75.74274, 200, "t")
    assert aoi.area_ha == pytest.approx(4.0, rel=1e-3)
    assert aoi.analysis_grid().crs.to_epsg() == 32643


# ------------------------------------------------------------------ committed demo payloads
@pytest.mark.parametrize("case", ["beed_soybean_2023", "beed_town_negative_control"])
def test_demo_payload_has_no_silent_nulls(case):
    p = DEMO / case / "assessment.json"
    if not p.exists():
        pytest.skip("demo payload not generated yet")
    d = json.loads(p.read_text(encoding="utf-8"))
    assert_no_silent_nulls({k: v for k, v in d.items() if k != "payload_sha256"})
    assert len(d["features"]) == 17
    gt = d["parcel_ground_truth_metrics"]
    assert gt["status"] == "NOT_MEASURED" and gt["reason"] == "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED"
    hm = d["calibration_holdout_metrics"]["complete_feature_metrics"]
    assert {"mae_pct_points", "rmse_pct_points", "nrmse_pct", "r2", "mbe_pct_points"} <= set(hm)


def test_negative_control_withholds_damage():
    p = DEMO / "beed_town_negative_control" / "assessment.json"
    if not p.exists():
        pytest.skip("demo payload not generated yet")
    d = json.loads(p.read_text(encoding="utf-8"))
    assert d["parcel_prediction"]["damage_pct"]["reason"] == "AOI_NOT_CROPLAND"


# ------------------------------------------------------------------ images chosen in Explore
# A chosen image is read as given and never replaced by another: if it can't be used, the features say why.
def _chosen(stand_in_files, scene, monkeypatch, scl=4.0):
    from core.models.agri.pipelines.ingestion import sentinel2
    from core.models.agri.pipelines.ingestion.sentinel2 import chosen_s2_ingestor
    plain = sentinel2.read_to_grid

    def read(href, grid, resampling=None, scale=1.0, offset=0.0):
        if href.endswith("/SCL"):
            return np.full((grid.height, grid.width), scl, dtype="float32")
        return plain(href, grid, resampling, scale, offset)

    monkeypatch.setattr(sentinel2, "read_to_grid", read)
    ingestor = chosen_s2_ingestor()
    ingestor._sign = lambda item: item
    searched = []
    ingestor.filter_bounds_date = lambda *a: searched.append(a) or []
    if scene is not None:
        stand_in_files[scene.id] = scene
    ingestor.find_item = lambda scene_id: scene if scene and scene.id == scene_id else None
    return ingestor, searched


def test_a_chosen_image_is_read_as_given(stand_in_files, monkeypatch):
    scene = _Scene("S2B_MSIL2A_X", 15, {"s2:processing_baseline": "05.09"}, dn=1500, dark=1200)
    ingestor, searched = _chosen(stand_in_files, scene, monkeypatch)
    obs = ingestor.observe_chosen(None, _grid(), date(2023, 9, 15), "S2B_MSIL2A_X")
    assert obs.ok and obs.scene_id == "S2B_MSIL2A_X" and not searched
    assert obs.meta["selection"] == "chosen" and obs.provenance()["selection"] == "chosen"
    assert float(obs.bands["B04"][0, 0]) == pytest.approx(0.05)  # Microsoft's copy: its processing version decides


def test_a_cloudy_chosen_image_is_not_measured_and_not_replaced(stand_in_files, monkeypatch):
    scene = _Scene("S2B_CLOUDY", 15, {"s2:processing_baseline": "05.09"}, dn=1500)
    ingestor, searched = _chosen(stand_in_files, scene, monkeypatch, scl=9.0)
    obs = ingestor.observe_chosen(None, _grid(), date(2023, 9, 15), "S2B_CLOUDY")
    assert obs.reason == ReasonCode.CLOUD_OCCLUDED and not searched
    assert "chosen image S2B_CLOUDY" in obs.detail and "no other image was used" in obs.detail
    assert obs.provenance()["status"] == "NOT_MEASURED" and obs.provenance()["selection"] == "chosen"


def test_a_chosen_image_missing_from_the_catalogue_is_not_measured(stand_in_files, monkeypatch):
    ingestor, searched = _chosen(stand_in_files, None, monkeypatch)
    obs = ingestor.observe_chosen(None, _grid(), date(2023, 9, 15), "GONE")
    assert obs.reason == ReasonCode.CHOSEN_SCENE_UNAVAILABLE and "GONE" in obs.detail and not searched
    assert obs.provenance()["chosen_scene_id"] == "GONE"
