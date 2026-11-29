"""Open-Meteo historical weather & soil adapter (free, no API key).

Source: https://archive-api.open-meteo.com/v1/archive (ERA5 / ERA5-Land reanalysis).
`weather_features()` is the single implementation of features 12-17 and is shared by the
live assessment path and by calibration-dataset construction, so train/serve features are
computed identically.
"""
from __future__ import annotations

import logging
import time
from datetime import date, timedelta

import numpy as np
import pandas as pd
import requests

from core.models.agri.common.missingness import Measured, ReasonCode

log = logging.getLogger(__name__)

ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
DAILY_VARS = ("precipitation_sum", "temperature_2m_max", "temperature_2m_min")
HOURLY_VARS = ("vapour_pressure_deficit", "soil_moisture_7_to_28cm")
COLS = {"precipitation_sum": "precip_mm", "temperature_2m_max": "tmax_c",
        "temperature_2m_min": "tmin_c", "vapour_pressure_deficit": "vpd_kpa",
        "soil_moisture_7_to_28cm": "sm_7_28_m3"}

GDD_BASE_C = 10.0
HEAT_STRESS_TMAX_C = 35.0
CLIMATOLOGY_YEARS = 10
# Percent anomaly is unstable when the climatological window is nearly rainless (e.g. Rabi
# season). The denominator is floored at this value; the floor is applied identically in
# training and inference and disclosed in the evidence report.
ANOMALY_DENOMINATOR_FLOOR_MM = 10.0
MAX_MISSING_FRACTION = 0.10


def _get(params: dict, retries: int = 5) -> dict:
    r = None
    for attempt in range(retries):
        try:
            r = requests.get(ARCHIVE_URL, params=params, timeout=120)
        except (requests.Timeout, requests.ConnectionError) as exc:
            if attempt == retries - 1:
                raise
            log.warning("Open-Meteo %s, retrying", type(exc).__name__)
            time.sleep(2 ** attempt * 5)
            continue
        if r.status_code == 429 or r.status_code >= 500:
            wait = 2 ** attempt * 5
            log.warning("Open-Meteo %s, retrying in %ss", r.status_code, wait)
            time.sleep(wait)
            continue
        r.raise_for_status()
        return r.json()
    r.raise_for_status()
    raise RuntimeError("Open-Meteo request failed after retries")


def fetch_weather(lat: float, lon: float, daily_start: date, end: date,
                  hourly_start: date | None = None) -> pd.DataFrame:
    """Daily frame indexed by date: precip/tmax/tmin from `daily_start`, and daily means of
    hourly VPD + 7-28 cm soil moisture from `hourly_start` (NaN before it)."""
    hourly_start = hourly_start or daily_start
    common = {"latitude": lat, "longitude": lon, "timezone": "Asia/Kolkata", "end_date": end.isoformat()}
    d = _get({**common, "start_date": daily_start.isoformat(), "daily": ",".join(DAILY_VARS)})
    daily = pd.DataFrame(d["daily"]).rename(columns=COLS)
    daily["time"] = pd.to_datetime(daily["time"]).dt.date
    daily = daily.set_index("time")

    h = _get({**common, "start_date": hourly_start.isoformat(), "hourly": ",".join(HOURLY_VARS)})
    hourly = pd.DataFrame(h["hourly"]).rename(columns=COLS)
    hourly["time"] = pd.to_datetime(hourly["time"]).dt.date
    hourly_daily = hourly.groupby("time")[["vpd_kpa", "sm_7_28_m3"]].mean()

    out = daily.join(hourly_daily, how="left")
    out.attrs["grid_lat"] = d.get("latitude")
    out.attrs["grid_lon"] = d.get("longitude")
    out.attrs["elevation_m"] = d.get("elevation")
    return out


def _shift_year(d: date, years: int) -> date:
    try:
        return d.replace(year=d.year + years)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year + years, day=28)


def weather_features(df: pd.DataFrame, baseline: date, target: date) -> dict[str, Measured]:
    """Features 12-17 for the window [baseline, target] (inclusive)."""
    win = df.loc[(df.index >= baseline) & (df.index <= target)]
    n_days = (target - baseline).days + 1
    out: dict[str, Measured] = {}
    src = {"window": f"{baseline.isoformat()}..{target.isoformat()}", "source": "open-meteo-archive"}

    def complete(col: str) -> tuple[bool, float]:
        if len(win) == 0 or col not in win:
            return False, 1.0
        miss = 1.0 - win[col].notna().sum() / n_days
        return miss <= MAX_MISSING_FRACTION, miss

    def missing(name: str, col: str, miss: float, unit: str) -> Measured:
        return Measured.missing(ReasonCode.INCOMPLETE_WEATHER_RECORD,
                                f"{col}: {miss:.0%} of days missing in window", unit=unit, **src)

    # 12. cumulative precipitation
    ok, miss = complete("precip_mm")
    cum = float(win["precip_mm"].sum()) if ok else None
    out["precip_cum_mm"] = Measured.ok(round(cum, 2), "mm", **src) if ok else missing("precip_cum_mm", "precip_mm", miss, "mm")

    # 13. anomaly vs 10-year climatology of the same calendar window
    if not ok:
        out["precip_anomaly_pct"] = Measured.missing(ReasonCode.INCOMPLETE_WEATHER_RECORD,
                                                     "current-window precipitation incomplete", unit="%", **src)
    else:
        totals = []
        for y in range(1, CLIMATOLOGY_YEARS + 1):
            b, t = _shift_year(baseline, -y), _shift_year(target, -y)
            hist = df.loc[(df.index >= b) & (df.index <= t), "precip_mm"]
            if hist.notna().sum() >= 0.9 * ((t - b).days + 1):
                totals.append(float(hist.sum()))
        if len(totals) < CLIMATOLOGY_YEARS:
            out["precip_anomaly_pct"] = Measured.missing(
                ReasonCode.INSUFFICIENT_CLIMATOLOGY_HISTORY,
                f"only {len(totals)}/{CLIMATOLOGY_YEARS} complete historical windows", unit="%", **src)
        else:
            normal = float(np.mean(totals))
            anom = (cum - normal) / max(normal, ANOMALY_DENOMINATOR_FLOOR_MM) * 100.0
            out["precip_anomaly_pct"] = Measured.ok(round(anom, 2), "%", climatology_normal_mm=round(normal, 2),
                                                    climatology_years=f"{baseline.year - CLIMATOLOGY_YEARS}-{baseline.year - 1}",
                                                    **src)

    # 14-15. temperature-derived
    ok_t, miss_t = complete("tmax_c")
    ok_n, _ = complete("tmin_c")
    if ok_t and ok_n:
        tmean = (win["tmax_c"] + win["tmin_c"]) / 2
        gdd = float(np.clip(tmean - GDD_BASE_C, 0, None).sum())
        out["gdd_cum"] = Measured.ok(round(gdd, 1), "°C·day", base_c=GDD_BASE_C, **src)
        out["heat_stress_days"] = Measured.ok(int((win["tmax_c"] > HEAT_STRESS_TMAX_C).sum()), "days",
                                              threshold_tmax_c=HEAT_STRESS_TMAX_C, **src)
    else:
        out["gdd_cum"] = missing("gdd_cum", "tmax_c/tmin_c", miss_t, "°C·day")
        out["heat_stress_days"] = missing("heat_stress_days", "tmax_c", miss_t, "days")

    # 16. VPD
    ok, miss = complete("vpd_kpa")
    out["vpd_mean_kpa"] = (Measured.ok(round(float(win["vpd_kpa"].mean()), 3), "kPa", **src) if ok
                           else missing("vpd_mean_kpa", "vpd_kpa", miss, "kPa"))
    # 17. root-zone soil moisture
    ok, miss = complete("sm_7_28_m3")
    out["soil_moisture_root_m3"] = (Measured.ok(round(float(win["sm_7_28_m3"].mean()), 4), "m³/m³",
                                                depth="7-28cm", **src) if ok
                                    else missing("soil_moisture_root_m3", "sm_7_28_m3", miss, "m³/m³"))
    return out


def weather_features_live(lat: float, lon: float, baseline: date, target: date) -> tuple[dict[str, Measured], dict]:
    """Fetch and compute features 12-17 for an assessment. API failure => all NOT_MEASURED."""
    names = ("precip_cum_mm", "precip_anomaly_pct", "gdd_cum", "heat_stress_days",
             "vpd_mean_kpa", "soil_moisture_root_m3")
    hist_start = _shift_year(baseline, -CLIMATOLOGY_YEARS) - timedelta(days=1)
    try:
        df = fetch_weather(lat, lon, hist_start, target, hourly_start=baseline)
    except Exception as exc:  # noqa: BLE001
        detail = f"{type(exc).__name__}: {exc}"
        return ({n: Measured.missing(ReasonCode.WEATHER_API_UNAVAILABLE, detail) for n in names},
                {"status": "NOT_MEASURED", "value": None, "reason": "WEATHER_API_UNAVAILABLE", "detail": detail})
    win = df.loc[(df.index >= baseline) & (df.index <= target)]
    timeline = [
        {"date": d.isoformat(),
         **{c: (round(float(v), 3) if pd.notna(v) else {"status": "NOT_MEASURED", "value": None,
                                                         "reason": "INCOMPLETE_WEATHER_RECORD"})
            for c, v in row.items()}}
        for d, row in win.iterrows()
    ]
    prov = {"status": "MEASURED", "source_api": "open-meteo-archive (ERA5/ERA5-Land)",
            "grid_lat": df.attrs.get("grid_lat"), "grid_lon": df.attrs.get("grid_lon"),
            "elevation_m": df.attrs.get("elevation_m"), "daily_timeline": timeline}
    return weather_features(df, baseline, target), prov
