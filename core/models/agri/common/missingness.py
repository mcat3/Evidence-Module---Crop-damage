"""Zero-silent-nulls primitives for the pipeline (CLAUDE.md §1.4, §4C).

Every value the pipeline produces is a `Measured`: either MEASURED with a concrete value,
or NOT_MEASURED with a machine-readable `ReasonCode`. There is no third state, and a
NOT_MEASURED value can never be read as a number by accident (`.require()` raises).

The backend's Pydantic `MeasuredValue[T]` (Milestone 3) serialises this same shape:
    {"status": "NOT_MEASURED", "value": null, "reason": "<REASON_CODE>"}
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import Enum
from typing import Any

MEASURED = "MEASURED"
NOT_MEASURED = "NOT_MEASURED"


class ReasonCode(str, Enum):
    # --- Optical (Sentinel-2) ---
    NO_OPTICAL_SCENE_IN_WINDOW = "NO_OPTICAL_SCENE_IN_WINDOW"
    CLOUD_OCCLUDED = "CLOUD_OCCLUDED"
    BASELINE_NOT_MEASURED = "BASELINE_NOT_MEASURED"
    # Clear enough, but its +1000 offset couldn't be decided, or its reflectance was impossible.
    RADIOMETRY_UNVERIFIED = "RADIOMETRY_UNVERIFIED"
    # --- SAR (Sentinel-1) ---
    NO_SAR_OVERPASS_IN_WINDOW = "NO_SAR_OVERPASS_IN_WINDOW"
    # --- Shared raster / API failures ---
    STAC_API_UNAVAILABLE = "STAC_API_UNAVAILABLE"
    ASSET_READ_FAILED = "ASSET_READ_FAILED"
    AOI_NO_VALID_PIXELS = "AOI_NO_VALID_PIXELS"
    # An image chosen in Explore is no longer in the catalogue, or doesn't cover the parcel. Another isn't used instead.
    CHOSEN_SCENE_UNAVAILABLE = "CHOSEN_SCENE_UNAVAILABLE"
    # --- Weather / soil (Open-Meteo) ---
    WEATHER_API_UNAVAILABLE = "WEATHER_API_UNAVAILABLE"
    INCOMPLETE_WEATHER_RECORD = "INCOMPLETE_WEATHER_RECORD"
    INSUFFICIENT_CLIMATOLOGY_HISTORY = "INSUFFICIENT_CLIMATOLOGY_HISTORY"
    # --- Model / evaluation ---
    INSUFFICIENT_FEATURE_COVERAGE = "INSUFFICIENT_FEATURE_COVERAGE"
    AOI_NOT_CROPLAND = "AOI_NOT_CROPLAND"
    LANDCOVER_UNAVAILABLE = "LANDCOVER_UNAVAILABLE"
    NON_CROPLAND_PIXEL = "NON_CROPLAND_PIXEL"
    NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED = "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED"
    MODEL_NOT_TRAINED = "MODEL_NOT_TRAINED"


@dataclass(frozen=True)
class Measured:
    status: str
    value: Any = None
    reason: ReasonCode | None = None
    detail: str | None = None
    unit: str | None = None
    meta: dict[str, Any] = field(default_factory=dict)

    # ---- constructors ----
    @classmethod
    def ok(cls, value: Any, unit: str | None = None, **meta: Any) -> "Measured":
        if value is None or (isinstance(value, float) and not math.isfinite(value)):
            raise ValueError("Measured.ok() requires a finite value; use Measured.missing()")
        return cls(MEASURED, value=value, unit=unit, meta=meta)

    @classmethod
    def missing(cls, reason: ReasonCode, detail: str | None = None, unit: str | None = None,
                **meta: Any) -> "Measured":
        return cls(NOT_MEASURED, value=None, reason=reason, detail=detail, unit=unit, meta=meta)

    # ---- accessors ----
    @property
    def is_measured(self) -> bool:
        return self.status == MEASURED

    def require(self) -> Any:
        if not self.is_measured:
            raise ValueError(f"value is NOT_MEASURED ({self.reason.value})")
        return self.value

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"status": self.status, "value": self.value}
        if self.unit:
            out["unit"] = self.unit
        if not self.is_measured:
            out["reason"] = self.reason.value
            if self.detail:
                out["detail"] = self.detail
        if self.meta:
            out.update(self.meta)
        return out


def assert_no_silent_nulls(obj: Any, path: str = "$") -> None:
    """Recursively assert that every `None` in a payload sits inside a NOT_MEASURED envelope."""
    if isinstance(obj, dict):
        if obj.get("status") == NOT_MEASURED:
            if not obj.get("reason"):
                raise AssertionError(f"{path}: NOT_MEASURED without a reason code")
            return
        for k, v in obj.items():
            if v is None:
                raise AssertionError(f"{path}.{k}: silent null")
            assert_no_silent_nulls(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            if v is None:
                raise AssertionError(f"{path}[{i}]: silent null")
            assert_no_silent_nulls(v, f"{path}[{i}]")
    elif isinstance(obj, float) and not math.isfinite(obj):
        raise AssertionError(f"{path}: non-finite float {obj}")
