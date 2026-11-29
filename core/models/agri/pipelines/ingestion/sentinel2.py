"""Sentinel-2 L2A optical ingestion: Element84 Earth Search (primary) -> Planetary Computer (fallback).

Scene selection is AOI-aware: tile-level `eo:cloud_cover` is only a coarse pre-filter
(monsoon tiles are often 90%+ cloudy while a small parcel is clear). For each candidate the
SCL band is read over the AOI and the closest-in-time scene with >= `min_clear_fraction` clear
AOI pixels wins. If none qualifies the observation is NOT_MEASURED / CLOUD_OCCLUDED, with the
best clear fraction found recorded in the detail.
"""
from __future__ import annotations

import logging
from datetime import date
from typing import Any

import numpy as np
import planetary_computer
from pystac_client import Client
from rasterio.enums import Resampling
from shapely.geometry import mapping

from core.models.agri.common.aoi import AOI, AnalysisGrid
from core.models.agri.pipelines.ingestion.base import (GEECompatibleStacIngestor, Observation,
                                                       parse_dt, read_to_grid)
from core.models.agri.common.missingness import ReasonCode

log = logging.getLogger(__name__)

# Common band names -> (Earth Search v1 asset key, Planetary Computer asset key)
S2_BANDS = {
    "B02": ("blue", "B02"),
    "B03": ("green", "B03"),
    "B04": ("red", "B04"),
    "B05": ("rededge1", "B05"),
    "B08": ("nir", "B08"),
    "B11": ("swir16", "B11"),
}
SCL_KEY = ("scl", "SCL")
# SCL classes treated as clear land/water observations: 4 vegetation, 5 not-vegetated, 6 water.
# Excluded: 0 nodata, 1 saturated, 2 dark/topographic shadow, 3 cloud shadow, 7 unclassified,
# 8/9 cloud medium/high probability, 10 thin cirrus, 11 snow.
SCL_CLEAR = (4, 5, 6)


class _S2Base(GEECompatibleStacIngestor):
    sensor = "sentinel-2"
    stac_url: str
    collection = "sentinel-2-l2a"
    key_index: int  # 0 = Earth Search keys, 1 = Planetary Computer keys

    def __init__(self, window_days: int = 16, max_tile_cloud: float = 99.5,
                 min_clear_fraction: float = 0.6, max_candidates: int = 14) -> None:
        super().__init__(window_days)
        self.max_tile_cloud = max_tile_cloud
        self.min_clear_fraction = min_clear_fraction
        self.max_candidates = max_candidates

    def _client(self) -> Client:
        return Client.open(self.stac_url)

    def _sign(self, item: Any) -> Any:
        return item

    def filter_bounds_date(self, aoi: AOI, start: date, end: date) -> list[Any]:
        search = self._client().search(
            collections=[self.collection],
            intersects=mapping(aoi.geom_wgs84),
            datetime=f"{start.isoformat()}/{end.isoformat()}",
            query={"eo:cloud_cover": {"lt": self.max_tile_cloud}},
            max_items=200,
        )
        return list(search.items())

    def _scale_offset(self, item: Any, asset_key: str) -> tuple[float, float]:
        """Reflectance = DN * scale + offset. Prefer STAC raster:bands metadata; otherwise apply
        the ESA rule: processing baseline >= 04.00 adds a +1000 DN offset (BOA_ADD_OFFSET)."""
        asset = item.assets[asset_key]
        # Earth Search v1 items flagged `earthsearch:boa_offset_applied` already had the -1000 DN
        # BOA offset removed from the pixels, yet their raster:bands still advertise offset -0.1.
        # Applying it again drives dark bands (red ~0.04) negative and NDVI > 1, so trust the flag.
        if item.properties.get("earthsearch:boa_offset_applied") is True:
            return 1e-4, 0.0
        rb = asset.extra_fields.get("raster:bands") or []
        if rb and "scale" in rb[0]:
            return float(rb[0]["scale"]), float(rb[0].get("offset", 0.0))
        baseline = str(item.properties.get("s2:processing_baseline", "00.00"))
        return (1e-4, -0.1) if baseline >= "04.00" else (1e-4, 0.0)

    def select_scene(self, items: list[Any], aoi: AOI, grid: AnalysisGrid, when: date,
                     **_: Any) -> Observation:
        k = self.key_index
        # One candidate per acquisition date: overlapping MGRS tiles from the same overpass hold
        # the same pixels over the AOI, so keep the tile with the lowest tile-level cloud cover.
        by_date: dict[date, Any] = {}
        for it in items:
            d = parse_dt(it).date()
            if d not in by_date or (it.properties.get("eo:cloud_cover", 100)
                                    < by_date[d].properties.get("eo:cloud_cover", 100)):
                by_date[d] = it
        # Closest in time first.
        items = sorted(by_date.values(), key=lambda it: abs((parse_dt(it).date() - when).days))[: self.max_candidates]
        best: tuple[float, Any, np.ndarray] | None = None
        tried: list[dict[str, Any]] = []
        for raw_item in items:
            item = self._sign(raw_item)
            try:
                scl = read_to_grid(item.assets[SCL_KEY[k]].href, grid, Resampling.nearest)
            except Exception as exc:  # noqa: BLE001
                tried.append({"scene_id": item.id, "error": f"{type(exc).__name__}"})
                continue
            clear = grid.mask & np.isin(np.nan_to_num(scl, nan=0).astype(int), SCL_CLEAR)
            frac = float(clear.sum()) / max(grid.n_aoi_pixels, 1)
            tried.append({"scene_id": item.id, "date": parse_dt(item).date().isoformat(),
                          "aoi_clear_fraction": round(frac, 3)})
            if best is None or frac > best[0]:
                best = (frac, item, clear)
            if frac >= self.min_clear_fraction:
                return self._read_scene(item, grid, when, clear, frac, tried)

        if best is None:
            return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED,
                               f"SCL unreadable for all {len(items)} candidates via {self.source_api}",
                               meta={"candidates_evaluated": tried})
        return Observation(
            self.sensor, when, ReasonCode.CLOUD_OCCLUDED,
            f"best AOI clear fraction {best[0]:.2f} ({best[1].id}) < required {self.min_clear_fraction:.2f} "
            f"across {len(tried)} scenes within ±{self.window_days} d",
            meta={"candidates_evaluated": tried, "best_clear_fraction": round(best[0], 4)},
        )

    def _read_scene(self, item: Any, grid: AnalysisGrid, when: date, clear: np.ndarray,
                    frac: float, tried: list[dict[str, Any]]) -> Observation:
        k = self.key_index
        bands: dict[str, np.ndarray] = {}
        try:
            for name, keys in S2_BANDS.items():
                scale, offset = self._scale_offset(item, keys[k])
                bands[name] = read_to_grid(item.assets[keys[k]].href, grid, Resampling.bilinear,
                                           scale, offset)
        except Exception as exc:  # noqa: BLE001
            return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED,
                               f"{item.id}: {type(exc).__name__}: {exc}")
        valid = clear.copy()
        for arr in bands.values():
            valid &= np.isfinite(arr)
        if not valid.any():
            return Observation(self.sensor, when, ReasonCode.AOI_NO_VALID_PIXELS, item.id)
        return Observation(
            self.sensor, when, scene_id=item.id, acquired=parse_dt(item), source_api=self.source_api,
            bands=bands, valid_mask=valid, clear_fraction=float(valid.sum()) / grid.n_aoi_pixels,
            meta={
                "tile_cloud_cover_pct": round(float(item.properties.get("eo:cloud_cover", -1)), 2),
                "processing_baseline": str(item.properties.get("s2:processing_baseline", "UNKNOWN")),
                "aoi_pixels": grid.n_aoi_pixels,
                "valid_pixels": int(valid.sum()),
                "cloud_or_invalid_pixels": int(grid.n_aoi_pixels - valid.sum()),
                "candidates_evaluated": tried,
            },
        )


class EarthSearchS2Ingestor(_S2Base):
    stac_url = "https://earth-search.aws.element84.com/v1"
    source_api = "element84-earth-search-v1"
    key_index = 0


class PlanetaryComputerS2Ingestor(_S2Base):
    stac_url = "https://planetarycomputer.microsoft.com/api/stac/v1"
    source_api = "microsoft-planetary-computer"
    key_index = 1

    def _sign(self, item: Any) -> Any:
        return planetary_computer.sign(item)


class FallbackS2Ingestor:
    """Try Earth Search; fall back to Planetary Computer only on API/read failures.

    A genuine CLOUD_OCCLUDED or NO_SCENE result is final (the same ESA data sits behind both
    APIs, so retrying would only duplicate work)."""

    RETRYABLE = {ReasonCode.STAC_API_UNAVAILABLE, ReasonCode.ASSET_READ_FAILED}

    def __init__(self, **kwargs: Any) -> None:
        self.chain = [EarthSearchS2Ingestor(**kwargs), PlanetaryComputerS2Ingestor(**kwargs)]

    def observe(self, aoi: AOI, grid: AnalysisGrid, when: date) -> Observation:
        attempts = []
        obs: Observation | None = None
        for ing in self.chain:
            obs = ing.observe(aoi, grid, when)
            attempts.append({"source_api": ing.source_api,
                             "result": "OK" if obs.ok else obs.reason.value})
            if obs.ok or obs.reason not in self.RETRYABLE:
                break
        assert obs is not None
        obs.meta["api_attempts"] = attempts
        return obs
