"""17-feature vector contract (CLAUDE.md §3). Order is fixed and must never change.

Milestone 2 adds the extractors; this module pins the schema they must fill.
"""
from typing import Final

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

assert len(FEATURE_NAMES) == 17, "AgriProof feature vector must have exactly 17 features"
