"""Agronomic calibration dataset for the Random Forest (CLAUDE.md §4B).

HONEST SCOPE — read before quoting any metric:
  * Weather/soil features (12-17) are REAL: Open-Meteo ERA5/ERA5-Land reanalysis for 15 Indian
    agricultural districts x 10 seasons, computed with the exact same `weather_features()` used at
    inference. Beed district is deliberately excluded so the demo parcel is out-of-sample.
  * Yield-loss LABELS are SIMULATED from documented agronomic response curves (drought, flood /
    lodging, heat) with unobserved field-level noise. No public parcel-level yield-loss labels
    exist for these crops/districts.
  * Optical & SAR features (1-11) are SIMULATED from the latent crop state, with response
    relationships anchored to real Sentinel-2 / Sentinel-1 values observed on the Beed demo parcel
    (healthy soybean, 11 Sep 2023: NDVI 0.76, EVI 0.59, NDWI -0.68, ReNDVI 0.56, BSI -0.21,
    VV -9.0 dB, VH -15.4 dB).
  Consequently the held-out metrics measure how well the model inverts this agronomic prior
  across unseen *locations* — NOT real-world field accuracy. The evidence report says so.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

from core.models.agri.pipelines.feature_extraction.features import FEATURE_NAMES
from core.models.agri.pipelines.ingestion.openmeteo import fetch_weather, weather_features

log = logging.getLogger(__name__)

DATA_DIR = Path(__file__).resolve().parents[2] / "data"  # core/models/agri/data
WEATHER_DIR = DATA_DIR / "weather"
DATASET_PATH = DATA_DIR / "calibration_dataset.csv"
SEED = 42

# (name, lat, lon, agro-climatic region). Beed (Marathwada) intentionally absent.
LOCATIONS = [
    ("latur", 18.40, 76.56, "deccan_marathwada"),
    ("nanded", 19.15, 77.30, "deccan_marathwada"),
    ("ahmednagar", 19.09, 74.74, "deccan_marathwada"),
    ("akola", 20.70, 77.00, "vidarbha_central"),
    ("yavatmal", 20.39, 78.12, "vidarbha_central"),
    ("adilabad", 19.67, 78.53, "vidarbha_central"),
    ("indore", 22.72, 75.86, "malwa_plateau"),
    ("ujjain", 23.18, 75.78, "malwa_plateau"),
    ("dewas", 22.97, 76.05, "malwa_plateau"),
    ("ludhiana", 30.90, 75.85, "indo_gangetic_north"),
    ("karnal", 29.69, 76.99, "indo_gangetic_north"),
    ("muzaffarnagar", 29.47, 77.70, "indo_gangetic_north"),
    ("guntur", 16.31, 80.44, "south_west_peninsular"),
    ("belagavi", 15.85, 74.50, "south_west_peninsular"),
    ("rajkot", 22.30, 70.80, "south_west_peninsular"),
]
KHARIF_YEARS = range(2014, 2024)        # Kharif 2014 .. 2023
DAILY_START = date(2004, 1, 1)          # 10-year climatology before the first season
HOURLY_START = date(2014, 6, 1)
WEATHER_END = date(2024, 3, 31)
WINDOW_JITTER_DAYS = (-10, 0, 10)
FIELDS_PER_SEASON = 3


@dataclass(frozen=True)
class CropProfile:
    window: tuple[tuple[int, int], tuple[int, int]]  # (baseline month/day, target month/day)
    rabi: bool                       # target falls in the following calendar year
    reference_yield_t_ha: float      # indicative; used only for t/ha conversion
    ndvi_baseline: tuple[float, float]
    ndvi_peak: float
    sm_critical: float               # m3/m3 (7-28 cm) below which water stress accrues
    vpd_ref_kpa: float
    drought_sens: float
    flood_sens: float
    heat_sens_per_day: float
    p_irrigated: float


CROPS: dict[str, CropProfile] = {
    "soybean": CropProfile(((7, 15), (9, 15)), False, 1.0, (0.28, 0.50), 0.80, 0.32, 1.0, 0.95, 0.75, 0.012, 0.10),
    "cotton": CropProfile(((7, 15), (10, 15)), False, 1.0, (0.22, 0.45), 0.75, 0.28, 1.1, 0.80, 0.65, 0.010, 0.30),
    "sugarcane": CropProfile(((6, 15), (10, 15)), False, 80.0, (0.40, 0.65), 0.82, 0.33, 1.1, 0.70, 0.45, 0.006, 0.75),
    "wheat": CropProfile(((11, 20), (3, 15)), True, 3.5, (0.20, 0.40), 0.78, 0.25, 1.2, 0.45, 0.60, 0.030, 0.85),
}


# ------------------------------------------------------------------------------------ weather
def load_location_weather(name: str, lat: float, lon: float, refresh: bool = False) -> pd.DataFrame:
    WEATHER_DIR.mkdir(parents=True, exist_ok=True)
    path = WEATHER_DIR / f"{name}.csv"
    if path.exists() and not refresh:
        df = pd.read_csv(path, parse_dates=["time"])
        df["time"] = df["time"].dt.date
        return df.set_index("time")
    log.info("fetching Open-Meteo weather for %s (%.2f, %.2f)", name, lat, lon)
    df = fetch_weather(lat, lon, DAILY_START, WEATHER_END, hourly_start=HOURLY_START)
    df.round(4).to_csv(path, index_label="time")
    time.sleep(3)  # stay well inside Open-Meteo's free-tier rate limits
    return df


def season_windows(crop: CropProfile, year: int) -> list[tuple[date, date]]:
    (bm, bd), (tm, td) = crop.window
    base = date(year, bm, bd)
    tgt = date(year + 1 if crop.rabi else year, tm, td)
    return [(base + timedelta(days=j), tgt + timedelta(days=j)) for j in WINDOW_JITTER_DAYS]


# ------------------------------------------------------------------------------- agronomic sim
def simulate_field(rng: np.random.Generator, crop: CropProfile, w: dict[str, float]) -> dict[str, float]:
    """Latent field state -> yield-loss label + simulated optical/SAR observations."""
    anom, sm, vpd, heat = w["precip_anomaly_pct"], w["soil_moisture_root_m3"], w["vpd_mean_kpa"], w["heat_stress_days"]
    sm_local = sm + rng.normal(0, 0.03)                       # field soil/water-holding variation
    irrigated = rng.random() < crop.p_irrigated
    irr_relief = rng.uniform(0.5, 0.9) if irrigated else 0.0

    deficit = np.clip(
        0.5 * np.clip(-anom / 100, 0, 1)
        + 0.6 * np.clip((crop.sm_critical - sm_local) / (0.5 * crop.sm_critical), 0, 1)
        + 0.3 * np.clip((vpd - crop.vpd_ref_kpa) / 1.5, 0, 1), 0, 1)
    drought = crop.drought_sens * deficit ** 1.2 * (1 - irr_relief)
    flood = crop.flood_sens * np.clip((anom - 30) / 150, 0, 1) * rng.uniform(0.6, 1.0)
    lodged = rng.random() < np.clip((anom - 20) / 150, 0, 0.6)
    lodging = rng.uniform(0.10, 0.35) * crop.flood_sens if lodged else 0.0
    heat_loss = 1 - np.exp(-crop.heat_sens_per_day * heat)
    other = rng.uniform(0, 0.06)                              # pests/management: unobservable
    loss = 1 - (1 - drought) * (1 - flood) * (1 - lodging) * (1 - heat_loss) * (1 - other)
    loss = float(np.clip(loss * rng.normal(1.0, 0.05), 0, 0.95))

    n = rng.normal
    ndvi_b = rng.uniform(*crop.ndvi_baseline)
    peak = crop.ndvi_peak * rng.uniform(0.88, 1.05)
    ndvi_t = float(np.clip(peak * (1 - 0.85 * loss) + n(0, 0.04), -0.1, 0.95))
    evi_t = 0.85 * ndvi_t - 0.06 + n(0, 0.03)
    evi_b = 0.85 * ndvi_b - 0.06 + n(0, 0.03)
    lod = 1.0 if lodged else 0.0
    vh_t = -23 + 10 * ndvi_t - 2.5 * lod + n(0, 0.8)
    vh_b = -23 + 10 * ndvi_b + n(0, 0.8)
    vv_t = -12.5 + 3 * ndvi_t + 10 * (sm_local - 0.30) + 2.0 * lod + n(0, 0.8)
    return {
        "ndvi_target": ndvi_t,
        "ndvi_delta": ndvi_t - ndvi_b,
        "evi_target": evi_t,
        "evi_delta": evi_t - evi_b,
        "ndwi_target": -0.9 * ndvi_t + 0.3 * (sm_local - 0.30) + 0.05 * lod + n(0, 0.03),
        "rendvi_target": 0.74 * ndvi_t + n(0, 0.025),
        "bsi_target": 0.15 - 0.47 * ndvi_t + 0.08 * lod + n(0, 0.025),
        "sar_vv_db": vv_t,
        "sar_vh_db": vh_t,
        "sar_vh_vv_ratio": vh_t - vv_t,
        "sar_vh_delta": vh_t - vh_b,
        "yield_loss_pct": loss * 100,
        "latent_irrigated": int(irrigated),
        "latent_lodged": int(lodged),
    }


def build_calibration_dataset(refresh_weather: bool = False) -> pd.DataFrame:
    rng = np.random.default_rng(SEED)
    rows = []
    for loc, lat, lon, region in LOCATIONS:
        wx = load_location_weather(loc, lat, lon, refresh=refresh_weather)
        for crop_name, crop in CROPS.items():
            for year in KHARIF_YEARS:
                for b, t in season_windows(crop, year):
                    w = weather_features(wx, b, t)
                    if not all(m.is_measured for m in w.values()):
                        log.warning("skip %s %s %s..%s: incomplete weather", loc, crop_name, b, t)
                        continue
                    wv = {k: float(m.value) for k, m in w.items()}
                    for f in range(FIELDS_PER_SEASON):
                        rows.append({"location": loc, "region": region, "lat": lat, "lon": lon,
                                     "crop_type": crop_name, "season_year": year,
                                     "baseline_date": b.isoformat(), "target_date": t.isoformat(),
                                     "field": f, **wv, **simulate_field(rng, crop, wv)})
    df = pd.DataFrame(rows)
    cols = ["location", "region", "lat", "lon", "crop_type", "season_year", "baseline_date",
            "target_date", "field", *FEATURE_NAMES, "yield_loss_pct", "latent_irrigated", "latent_lodged"]
    df = df[cols]
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    df.round(5).to_csv(DATASET_PATH, index=False)
    df.attrs["path"] = str(DATASET_PATH)
    log.info("calibration dataset: %d rows, %d locations, crops=%s", len(df), df.location.nunique(),
             df.crop_type.value_counts().to_dict())
    return df


def load_calibration_dataset() -> pd.DataFrame:
    if not DATASET_PATH.exists():
        return build_calibration_dataset()
    return pd.read_csv(DATASET_PATH)
