"""Sentinel-2 L2A optical ingestion: Element84 Earth Search (primary) -> Planetary Computer (fallback).

Scene selection is AOI-aware: tile-level `eo:cloud_cover` is only a coarse pre-filter
(monsoon tiles are often 90%+ cloudy while a small parcel is clear). For each candidate the
SCL band is read over the AOI and the closest-in-time scene with >= `min_clear_fraction` clear
AOI pixels wins. If none qualifies the observation is NOT_MEASURED / CLOUD_OCCLUDED, with the
best clear fraction found recorded in the detail.

The +1000 offset that ESA adds from processing version 04.00 must be removed exactly once. Agriculture uses Mining's rule
(`core/models/mining/radiometry.py`), so both apps decide it the same way: Earth Search's label is trusted only when it
says the offset was removed; otherwise the file's darkest blue values decide, and if they can't, the image is skipped,
never guessed. Images whose visible bands are impossibly at or below zero are skipped too. How it was decided is
recorded in the evidence (`radiometry`). See docs/agri/TASKS.md.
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
from core.models.mining.radiometry import (MAX_IMPOSSIBLE_PCT, Radiometry, UnusableImage, find_radiometry,
                                           impossible_pct)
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
    catalog: str  # how radiometry.find_radiometry names the catalogue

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

    def find_item(self, scene_id: str) -> Any | None:
        return next(self._client().search(collections=[self.collection], ids=[scene_id], max_items=1).items(), None)

    def _radiometry(self, item: Any) -> Radiometry:
        """How to turn this image's file values into reflectance. Raises UnusableImage if that can't be known."""
        blue = item.assets[S2_BANDS["B02"][self.key_index]].href
        return find_radiometry(item.properties, self.catalog, blue)

    def select_scene(self, items: list[Any], aoi: AOI, grid: AnalysisGrid, when: date,
                     chosen: bool = False, **_: Any) -> Observation:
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
        skipped: list[str] = []  # clear enough, but their values couldn't be trusted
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
                obs = self._read_scene(item, grid, when, clear, scl, tried)
                if isinstance(obs, Observation):
                    return obs
                tried[-1]["skipped"] = obs
                skipped.append(f"{item.id}: {obs}")

        if skipped:
            return Observation(
                self.sensor, when, ReasonCode.RADIOMETRY_UNVERIFIED,
                f"{len(skipped)} clear scene(s) skipped because their reflectance couldn't be trusted: "
                + "; ".join(skipped),
                meta={"candidates_evaluated": tried},
            )
        if best is None:
            return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED,
                               f"SCL unreadable for all {len(items)} candidates via {self.source_api}",
                               meta={"candidates_evaluated": tried})
        if chosen:
            return Observation(
                self.sensor, when, ReasonCode.CLOUD_OCCLUDED,
                f"the chosen image {best[1].id} shows {best[0]:.0%} of the parcel clearly, below the "
                f"{self.min_clear_fraction:.0%} required; no other image was used, because this one was chosen",
                meta={"candidates_evaluated": tried, "best_clear_fraction": round(best[0], 4)},
            )
        return Observation(
            self.sensor, when, ReasonCode.CLOUD_OCCLUDED,
            f"best AOI clear fraction {best[0]:.2f} ({best[1].id}) < required {self.min_clear_fraction:.2f} "
            f"across {len(tried)} scenes within ±{self.window_days} d",
            meta={"candidates_evaluated": tried, "best_clear_fraction": round(best[0], 4)},
        )

    def _read_scene(self, item: Any, grid: AnalysisGrid, when: date, clear: np.ndarray,
                    scl: np.ndarray, tried: list[dict[str, Any]]) -> Observation | str:
        """The scene's bands as reflectance, or why its values can't be trusted (so another scene is tried)."""
        k = self.key_index
        bands: dict[str, np.ndarray] = {}
        try:
            radiometry = self._radiometry(item)
        except UnusableImage as exc:
            return str(exc)
        except Exception as exc:  # noqa: BLE001
            return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED,
                               f"{item.id}: offset check failed: {type(exc).__name__}: {exc}")
        try:
            for name, keys in S2_BANDS.items():
                bands[name] = read_to_grid(item.assets[keys[k]].href, grid, Resampling.bilinear,
                                           radiometry.scale, radiometry.offset)
        except Exception as exc:  # noqa: BLE001
            return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED,
                               f"{item.id}: {type(exc).__name__}: {exc}")
        # Before anything limits reflectance to 0 and above, which would hide an offset removed twice.
        impossible = impossible_pct({"blue": bands["B02"], "green": bands["B03"], "red": bands["B04"]},
                                    np.nan_to_num(scl, nan=0).astype(int), grid.mask)
        if impossible is not None and impossible > MAX_IMPOSSIBLE_PCT:
            return (f"{impossible}% of its clear land pixels are at or below zero in a visible band "
                    f"(limit {MAX_IMPOSSIBLE_PCT}%), so its offset was probably removed twice")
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
                "radiometry": radiometry_evidence(radiometry, impossible),
            },
        )


def radiometry_evidence(radiometry: Radiometry, impossible: float | None) -> dict[str, Any]:
    """How the offset was decided, for the sealed evidence. No silent nulls: anything unknown says so."""
    label = radiometry.label
    out: dict[str, Any] = {
        "scale": radiometry.scale,
        "offset": radiometry.offset,
        "decided_by": radiometry.decided_by,
        "catalogue_label": "missing" if label is None else label,
        "impossible_reflectance_pct": impossible if impossible is not None else "TOO_FEW_LAND_PIXELS_TO_CHECK",
        "impossible_reflectance_limit_pct": MAX_IMPOSSIBLE_PCT,
    }
    if radiometry.dark_value is not None:
        out["darkest_blue_p1"] = radiometry.dark_value
    return out


class EarthSearchS2Ingestor(_S2Base):
    stac_url = "https://earth-search.aws.element84.com/v1"
    source_api = "element84-earth-search-v1"
    key_index = 0
    catalog = "earth-search"


class PlanetaryComputerS2Ingestor(_S2Base):
    stac_url = "https://planetarycomputer.microsoft.com/api/stac/v1"
    source_api = "microsoft-planetary-computer"
    key_index = 1
    catalog = "planetary-computer"

    def _sign(self, item: Any) -> Any:
        return planetary_computer.sign(item)


def chosen_s2_ingestor(**kwargs: Any) -> PlanetaryComputerS2Ingestor:
    """Reads an image chosen in Explore. Explore lists Microsoft's catalogue, whose image IDs differ from Earth
    Search's, so the chosen image is read from Microsoft's copy, and its processing version decides the offset."""
    return PlanetaryComputerS2Ingestor(**kwargs)


class FallbackS2Ingestor:
    """Try Earth Search; fall back to Planetary Computer on API/read failures, or when Earth Search's
    clear scenes were skipped because their offset couldn't be trusted (Microsoft's files always keep it,
    so its processing version decides it).

    A genuine CLOUD_OCCLUDED or NO_SCENE result is final (the same ESA data sits behind both
    APIs, so retrying would only duplicate work)."""

    RETRYABLE = {ReasonCode.STAC_API_UNAVAILABLE, ReasonCode.ASSET_READ_FAILED, ReasonCode.RADIOMETRY_UNVERIFIED}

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
