"""17-feature vector contract and extractor (CLAUDE.md §3). Feature order is fixed.

Each feature is a `Measured`; a sensor group that cannot be observed yields NOT_MEASURED
with a reason code for each of its features (never 0.0 or a silent null). Imputation for
inference happens later, in the regressor, and is disclosed there.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Final

import numpy as np

from core.models.agri.common.aoi import AOI, AnalysisGrid
from core.models.agri.pipelines.ingestion.base import Observation
from core.models.agri.common.missingness import Measured, ReasonCode

log = logging.getLogger(__name__)

OPTICAL_FEATURES: Final = (
    "ndvi_target",
    "ndvi_delta",
    "evi_target",
    "evi_delta",
    "ndwi_target",
    "rendvi_target",
    "bsi_target",
)
SAR_FEATURES: Final = (
    "sar_vv_db",
    "sar_vh_db",
    "sar_vh_vv_ratio",
    "sar_vh_delta",
)
WEATHER_SOIL_FEATURES: Final = (
    "precip_cum_mm",
    "precip_anomaly_pct",
    "gdd_cum",
    "heat_stress_days",
    "vpd_mean_kpa",
    "soil_moisture_root_m3",
)

FEATURE_GROUPS: Final = {
    "optical_sentinel2": OPTICAL_FEATURES,
    "sar_sentinel1": SAR_FEATURES,
    "weather_soil_openmeteo": WEATHER_SOIL_FEATURES,
}
FEATURE_NAMES: Final = OPTICAL_FEATURES + SAR_FEATURES + WEATHER_SOIL_FEATURES
FEATURE_GROUP_OF: Final = {f: g for g, fs in FEATURE_GROUPS.items() for f in fs}
FEATURE_UNITS: Final = {
    **{f: "index" for f in OPTICAL_FEATURES},
    "sar_vv_db": "dB", "sar_vh_db": "dB", "sar_vh_vv_ratio": "dB", "sar_vh_delta": "dB",
    "precip_cum_mm": "mm", "precip_anomaly_pct": "%", "gdd_cum": "°C·day",
    "heat_stress_days": "days", "vpd_mean_kpa": "kPa", "soil_moisture_root_m3": "m³/m³",
}

assert len(FEATURE_NAMES) == 17, "Agriculture Reports feature vector must have exactly 17 features"


# ---------------------------------------------------------------------------- spectral indices
def _ratio(num: np.ndarray, den: np.ndarray) -> np.ndarray:
    with np.errstate(divide="ignore", invalid="ignore"):
        out = num / den
    out[~np.isfinite(out) | (np.abs(den) < 1e-6)] = np.nan
    return out


def spectral_indices(b: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    """Per-pixel indices from surface reflectance (0-1). Formulas exactly as CLAUDE.md §3A."""
    B02, B03, B04, B05, B08, B11 = (b[k] for k in ("B02", "B03", "B04", "B05", "B08", "B11"))
    return {
        "ndvi": _ratio(B08 - B04, B08 + B04),
        "evi": 2.5 * _ratio(B08 - B04, B08 + 6 * B04 - 7.5 * B02 + 1),
        "ndwi": _ratio(B03 - B08, B03 + B08),
        "rendvi": _ratio(B08 - B05, B08 + B05),
        "bsi": _ratio((B11 + B04) - (B08 + B02), (B11 + B04) + (B08 + B02)),
    }


def _masked(arr: np.ndarray, valid: np.ndarray) -> np.ndarray:
    out = np.full(arr.shape, np.nan, dtype="float32")
    sel = valid & np.isfinite(arr)
    out[sel] = arr[sel]
    return out


def _mean(arr: np.ndarray) -> float | None:
    v = arr[np.isfinite(arr)]
    return float(v.mean()) if v.size else None


# ---------------------------------------------------------------------------- feature vector
@dataclass
class FeatureVector:
    values: dict[str, Measured]
    pixel_optical: dict[str, np.ndarray] = field(default_factory=dict)  # per-pixel optical features
    grid: AnalysisGrid | None = None
    cropland_mask: np.ndarray | None = None  # WorldCover cropland pixels inside AOI (None = unknown)
    provenance: dict[str, Any] = field(default_factory=dict)

    def ordered(self) -> list[Measured]:
        return [self.values[n] for n in FEATURE_NAMES]

    def missingness(self) -> dict[str, Any]:
        by_group = {}
        for g, names in FEATURE_GROUPS.items():
            nm = [n for n in names if not self.values[n].is_measured]
            by_group[g] = {"features": len(names), "not_measured": len(nm),
                           "missingness_rate": round(len(nm) / len(names), 4)}
        total_nm = sum(v["not_measured"] for v in by_group.values())
        return {"features_total": len(FEATURE_NAMES), "measured": len(FEATURE_NAMES) - total_nm,
                "not_measured": total_nm, "missingness_rate": round(total_nm / len(FEATURE_NAMES), 4),
                "by_group": by_group}

    def audit_table(self) -> list[dict[str, Any]]:
        return [{"feature": n, "group": FEATURE_GROUP_OF[n], "reason": m.reason.value,
                 "detail": m.detail or m.reason.value}
                for n, m in self.values.items() if not m.is_measured]

    def to_rows(self) -> list[dict[str, Any]]:
        rows = []
        for i, n in enumerate(FEATURE_NAMES, start=1):
            m = self.values[n]
            v = m.value
            rows.append({"index": i, "name": n, "group": FEATURE_GROUP_OF[n],
                         "status": m.status,
                         "value": round(v, 4) if isinstance(v, float) else v,
                         "unit": FEATURE_UNITS[n],
                         **({"reason": m.reason.value, "detail": m.detail or m.reason.value}
                            if not m.is_measured else {})})
        return rows


def optical_features(base: Observation, tgt: Observation) -> tuple[dict[str, Measured], dict[str, np.ndarray]]:
    feats: dict[str, Measured] = {}
    pix: dict[str, np.ndarray] = {}
    if not tgt.ok:
        for n in OPTICAL_FEATURES:
            feats[n] = Measured.missing(tgt.reason, f"target optical: {tgt.detail}", unit="index")
        return feats, pix

    ti = {k: _masked(v, tgt.valid_mask) for k, v in spectral_indices(tgt.bands).items()}
    for idx in ("ndvi", "evi", "ndwi", "rendvi", "bsi"):
        val = _mean(ti[idx])
        name = f"{idx}_target"
        feats[name] = (Measured.ok(round(val, 5), "index", valid_pixels=int(np.isfinite(ti[idx]).sum()))
                       if val is not None else Measured.missing(ReasonCode.AOI_NO_VALID_PIXELS, tgt.scene_id, unit="index"))
        pix[name] = ti[idx]

    if base.ok:
        bi = {k: _masked(v, base.valid_mask) for k, v in spectral_indices(base.bands).items()}
        for idx in ("ndvi", "evi"):
            t, b = _mean(ti[idx]), _mean(bi[idx])
            name = f"{idx}_delta"
            if t is None or b is None:
                feats[name] = Measured.missing(ReasonCode.AOI_NO_VALID_PIXELS, "no valid pixels", unit="index")
            else:
                # Parcel delta = difference of parcel means (each over its own clear pixels).
                feats[name] = Measured.ok(round(t - b, 5), "index", baseline_value=round(b, 5))
            # Pixel delta only where both dates are clear (others stay NaN -> imputed + disclosed).
            pix[name] = ti[idx] - bi[idx]
    else:
        for idx in ("ndvi", "evi"):
            feats[f"{idx}_delta"] = Measured.missing(
                ReasonCode.BASELINE_NOT_MEASURED,
                f"baseline optical {base.reason.value}: {base.detail}", unit="index")
    return feats, pix


def sar_features(base: Observation, tgt: Observation) -> dict[str, Measured]:
    from core.models.agri.pipelines.ingestion.sentinel1 import linear_mean_db

    if not tgt.ok:
        return {n: Measured.missing(tgt.reason, f"target SAR: {tgt.detail}", unit="dB") for n in SAR_FEATURES}
    vv, vh = linear_mean_db(tgt, "vv"), linear_mean_db(tgt, "vh")
    out = {
        "sar_vv_db": Measured.ok(round(vv, 3), "dB"),
        "sar_vh_db": Measured.ok(round(vh, 3), "dB"),
        "sar_vh_vv_ratio": Measured.ok(round(vh - vv, 3), "dB"),
    }
    if base.ok:
        vh_b = linear_mean_db(base, "vh")
        out["sar_vh_delta"] = Measured.ok(round(vh - vh_b, 3), "dB", baseline_vh_db=round(vh_b, 3),
                                          orbit_matched=base.meta.get("orbit_matched_to_target", False))
    else:
        out["sar_vh_delta"] = Measured.missing(ReasonCode.BASELINE_NOT_MEASURED,
                                               f"baseline SAR {base.reason.value}: {base.detail}", unit="dB")
    return out


# The stages a live run reports through `progress` (core/telemetry.py), in order. The site lists them by these names.
STAGE_LANDCOVER = "Land cover: ESA WorldCover"
STAGE_S2 = "Sentinel-2 optical"
STAGE_S1 = "Sentinel-1 SAR"
STAGE_WEATHER = "Open-Meteo weather and soil"
STAGE_FEATURES = "17-feature vector"


def _observation_brief(obs: Observation) -> dict[str, Any]:
    """What to watch about one image while a run goes: which one, from where, and how clear. No links."""
    p = obs.provenance()
    keep = ("status", "reason", "detail", "scene_id", "acquired", "offset_days", "source_api", "clear_fraction",
            "tile_cloud_cover_pct", "valid_pixels", "cloud_or_invalid_pixels", "candidates_evaluated",
            "relative_orbit", "orbit_state", "platform", "orbit_matched_to_target", "selection")
    out = {k: p[k] for k in keep if k in p}
    tried = out.get("candidates_evaluated")
    if isinstance(tried, list):  # every scene it tried: a count, and the clearest it found
        out["candidates_evaluated"] = len(tried)
        clear = [t["aoi_clear_fraction"] for t in tried if isinstance(t, dict) and t.get("aoi_clear_fraction") is not None]
        if clear:
            out["best_clear_fraction"] = round(max(clear), 4)
    if isinstance(p.get("radiometry"), dict):
        out["offset_decided_by"] = p["radiometry"].get("decided_by")
    if p.get("api_attempts"):
        out["api_attempts"] = " → ".join(f"{a['source_api']} {a['result']}" for a in p["api_attempts"])
    return out


def _measured_brief(values: dict[str, Measured]) -> dict[str, Any]:
    return {n: (round(m.value, 4) if isinstance(m.value, float) else m.value) if m.is_measured
            else f"NOT MEASURED ({m.reason.value})" for n, m in values.items()}


def extract_features(aoi: AOI, baseline: date, target: date,
                     optical_window_days: int = 16, sar_window_days: int = 12, progress=None,
                     scenes: dict[str, dict[str, str]] | None = None) -> FeatureVector:
    """Live extraction from Sentinel-2 (Earth Search -> PC), Sentinel-1 RTC (PC) and Open-Meteo.

    `progress(stage, details=None)` hears each stage as it starts and what it found (`core/plugins/contract.py`).
    `scenes` holds images chosen in Explore, as `{"sentinel-2": {"baseline": id, "target": id}, "sentinel-1": {...}}`.
    Each one given is read instead of searching near its date, and is never replaced by another image: if it can't
    be used, its features are NOT_MEASURED with the reason. Each image's provenance says how it was chosen
    (`selection`: "chosen" or "pipeline").
    """
    def stage(name: str, details: dict | None = None) -> None:
        if progress:
            progress(name, details)
    from core.models.agri.pipelines.ingestion.landcover import landcover_check
    from core.models.agri.pipelines.ingestion.openmeteo import weather_features_live
    from core.models.agri.pipelines.ingestion.sentinel1 import PlanetaryComputerS1RtcIngestor
    from core.models.agri.pipelines.ingestion.sentinel2 import FallbackS2Ingestor, chosen_s2_ingestor

    scenes = scenes or {}

    def observe(ingestor, chosen_ingestor, sensor: str, role: str, when: date, **kwargs) -> Observation:
        scene_id = (scenes.get(sensor) or {}).get(role)
        if scene_id:
            return chosen_ingestor.observe_chosen(aoi, grid, when, scene_id)
        obs = ingestor.observe(aoi, grid, when, **kwargs)
        obs.meta["selection"] = "pipeline"
        return obs

    grid = aoi.analysis_grid()
    log.info("AOI %s: %.2f ha, grid %dx%d (%d AOI px) in %s", aoi.label, aoi.area_ha,
             grid.width, grid.height, grid.n_aoi_pixels, grid.crs.to_string())

    stage(STAGE_LANDCOVER)
    log.info("ESA WorldCover land-cover check ...")
    landcover, cropland_mask = landcover_check(aoi, grid)
    stage(STAGE_LANDCOVER, {
        "aoi_area_ha": round(aoi.area_ha, 2), "grid": [grid.height, grid.width], "pixels_in_aoi": grid.n_aoi_pixels,
        "crs": grid.crs.to_string(),
        **{k: landcover[k] for k in ("status", "reason", "cropland_fraction", "is_cropland_aoi",
                                     "min_cropland_fraction_required", "class_pixel_counts") if k in landcover}})

    stage(STAGE_S2)
    s2 = FallbackS2Ingestor(window_days=optical_window_days)
    s2_chosen = chosen_s2_ingestor(window_days=optical_window_days)
    log.info("Sentinel-2 target %s ...", target)
    s2_t = observe(s2, s2_chosen, "sentinel-2", "target", target)
    log.info("Sentinel-2 target: %s", s2_t.scene_id if s2_t.ok else s2_t.reason.value)
    log.info("Sentinel-2 baseline %s ...", baseline)
    s2_b = observe(s2, s2_chosen, "sentinel-2", "baseline", baseline)
    log.info("Sentinel-2 baseline: %s", s2_b.scene_id if s2_b.ok else s2_b.reason.value)
    stage(STAGE_S2, {"window_days": optical_window_days,
                     "scenes": {"baseline": _observation_brief(s2_b), "target": _observation_brief(s2_t)}})

    stage(STAGE_S1)
    s1 = PlanetaryComputerS1RtcIngestor(window_days=sar_window_days)
    log.info("Sentinel-1 target %s ...", target)
    s1_t = observe(s1, s1, "sentinel-1", "target", target)
    log.info("Sentinel-1 target: %s", s1_t.scene_id if s1_t.ok else s1_t.reason.value)
    log.info("Sentinel-1 baseline %s ...", baseline)
    s1_b = observe(s1, s1, "sentinel-1", "baseline", baseline,
                   prefer_orbit=s1_t.meta.get("relative_orbit") if s1_t.ok else None)
    if s1_b.ok and s1_t.ok and s1_b.meta.get("selection") == "chosen":
        s1_b.meta["orbit_matched_to_target"] = s1_b.meta.get("relative_orbit") == s1_t.meta.get("relative_orbit")
    log.info("Sentinel-1 baseline: %s", s1_b.scene_id if s1_b.ok else s1_b.reason.value)
    stage(STAGE_S1, {"window_days": sar_window_days,
                     "scenes": {"baseline": _observation_brief(s1_b), "target": _observation_brief(s1_t)}})

    lat, lon = aoi.centroid
    stage(STAGE_WEATHER)
    log.info("Open-Meteo %s..%s ...", baseline, target)
    weather, weather_prov = weather_features_live(lat, lon, baseline, target)
    stage(STAGE_WEATHER, {
        **{k: weather_prov[k] for k in ("source_api", "grid_lat", "grid_lon", "elevation_m") if weather_prov.get(k) is not None},
        "days": len(weather_prov.get("daily_timeline") or []), "features": _measured_brief(weather)})

    stage(STAGE_FEATURES)
    opt, pix = optical_features(s2_b, s2_t)
    values = {**opt, **sar_features(s1_b, s1_t), **weather}
    assert set(values) == set(FEATURE_NAMES)
    missing = [n for n in FEATURE_NAMES if not values[n].is_measured]
    stage(STAGE_FEATURES, {"measured": len(FEATURE_NAMES) - len(missing), "not_measured": missing,
                           "features": _measured_brief({n: values[n] for n in FEATURE_NAMES if n not in weather})})

    cloud_px = (s2_t.meta.get("cloud_or_invalid_pixels") if s2_t.ok else grid.n_aoi_pixels)
    return FeatureVector(
        values=values, pixel_optical=pix, grid=grid, cropland_mask=cropland_mask,
        provenance={
            "landcover": landcover,
            "sentinel2": {"baseline": s2_b.provenance(), "target": s2_t.provenance()},
            "sentinel1": {"baseline": s1_b.provenance(), "target": s1_t.provenance()},
            "weather": weather_prov,
            "pixel_groups": {
                "aoi_pixels": grid.n_aoi_pixels,
                "pixel_size_m": 10,
                "analysis_crs": grid.crs.to_string(),
                "target_clear_pixels": (s2_t.meta.get("valid_pixels") if s2_t.ok else
                                        {"status": "NOT_MEASURED", "value": None, "reason": s2_t.reason.value}),
                "target_cloud_occluded_or_invalid_pixels": cloud_px,
            },
        },
    )
