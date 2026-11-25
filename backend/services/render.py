"""Jinja2 renderer for the standalone, printable HTML Evidence Dossier.

All geometry (damage map cells, weather small-multiples) is computed here so the template only
lays out precomputed, escaped values. Every NOT_MEASURED value renders as an amber badge with
its reason code — the template has no code path that prints a bare null/None/NaN.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from jinja2 import Environment, FileSystemLoader, StrictUndefined, select_autoescape

TEMPLATES = Path(__file__).resolve().parents[1] / "templates"
_env = Environment(loader=FileSystemLoader(TEMPLATES), autoescape=select_autoescape(["html"]),
                   undefined=StrictUndefined, trim_blocks=True, lstrip_blocks=True)

# Sequential single-hue ramp (blue 100 -> 700), binned damage %.
DAMAGE_BINS = [(0, 5, "#cde2fb"), (5, 10, "#9ec5f4"), (10, 15, "#6da7ec"), (15, 20, "#3987e5"),
               (20, 25, "#2a78d6"), (25, 33, "#1c5cab"), (33, 50, "#184f95"), (50, 101, "#0d366b")]


def is_nm(v: Any) -> bool:
    return isinstance(v, dict) and v.get("status") == "NOT_MEASURED"


def fmt(v: Any, digits: int = 3) -> str:
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, float):
        s = f"{v:.{digits}f}"
        if "." in s:  # strip only fractional zeros: 20.0 -> "20", never 20 -> "2"
            s = s.rstrip("0").rstrip(".")
        return "0" if s in ("-0", "") else s
    return str(v)


_env.filters["fmt"] = fmt
_env.tests["nm"] = is_nm


def _bin_color(v: float) -> str:
    for lo, hi, c in DAMAGE_BINS:
        if lo <= v < hi:
            return c
    return DAMAGE_BINS[-1][2]


def damage_map(pixels: dict[str, Any], max_px: int = 340) -> dict[str, Any] | None:
    if pixels.get("status") != "MEASURED":
        return None
    g = pixels["grid"]
    vals = g["values_damage_pct"]
    cell = max(6, min(18, max_px // max(g["width"], g["height"])))
    cells = []
    for r, row in enumerate(vals):
        for c, v in enumerate(row):
            if v == "OUTSIDE_AOI":
                continue
            base = {"x": c * cell, "y": r * cell}
            if isinstance(v, (int, float)):
                cells.append({**base, "fill": _bin_color(float(v)), "nm": False,
                              "tip": f"row {r}, col {c}: {v:.1f}% damage"})
            else:
                reason = str(v).split(":", 1)[-1]
                cells.append({**base, "fill": "none", "nm": True,
                              "tip": f"row {r}, col {c}: NOT MEASURED ({reason})"})
    return {"cell": cell, "w": g["width"] * cell, "h": g["height"] * cell, "cells": cells,
            "legend": [{"label": f"{lo}–{hi if hi <= 100 else '100'}%", "fill": col} for lo, hi, col in DAMAGE_BINS]}


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def weather_charts(weather: dict[str, Any], width: int = 680) -> dict[str, Any] | None:
    """Three single-series small multiples on a shared date axis (no dual axes)."""
    if weather.get("status") != "MEASURED" or not weather.get("daily_timeline"):
        return None
    days = weather["daily_timeline"]
    n = len(days)
    left, right, h, top, bottom = 44, 8, 96, 8, 18
    pw = width - left - right
    step = pw / n

    def x(i: int) -> float:
        return left + i * step + step / 2

    def series(key: str, title: str, unit: str, kind: str, ref: float | None = None,
               ref_label: str = "", floor0: bool = True) -> dict[str, Any]:
        raw = [_num(d.get(key)) for d in days]
        vals = [v for v in raw if v is not None]
        if not vals:
            return {"title": title, "empty": True}
        lo = 0.0 if floor0 else min(vals + ([ref] if ref is not None else []))
        hi = max(vals + ([ref] if ref is not None else []))
        pad = (hi - lo) * 0.08 or 1.0
        lo = lo if floor0 else lo - pad
        hi = hi + pad

        def y(v: float) -> float:
            return top + (h - top - bottom) * (1 - (v - lo) / (hi - lo))

        bars, pts, hits, gaps = [], [], [], []
        for i, (d, v) in enumerate(zip(days, raw)):
            tip = f"{d['date']}: " + (f"{fmt(v, 2)} {unit}" if v is not None else "NOT MEASURED")
            hits.append({"x": left + i * step, "w": step, "tip": tip})
            if v is None:
                gaps.append(x(i))
                continue
            if kind == "bar":
                bw = max(1.0, step - 2)
                bars.append({"x": left + i * step + (step - bw) / 2, "y": y(v), "w": bw,
                             "h": max(0.0, y(lo) - y(v))})
            else:
                pts.append(f"{x(i):.1f},{y(v):.1f}")
        ticks = [lo + (hi - lo) * k / 2 for k in range(3)]
        return {
            "title": title, "unit": unit, "kind": kind, "empty": False, "bars": bars,
            "path": " ".join(pts), "hits": hits, "gaps": gaps,
            "yticks": [{"y": y(t), "label": fmt(t, 1 if hi - lo > 5 else 2)} for t in ticks],
            "ref": {"y": y(ref), "label": ref_label} if ref is not None else None,
            "baseline_y": y(lo), "total": fmt(sum(vals), 1), "max": fmt(max(vals), 2),
        }

    xticks = [{"x": x(i), "label": days[i]["date"][5:]} for i in range(0, n, max(1, n // 8))]
    return {
        "width": width, "height": h, "left": left, "plot_right": width - right, "xticks": xticks,
        "charts": [
            series("precip_mm", "Daily precipitation", "mm", "bar"),
            series("tmax_c", "Daily maximum temperature", "°C", "line", ref=35.0,
                   ref_label="35 °C heat-stress threshold", floor0=False),
            series("sm_7_28_m3", "Root-zone soil moisture (7–28 cm)", "m³/m³", "line", floor0=False),
        ],
        "table": days,
    }


def render_dossier(envelope: dict[str, Any], verification: dict[str, Any]) -> str:
    pkg = envelope["package"]
    ev = pkg["evidence"]
    prov = ev.get("provenance", {})
    return _env.get_template("evidence_dossier.html").render(
        env=envelope, pkg=pkg, ev=ev, job=pkg["job"], summary=pkg["summary"], verification=verification,
        prediction=ev["parcel_prediction"], landcover=ev.get("landcover_check", {}),
        damage=damage_map(ev["pixel_level_damage"]), weather=weather_charts(prov.get("weather", {})),
        scenes={"Sentinel-2 optical": prov.get("sentinel2", {}), "Sentinel-1 SAR": prov.get("sentinel1", {})},
        pixel_groups=prov.get("pixel_groups", {}),
        holdout=ev["calibration_holdout_metrics"], gt=ev["parcel_ground_truth_metrics"],
        metric_keys=[("mae_pct_points", "MAE (pp)"), ("rmse_pct_points", "RMSE (pp)"), ("nrmse_pct", "NRMSE (%)"),
                     ("r2", "R²"), ("mbe_pct_points", "MBE (pp)"), ("n_samples", "n")],
    )


def render_pending(job: dict[str, Any]) -> str:
    return _env.get_template("job_status.html").render(job=job)
