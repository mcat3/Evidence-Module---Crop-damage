"""Evidence schemas and the Zero-Silent-Nulls contract (CLAUDE.md §4C).

`MeasuredValue[T]` is the only way a possibly-missing number may appear in an evidence payload:

    {"status": "MEASURED",     "value": 0.764}
    {"status": "NOT_MEASURED", "value": null, "reason": "CLOUD_OCCLUDED", "detail": "..."}

Validation rejects: a MEASURED value that is null/NaN, a NOT_MEASURED value that carries a number
(e.g. a silent 0.0 substitution), and a NOT_MEASURED value without a known reason code.
`EvidencePayload` additionally walks the whole document and rejects any bare `null`.
"""
from __future__ import annotations

import math
from datetime import date
from typing import Annotated, Any, Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from core.models.agri.common.missingness import NOT_MEASURED, ReasonCode, assert_no_silent_nulls

T = TypeVar("T")
KNOWN_REASONS = {r.value for r in ReasonCode}
CropType = Literal["soybean", "cotton", "wheat", "sugarcane"]


class MeasuredValue(BaseModel, Generic[T]):
    model_config = ConfigDict(extra="allow")

    status: Literal["MEASURED", "NOT_MEASURED"]
    value: T | None = None
    reason: str | None = None
    detail: str | None = None
    unit: str | None = None

    @model_validator(mode="after")
    def _contract(self) -> "MeasuredValue[T]":
        if self.status == "MEASURED":
            if self.value is None or (isinstance(self.value, float) and not math.isfinite(self.value)):
                raise ValueError("MEASURED value must be a finite, non-null value")
            if self.reason is not None:
                raise ValueError("MEASURED value must not carry a reason code")
        else:
            if self.value is not None:
                raise ValueError(f"NOT_MEASURED value must be null, got {self.value!r} "
                                 "(silent substitution is forbidden)")
            if self.reason not in KNOWN_REASONS:
                raise ValueError(f"NOT_MEASURED requires a known reason code, got {self.reason!r}")
        return self

    @classmethod
    def measured(cls, value: T, unit: str | None = None) -> "MeasuredValue[T]":
        return cls(status="MEASURED", value=value, unit=unit)

    @classmethod
    def not_measured(cls, reason: ReasonCode, detail: str | None = None) -> "MeasuredValue[T]":
        return cls(status=NOT_MEASURED, value=None, reason=reason.value, detail=detail)

    def to_json(self) -> dict[str, Any]:
        """Serialise without empty optional keys (but always with status + value)."""
        out = self.model_dump(exclude_none=True)
        out.setdefault("value", None)
        return out


# ------------------------------------------------------------------------------- feature rows
class FeatureRow(BaseModel):
    model_config = ConfigDict(extra="allow")

    index: int = Field(ge=1, le=17)
    name: str
    group: str
    status: Literal["MEASURED", "NOT_MEASURED"]
    value: float | int | None = None
    unit: str
    reason: str | None = None
    detail: str | None = None

    @model_validator(mode="after")
    def _as_measured_value(self) -> "FeatureRow":
        MeasuredValue[float](status=self.status, value=self.value, reason=self.reason)
        return self


class EvidencePayload(BaseModel):
    """Output of `core.models.agri.pipelines.assessment.assess.run_assessment` (validated before it is packaged)."""
    model_config = ConfigDict(extra="allow")

    schema_version: str
    request: dict[str, Any]
    features: list[FeatureRow]
    missingness: dict[str, Any]
    not_measured_audit: list[dict[str, Any]]
    parcel_prediction: dict[str, Any]
    pixel_level_damage: dict[str, Any]
    calibration_holdout_metrics: dict[str, Any]
    parcel_ground_truth_metrics: dict[str, Any]
    disclosures: list[str]

    @field_validator("features")
    @classmethod
    def _seventeen(cls, v: list[FeatureRow]) -> list[FeatureRow]:
        if [f.index for f in v] != list(range(1, 18)):
            raise ValueError("evidence must contain exactly the 17 features in order")
        return v

    @model_validator(mode="after")
    def _zero_silent_nulls(self) -> "EvidencePayload":
        doc = self.model_dump(mode="json", exclude={"features"})
        doc.pop("payload_sha256", None)
        assert_no_silent_nulls(doc)
        MeasuredValue[float](**self.parcel_prediction["damage_pct"])
        gt = self.parcel_ground_truth_metrics
        if gt.get("status") == NOT_MEASURED:
            MeasuredValue[float](**gt)
        hm = self.calibration_holdout_metrics.get("complete_feature_metrics", {})
        missing = {"mae_pct_points", "rmse_pct_points", "nrmse_pct", "r2", "mbe_pct_points"} - set(hm)
        if missing:
            raise ValueError(f"calibration_holdout_metrics lacks {sorted(missing)}")
        return self


# ------------------------------------------------------------------------------- API models
SceneId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,200}$")]


class RoleScenes(BaseModel):
    model_config = ConfigDict(extra="forbid")
    baseline: SceneId | None = None
    target: SceneId | None = None


class ChosenScenes(BaseModel):
    """Images chosen in Explore (Microsoft Planetary Computer IDs). Each one given is read instead of searching near
    its date. A Sentinel-2 image's date must be the request's date for that role."""
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    sentinel_2: RoleScenes | None = Field(default=None, alias="sentinel-2")
    sentinel_1: RoleScenes | None = Field(default=None, alias="sentinel-1")

    def as_dict(self) -> dict[str, dict[str, str]] | None:
        """Only the images given, keyed by satellite; None if there are none. This is what is fingerprinted and stored."""
        out = {}
        for sensor, roles in (("sentinel-2", self.sentinel_2), ("sentinel-1", self.sentinel_1)):
            chosen = {role: v for role, v in (roles.model_dump() if roles else {}).items() if v}
            if chosen:
                out[sensor] = chosen
        return out or None


class AssessRequest(BaseModel):
    aoi: dict[str, Any] = Field(description="GeoJSON Polygon/MultiPolygon geometry or Feature (WGS84)")
    baseline_date: date
    target_date: date
    crop_type: CropType
    force_recompute: bool = False
    ground_truth_loss_pct: float | None = Field(default=None, ge=0, le=100,
                                                description="post-harvest measured yield loss, if any")
    reference_yield_t_ha: float | None = Field(default=None, gt=0)
    chosen_scenes: ChosenScenes | None = Field(default=None, description="images chosen in Explore, read as given")

    @model_validator(mode="after")
    def _dates(self) -> "AssessRequest":
        if self.target_date <= self.baseline_date:
            raise ValueError("target_date must be after baseline_date")
        if (self.target_date - self.baseline_date).days > 366:
            raise ValueError("assessment window may not exceed 366 days")
        if self.baseline_date < date(2017, 4, 1):
            raise ValueError("baseline_date precedes global Sentinel-2 L2A coverage (2017-04)")
        return self


class DedupMatch(BaseModel):
    job_id: str
    match_type: Literal["EXACT_FINGERPRINT", "SPATIOTEMPORAL_OVERLAP"]
    overlap_pct_of_request: float
    overlap_pct_of_existing: float
    baseline_offset_days: int
    target_offset_days: int
    job_status: str


class AssessResponse(BaseModel):
    job_id: str
    status: str
    deduplication_status: Literal["OVERLAP_HIT", "MISS", "FORCED_RECOMPUTE"]
    request_fingerprint: str
    match: DedupMatch | None = None
    evidence_package: dict[str, Any] | None = None
    links: dict[str, str]
