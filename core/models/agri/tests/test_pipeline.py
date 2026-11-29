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


def test_earth_search_boa_offset_not_applied_twice():
    asset = SimpleNamespace(extra_fields={"raster:bands": [{"scale": 0.0001, "offset": -0.1}]})
    item = SimpleNamespace(assets={"red": asset},
                           properties={"earthsearch:boa_offset_applied": True, "s2:processing_baseline": "05.09"})
    assert EarthSearchS2Ingestor()._scale_offset(item, "red") == (1e-4, 0.0)
    item.properties["earthsearch:boa_offset_applied"] = False
    assert EarthSearchS2Ingestor()._scale_offset(item, "red") == (1e-4, -0.1)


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
