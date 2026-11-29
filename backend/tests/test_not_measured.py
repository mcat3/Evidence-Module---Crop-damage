"""Zero Silent Nulls (CLAUDE.md §4C): missing SAR / ground truth render as NOT_MEASURED everywhere."""
from __future__ import annotations

import copy
import re
from datetime import date

import pytest
from pydantic import ValidationError

from backend.schemas.evidence import EvidencePayload, MeasuredValue
from backend.tests.conftest import load_demo, square
from core.models.agri.pipelines.feature_extraction.features import SAR_FEATURES, FeatureVector, sar_features
from core.models.agri.pipelines.ingestion.base import Observation
from core.models.agri.common.missingness import Measured, ReasonCode

REQ = {"aoi": square(), "baseline_date": "2023-07-15", "target_date": "2023-09-15", "crop_type": "soybean"}


# ------------------------------------------------------------------ MeasuredValue contract
@pytest.mark.parametrize("bad", [
    {"status": "NOT_MEASURED", "value": 0.0, "reason": "NO_SAR_OVERPASS_IN_WINDOW"},   # silent 0.0
    {"status": "NOT_MEASURED", "value": None},                                        # no reason
    {"status": "NOT_MEASURED", "value": None, "reason": "SOMETHING_MADE_UP"},          # unknown reason
    {"status": "MEASURED", "value": None},                                            # silent null
    {"status": "MEASURED", "value": float("nan")},
    {"status": "MEASURED", "value": 1.0, "reason": "CLOUD_OCCLUDED"},
])
def test_measured_value_rejects_silent_substitutions(bad):
    with pytest.raises(ValidationError):
        MeasuredValue[float](**bad)


def test_measured_value_serialises_to_contract_shape():
    nm = MeasuredValue[float].not_measured(ReasonCode.NO_SAR_OVERPASS_IN_WINDOW)
    assert nm.to_json() == {"status": "NOT_MEASURED", "value": None, "reason": "NO_SAR_OVERPASS_IN_WINDOW"}
    assert MeasuredValue[float].measured(0.0, "dB").to_json() == {"status": "MEASURED", "value": 0.0, "unit": "dB"}


def test_evidence_payload_rejects_any_bare_null():
    p = load_demo()
    EvidencePayload.model_validate(p)
    for mutate in (
        lambda d: d["parcel_prediction"].__setitem__("estimated_yield_loss_t_ha", None),
        lambda d: d["calibration_holdout_metrics"]["complete_feature_metrics"].__setitem__("r2", None),
        lambda d: d["features"][7].__setitem__("value", None),               # MEASURED sar_vv_db -> null
        lambda d: d["parcel_ground_truth_metrics"].pop("reason"),
        lambda d: d["features"].pop(),                                       # only 16 features
    ):
        bad = copy.deepcopy(p)
        mutate(bad)
        with pytest.raises(ValidationError):
            EvidencePayload.model_validate(bad)


# ------------------------------------------------------------------ SAR-missing scenario
def sar_missing_payload() -> dict:
    """Beed payload re-derived as if Sentinel-1 had no overpass in either window: SAR features are
    rebuilt through the pipeline's own `sar_features`, and the parcel is re-scored by the trained
    model with the SAR group imputed."""
    from core.models.agri.pipelines.training.regressor import DamageModel

    p = load_demo()
    values = {r["name"]: (Measured.ok(r["value"], r["unit"]) if r["status"] == "MEASURED"
                          else Measured.missing(ReasonCode(r["reason"]), r.get("detail"), unit=r["unit"]))
              for r in p["features"]}
    miss = Observation("sentinel-1", date(2023, 9, 15), ReasonCode.NO_SAR_OVERPASS_IN_WINDOW,
                       "no sentinel-1 item in 2023-09-03..2023-09-27 via microsoft-planetary-computer")
    values.update(sar_features(miss, miss))
    fv = FeatureVector(values=values)
    p["features"], p["missingness"], p["not_measured_audit"] = fv.to_rows(), fv.missingness(), fv.audit_table()

    model = DamageModel.load()
    pred = model.predict_parcel("soybean", values)
    p["parcel_prediction"].update({k: v for k, v in pred.items()})
    dmg = pred["damage_pct"]["value"]
    p["parcel_prediction"]["estimated_yield_loss_t_ha"] = Measured.ok(round(dmg / 100, 3), "t/ha").to_dict()
    p["parcel_prediction"]["meets_33pct_loss_threshold"] = dmg >= 33
    p["calibration_holdout_metrics"]["request_pattern_metrics"] = {
        "imputed_features": pred["imputed_features"], **model.pattern_metrics("soybean", pred["imputed_features"])}
    p["provenance"]["sentinel1"] = {"baseline": {"status": "NOT_MEASURED", "value": None,
                                                 "reason": "NO_SAR_OVERPASS_IN_WINDOW", "requested_date": "2023-07-15"},
                                    "target": {"status": "NOT_MEASURED", "value": None,
                                               "reason": "NO_SAR_OVERPASS_IN_WINDOW", "requested_date": "2023-09-15"}}
    return p


def test_missing_sar_renders_not_measured_in_json_and_html(client, offline_pipeline):
    offline_pipeline["payload"] = sar_missing_payload()
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    env = client.get(f"/api/v1/evidence/{job_id}/json").json()
    assert env["verification"]["verified"]
    ev = env["package"]["evidence"]

    rows = {r["name"]: r for r in ev["features"]}
    for name in SAR_FEATURES:
        assert rows[name]["status"] == "NOT_MEASURED", name
        assert rows[name]["value"] is None
        assert rows[name]["reason"] == "NO_SAR_OVERPASS_IN_WINDOW"
    assert ev["missingness"]["by_group"]["sar_sentinel1"]["missingness_rate"] == 1.0
    assert ev["missingness"]["not_measured"] == 6          # 4 SAR + 2 optical deltas (cloudy July)
    audit = {a["feature"]: a["reason"] for a in ev["not_measured_audit"]}
    assert {n: audit[n] for n in SAR_FEATURES} == dict.fromkeys(SAR_FEATURES, "NO_SAR_OVERPASS_IN_WINDOW")
    assert set(ev["parcel_prediction"]["imputed_features"]) >= set(SAR_FEATURES)
    assert ev["calibration_holdout_metrics"]["request_pattern_metrics"]["imputed_features"] == \
        ev["parcel_prediction"]["imputed_features"]

    html = client.get(f"/api/v1/evidence/{job_id}/html").text
    for name in SAR_FEATURES:
        row = re.search(rf'<tr class="nm-row"><td class="num">\d+</td><td><code>{name}</code>.*?</tr>', html, re.S)
        assert row, f"{name} not rendered as an amber NOT MEASURED row"
        assert "NO_SAR_OVERPASS_IN_WINDOW" in row.group(0) and "NOT MEASURED" in row.group(0)
    assert html.count("NO_SAR_OVERPASS_IN_WINDOW") >= 4 + 4 + 2   # feature table + audit + scenes


def test_ground_truth_block_flips_to_measured_only_when_supplied(client, offline_pipeline):
    p = load_demo()
    p["parcel_ground_truth_metrics"] = {
        "status": "MEASURED", "n_parcels": 1, "ground_truth_loss_pct": 22.0, "predicted_loss_pct": 17.63,
        "absolute_error_pct_points": 4.37, "signed_error_pct_points": -4.37,
        "rmse_r2_nrmse": {"status": "NOT_MEASURED", "value": None,
                          "reason": "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED",
                          "detail": "RMSE/R²/NRMSE need ground truth for >= 2 parcels"}}
    offline_pipeline["payload"] = p
    job_id = client.post("/api/v1/assess", json={**REQ, "ground_truth_loss_pct": 22.0}).json()["job_id"]
    html = client.get(f"/api/v1/evidence/{job_id}/html").text
    assert "Ground-truth loss (supplied)" in html and "4.37" in html
    assert "RMSE / R² / NRMSE" in html                          # still explicitly NOT MEASURED for n=1


@pytest.mark.parametrize("case", ["beed_soybean_2023", "beed_town_negative_control"])
def test_rendered_dossiers_never_print_none_null_or_nan(client, offline_pipeline, case):
    offline_pipeline["payload"] = load_demo(case)
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    html = client.get(f"/api/v1/evidence/{job_id}/html").text
    text = re.sub(r"<[^>]+>", " ", re.sub(r"<style.*?</style>", " ", html, flags=re.S))
    for token in ("None", "null", "NaN", "nan", "undefined"):
        assert not re.search(rf"\b{token}\b", text), f"silent {token!r} rendered in {case}"


def test_negative_control_dossier_withholds_estimate(client, offline_pipeline):
    offline_pipeline["payload"] = load_demo("beed_town_negative_control")
    job_id = client.post("/api/v1/assess", json=REQ).json()["job_id"]
    html = client.get(f"/api/v1/evidence/{job_id}/html").text
    assert "AOI_NOT_CROPLAND" in html and "✗ NOT CROPLAND" in html
    assert "Pixel-level damage map" in html and "<rect class=\"px\"" not in html
    assert "Extrapolation warning" in html


def test_number_formatter_keeps_integer_zeros():
    from backend.services.render import fmt

    assert fmt(20.0, 0) == "20" and fmt(100.0, 0) == "100" and fmt(0.5000, 3) == "0.5"
    assert fmt(-0.0001, 2) == "0" and fmt(17.630, 2) == "17.63"
