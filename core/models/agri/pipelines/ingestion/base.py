"""Strategy/Adapter base for raster ingestion with a Google-Earth-Engine-shaped contract.

A GEE extraction reads like:
    ee.ImageCollection(id).filterBounds(aoi).filterDate(a, b) -> pick image -> select(bands)
      -> updateMask(qa) -> reduceRegion(mean)
`GEECompatibleStacIngestor` exposes the same steps (`filter_bounds_date`, `select_scene`,
`read_bands`) over free STAC APIs, so a real GEE backend can later be dropped in as another
strategy without touching feature code. Every outcome is an `Observation` that is either
usable or carries an explicit `ReasonCode` — never a silent empty result.
"""
from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT

from core.models.agri.common.aoi import AOI, AnalysisGrid
from core.models.agri.common.missingness import ReasonCode

log = logging.getLogger(__name__)


@dataclass
class Observation:
    """One sensor acquisition reduced onto the AOI analysis grid (or an explicit miss)."""

    sensor: str
    requested_date: date
    reason: ReasonCode | None = None          # set => NOT_MEASURED
    detail: str | None = None
    scene_id: str | None = None
    acquired: datetime | None = None
    source_api: str | None = None
    bands: dict[str, np.ndarray] = field(default_factory=dict)  # float32 on grid, NaN = invalid
    valid_mask: np.ndarray | None = None       # AOI pixels usable for this observation
    clear_fraction: float | None = None        # valid AOI pixels / AOI pixels
    meta: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.reason is None

    def provenance(self) -> dict[str, Any]:
        if not self.ok:
            out = {"status": "NOT_MEASURED", "value": None, "reason": self.reason.value,
                   "requested_date": self.requested_date.isoformat()}
            if self.detail:
                out["detail"] = self.detail
            out.update(self.meta)
            return out
        return {
            "status": "MEASURED",
            "scene_id": self.scene_id,
            "acquired": self.acquired.isoformat() if self.acquired else "UNKNOWN",
            "requested_date": self.requested_date.isoformat(),
            "offset_days": (self.acquired.date() - self.requested_date).days if self.acquired else 0,
            "source_api": self.source_api,
            "clear_fraction": round(self.clear_fraction or 0.0, 4),
            **self.meta,
        }


class GEECompatibleStacIngestor(ABC):
    """Abstract strategy: filterBounds/filterDate -> select scene -> read & mask onto grid."""

    sensor: str = "abstract"
    source_api: str = "abstract"

    def __init__(self, window_days: int = 16) -> None:
        self.window_days = window_days

    # --- GEE-equivalent steps -------------------------------------------------
    @abstractmethod
    def filter_bounds_date(self, aoi: AOI, start: date, end: date) -> list[Any]:
        """Return candidate STAC items intersecting the AOI within [start, end]."""

    @abstractmethod
    def select_scene(self, items: list[Any], aoi: AOI, grid: AnalysisGrid, when: date,
                     **kwargs: Any) -> Observation:
        """Choose the best acquisition for `when` and reduce it onto `grid`."""

    # --- template method ------------------------------------------------------
    def observe(self, aoi: AOI, grid: AnalysisGrid, when: date, **kwargs: Any) -> Observation:
        start, end = when - timedelta(days=self.window_days), when + timedelta(days=self.window_days)
        try:
            items = self.filter_bounds_date(aoi, start, end)
        except Exception as exc:  # noqa: BLE001 - network/API failure is a reportable state
            log.warning("%s search failed: %s", self.source_api, exc)
            return Observation(self.sensor, when, ReasonCode.STAC_API_UNAVAILABLE,
                               f"{self.source_api}: {type(exc).__name__}: {exc}")
        if not items:
            reason = (ReasonCode.NO_SAR_OVERPASS_IN_WINDOW if self.sensor == "sentinel-1"
                      else ReasonCode.NO_OPTICAL_SCENE_IN_WINDOW)
            return Observation(self.sensor, when, reason,
                               f"no {self.sensor} item in {start}..{end} via {self.source_api}")
        return self.select_scene(items, aoi, grid, when, **kwargs)

    def find_item(self, scene_id: str) -> Any | None:
        """The catalogue's entry for one image, or None if it isn't there."""
        raise NotImplementedError

    def observe_chosen(self, aoi: AOI, grid: AnalysisGrid, when: date, scene_id: str) -> Observation:
        """Reads only the image the user chose in Explore. If it can't be used, the result says why, and no other image
        is tried: a different one would no longer be the image they chose."""
        try:
            item = self.find_item(scene_id)
        except Exception as exc:  # noqa: BLE001 - network/API failure is a reportable state
            log.warning("%s lookup failed: %s", self.source_api, type(exc).__name__)
            obs = Observation(self.sensor, when, ReasonCode.STAC_API_UNAVAILABLE,
                              f"{self.source_api}: {type(exc).__name__} while looking up the chosen image {scene_id}")
        else:
            if item is None:
                obs = Observation(self.sensor, when, ReasonCode.CHOSEN_SCENE_UNAVAILABLE,
                                  f"the chosen image {scene_id} is no longer in {self.source_api}")
            elif getattr(item, "geometry", None) and not _covers(item.geometry, aoi):
                obs = Observation(self.sensor, when, ReasonCode.CHOSEN_SCENE_UNAVAILABLE,
                                  f"the chosen image {scene_id} doesn't cover the parcel")
            else:
                obs = self.select_scene([item], aoi, grid, when, chosen=True)
        obs.meta["selection"] = "chosen"
        obs.meta.setdefault("chosen_scene_id", scene_id)
        return obs


def _covers(footprint: dict[str, Any], aoi: AOI) -> bool:
    from shapely.geometry import shape

    return shape(footprint).intersects(aoi.geom_wgs84)


def read_to_grid(href: str, grid: AnalysisGrid, resampling: Resampling = Resampling.bilinear,
                 scale: float = 1.0, offset: float = 0.0) -> np.ndarray:
    """Warp one remote COG band onto the analysis grid. Nodata -> NaN. Returns float32."""
    with rasterio.open(href) as src:
        nodata = src.nodata
        with WarpedVRT(src, crs=grid.crs, transform=grid.transform, width=grid.width,
                       height=grid.height, resampling=resampling,
                       src_nodata=nodata, nodata=nodata) as vrt:
            raw = vrt.read(1, masked=True)
    arr = raw.astype("float32").filled(np.nan)
    if nodata is None:
        arr[arr == 0] = np.nan
    return arr * scale + offset


def parse_dt(item: Any) -> datetime:
    dt = item.datetime or datetime.fromisoformat(item.properties["start_datetime"].replace("Z", "+00:00"))
    return dt.replace(tzinfo=None)
