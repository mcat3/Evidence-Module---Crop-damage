"""End-to-end parcel assessment -> evidence payload (consumed by the backend in Milestone 3).

Every field in the returned payload is either a concrete value or an explicit NOT_MEASURED
envelope with a reason code; `assert_no_silent_nulls` enforces this before returning.
"""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import date, datetime, timezone
from typing import Any

import numpy as np

from core.models.agri.common.aoi import AOI
from core.models.agri.pipelines.training.calibration import CROPS
from core.models.agri.pipelines.feature_extraction.features import FEATURE_NAMES, FeatureVector, extract_features
from core.models.agri.pipelines.ingestion.openmeteo import ANOMALY_DENOMINATOR_FLOOR_MM
from core.models.agri.common.missingness import Measured, ReasonCode, assert_no_silent_nulls
from core.models.agri.pipelines.training.regressor import DamageModel

log = logging.getLogger(__name__)

# Was "agriproof.evidence.v1" before 2026-12-03 (still in the demos and older jobs). Nothing checks this label.
SCHEMA_VERSION = "agriculture.evidence.v1"
LOSS_THRESHOLD_PCT = 33.0  # SDRF/NDRF input-subsidy eligibility threshold (crop loss >= 33%)
STAGE_MODEL = "Damage model: Random Forest"  # reported through `progress`, after features.py's stages


def _nm(reason: ReasonCode, detail: str) -> dict[str, Any]:
    return Measured.missing(reason, detail).to_dict()


def pixel_level(model: DamageModel, crop: str, fv: FeatureVector, parcel_x: np.ndarray) -> dict[str, Any]:
    g = fv.grid
    if not fv.values["ndvi_target"].is_measured:
        return _nm(fv.values["ndvi_target"].reason, "no clear target optical scene: pixel map not computable")
    target_ok = np.isfinite(fv.pixel_optical["ndvi_target"])
    crop_mask = fv.cropland_mask if fv.cropland_mask is not None else g.mask
    usable = g.mask & target_ok & crop_mask

    if usable.sum() == 0:
        return _nm(ReasonCode.AOI_NO_VALID_PIXELS, "no clear cropland pixels in AOI")
    X = np.tile(parcel_x, (int(usable.sum()), 1))
    med = model.medians[crop]
    delta_imputed = 0
    for name, arr in fv.pixel_optical.items():
        col = FEATURE_NAMES.index(name)
        vals = arr[usable]
        miss = ~np.isfinite(vals)
        if name.endswith("_delta"):
            delta_imputed = max(delta_imputed, int(miss.sum()))
        X[:, col] = np.where(miss, med[col], vals)
    pred = model.predict_matrix(crop, X)

    grid_out: list[list[Any]] = []
    k = 0
    flat = np.full(g.mask.shape, np.nan)
    flat[usable] = pred
    for r in range(g.height):
        row = []
        for c in range(g.width):
            if not g.mask[r, c]:
                row.append("OUTSIDE_AOI")
            elif usable[r, c]:
                row.append(round(float(flat[r, c]), 1))
            elif not crop_mask[r, c]:
                row.append("NOT_MEASURED:NON_CROPLAND_PIXEL")
            else:
                row.append("NOT_MEASURED:CLOUD_OCCLUDED")
            k += 1
        grid_out.append(row)

    n_cloud = int((g.mask & ~target_ok).sum())
    n_noncrop = int((g.mask & target_ok & ~crop_mask).sum())
    return {
        "status": "MEASURED",
        "pixels_in_aoi": g.n_aoi_pixels,
        "pixels_predicted": int(usable.sum()),
        "not_measured_pixel_groups": [
            {"group": "cloud_occluded_or_invalid", "pixels": n_cloud,
             **(Measured.missing(ReasonCode.CLOUD_OCCLUDED, "masked by SCL in target scene").to_dict()
                if n_cloud else {"status": "NONE"})},
            {"group": "non_cropland", "pixels": n_noncrop,
             **(Measured.missing(ReasonCode.NON_CROPLAND_PIXEL, "ESA WorldCover class != cropland").to_dict()
                if n_noncrop else {"status": "NONE"})},
        ],
        "pixels_with_imputed_optical_delta": delta_imputed,
        "damage_pct_mean": round(float(pred.mean()), 2),
        "damage_pct_p10": round(float(np.percentile(pred, 10)), 2),
        "damage_pct_median": round(float(np.median(pred)), 2),
        "damage_pct_p90": round(float(np.percentile(pred, 90)), 2),
        f"share_pixels_ge_{LOSS_THRESHOLD_PCT:.0f}pct": round(float((pred >= LOSS_THRESHOLD_PCT).mean()), 4),
        "grid": {"crs": g.crs.to_string(), "transform": list(g.transform)[:6], "width": g.width,
                 "height": g.height, "pixel_size_m": 10, "values_damage_pct": grid_out},
    }


def run_assessment(aoi: AOI, baseline: date, target: date, crop: str, case_meta: dict | None = None,
                   ground_truth_loss_pct: float | None = None,
                   reference_yield_t_ha: float | None = None, progress=None,
                   scenes: dict[str, dict[str, str]] | None = None) -> dict[str, Any]:
    """`progress(stage, details=None)` hears each stage and what it found (`core/telemetry.py`). `scenes` holds images
    chosen in Explore, which are read instead of searching (see `extract_features`)."""
    if crop not in CROPS:
        raise ValueError(f"unsupported crop {crop!r}; expected one of {sorted(CROPS)}")
    case_meta = case_meta or {}
    model = DamageModel.load()
    fv = extract_features(aoi, baseline, target, progress=progress, scenes=scenes)
    if progress:
        progress(STAGE_MODEL)
    lat, lon = aoi.centroid
    ref_yield = reference_yield_t_ha or CROPS[crop].reference_yield_t_ha

    # ---------------- parcel prediction (gated on land cover) ----------------
    lc = fv.provenance["landcover"]
    imputed = [n for n in FEATURE_NAMES if not fv.values[n].is_measured]
    if lc.get("status") == "MEASURED" and not lc["is_cropland_aoi"]:
        reason = (f"ESA WorldCover cropland fraction {lc['cropland_fraction']:.0%} < "
                  f"{lc['min_cropland_fraction_required']:.0%}; classes {lc['class_pixel_counts']}")
        parcel = {"damage_pct": _nm(ReasonCode.AOI_NOT_CROPLAND, reason),
                  "imputed_features": imputed, "feature_missingness_rate": round(len(imputed) / 17, 4)}
        pixels = _nm(ReasonCode.AOI_NOT_CROPLAND, reason)
    else:
        parcel = model.predict_parcel(crop, fv.values)
        x, _ = model._vector(crop, fv.values)
        pixels = (pixel_level(model, crop, fv, x) if parcel["damage_pct"]["status"] == "MEASURED"
                  else _nm(ReasonCode(parcel["damage_pct"]["reason"]), "parcel prediction withheld"))

    dmg = parcel["damage_pct"]
    if dmg["status"] == "MEASURED":
        parcel["estimated_yield_loss_t_ha"] = Measured.ok(round(ref_yield * dmg["value"] / 100, 3), "t/ha").to_dict()
        parcel["meets_33pct_loss_threshold"] = dmg["value"] >= LOSS_THRESHOLD_PCT
    else:
        parcel["estimated_yield_loss_t_ha"] = _nm(ReasonCode(dmg["reason"]), "damage estimate withheld")
        parcel["meets_33pct_loss_threshold"] = _nm(ReasonCode(dmg["reason"]), "damage estimate withheld")
    parcel["reference_yield_t_ha"] = ref_yield
    parcel["reference_yield_source"] = ("requester-supplied" if reference_yield_t_ha else
                                        "indicative crop default (configurable); not parcel-specific")

    if progress:
        pix = pixels if isinstance(pixels, dict) else {}
        progress(STAGE_MODEL, {
            "crop": crop, "damage_pct": dmg.get("value") if dmg["status"] == "MEASURED" else f"NOT MEASURED ({dmg.get('reason')})",
            "estimated_yield_loss_t_ha": (parcel["estimated_yield_loss_t_ha"].get("value")
                                          if parcel["estimated_yield_loss_t_ha"].get("status") == "MEASURED" else None),
            "reference_yield_t_ha": ref_yield, "meets_33pct_loss_threshold": parcel["meets_33pct_loss_threshold"]
            if isinstance(parcel["meets_33pct_loss_threshold"], bool) else None,
            "imputed_features": imputed,
            **{k: pix[k] for k in ("pixels_in_aoi", "pixels_predicted", "damage_pct_mean", "damage_pct_p10",
                                   "damage_pct_median", "damage_pct_p90") if k in pix},
        })

    # ---------------- metric disclosure blocks ----------------
    crop_card = model.card["crops"][crop]
    calibration_holdout = {
        "status": "MEASURED",
        "label_provenance": model.card["label_provenance"],
        "split": model.card["split"],
        "complete_feature_metrics": crop_card["holdout_metrics"],
        "request_pattern_metrics": {"imputed_features": imputed,
                                    **model.pattern_metrics(crop, imputed)},
        "metrics_by_missingness_pattern": crop_card["holdout_metrics_by_missingness_pattern"],
        "definitions": {"nrmse": model.card["nrmse_definition"], "mbe": model.card["mbe_definition"],
                        "units": "percentage points of yield loss"},
        "limitations": model.card["limitations"],
    }
    if ground_truth_loss_pct is None:
        parcel_gt = _nm(ReasonCode.NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED,
                        "No post-harvest measured yield / crop-cutting-experiment result was supplied for this "
                        "parcel, so its prediction error cannot be computed.")
    elif dmg["status"] != "MEASURED":
        parcel_gt = _nm(ReasonCode(dmg["reason"]), "ground truth supplied but no prediction to compare")
    else:
        err = dmg["value"] - ground_truth_loss_pct
        parcel_gt = {"status": "MEASURED", "n_parcels": 1, "ground_truth_loss_pct": ground_truth_loss_pct,
                     "predicted_loss_pct": dmg["value"], "absolute_error_pct_points": round(abs(err), 3),
                     "signed_error_pct_points": round(err, 3),
                     "rmse_r2_nrmse": _nm(ReasonCode.NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED,
                                          "RMSE/R²/NRMSE need ground truth for >= 2 parcels")}

    disclosures = [
        "Yield-loss model labels are SIMULATED from agronomic response curves; calibration hold-out "
        "metrics are not real-world field accuracy.",
        f"Crop type '{crop}' is declared by the requester; land cover verifies cropland only.",
        f"precip_anomaly_pct denominator is floored at {ANOMALY_DENOMINATOR_FLOOR_MM:g} mm.",
    ]
    if imputed:
        disclosures.append(f"{len(imputed)} feature(s) NOT_MEASURED and imputed with calibration medians "
                           f"for inference: {', '.join(imputed)}.")
    ood = model.out_of_range(crop, fv.values)
    if ood:
        disclosures.append(f"{len(ood)} measured feature(s) outside the calibration 1st-99th percentile range "
                           f"(extrapolation): {', '.join(o['feature'] for o in ood)}.")
    if scenes:
        chosen = [f"{sensor} {role} {scene_id}" for sensor, roles in sorted(scenes.items())
                  for role, scene_id in sorted(roles.items()) if scene_id]
        disclosures.append("Images chosen by the requester in Explore were read instead of searching near the dates, "
                           "and were not replaced if unusable: " + "; ".join(chosen) + ".")
    if case_meta.get("aoi_note"):
        disclosures.append(case_meta["aoi_note"])

    payload: dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "case": {k: (v.isoformat() if isinstance(v, date) else v) for k, v in case_meta.items()
                 if k in ("case_id", "title")},
        "request": {"crop_type": crop, "baseline_date": baseline.isoformat(), "target_date": target.isoformat(),
                    "aoi": aoi.to_geojson(), "aoi_area_ha": round(aoi.area_ha, 3),
                    "aoi_centroid": {"lat": round(lat, 6), "lon": round(lon, 6)},
                    **({"chosen_scenes": scenes} if scenes else {})},
        "landcover_check": lc,
        "features": fv.to_rows(),
        "missingness": fv.missingness(),
        "not_measured_audit": fv.audit_table(),
        "out_of_calibration_range": ood,
        "parcel_prediction": parcel,
        "pixel_level_damage": pixels,
        "calibration_holdout_metrics": calibration_holdout,
        "parcel_ground_truth_metrics": parcel_gt,
        "disclosures": disclosures,
        "provenance": {k: v for k, v in fv.provenance.items() if k != "landcover"},
    }
    assert_no_silent_nulls(payload)
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    payload["payload_sha256"] = hashlib.sha256(canonical.encode()).hexdigest()
    return payload
