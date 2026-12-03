"""Sentinel-1 RTC SAR ingestion via Microsoft Planetary Computer (`sentinel-1-rtc`).

Assets `vv` / `vh` are radiometrically terrain-corrected gamma0 in LINEAR power. Parcel
statistics are averaged in linear space and converted to dB afterwards (averaging dB values
biases low). For change detection the baseline is restricted to the same relative orbit as the
target when possible, so look geometry is identical; a mismatch is recorded in provenance.
If no overpass exists in the window, the observation is NOT_MEASURED / NO_SAR_OVERPASS_IN_WINDOW.
"""
from __future__ import annotations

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


class PlanetaryComputerS1RtcIngestor(GEECompatibleStacIngestor):
    sensor = "sentinel-1"
    source_api = "microsoft-planetary-computer"
    stac_url = "https://planetarycomputer.microsoft.com/api/stac/v1"
    collection = "sentinel-1-rtc"

    def __init__(self, window_days: int = 12, min_valid_fraction: float = 0.8) -> None:
        super().__init__(window_days)
        self.min_valid_fraction = min_valid_fraction

    def filter_bounds_date(self, aoi: AOI, start: date, end: date) -> list[Any]:
        client = Client.open(self.stac_url)
        search = client.search(collections=[self.collection], intersects=mapping(aoi.geom_wgs84),
                               datetime=f"{start.isoformat()}/{end.isoformat()}", max_items=100)
        return list(search.items())

    def find_item(self, scene_id: str) -> Any | None:
        client = Client.open(self.stac_url)
        return next(client.search(collections=[self.collection], ids=[scene_id], max_items=1).items(), None)

    def select_scene(self, items: list[Any], aoi: AOI, grid: AnalysisGrid, when: date,
                     prefer_orbit: int | None = None, **_: Any) -> Observation:
        def rank(it: Any) -> tuple[int, int]:
            same = 0 if prefer_orbit is None or it.properties.get("sat:relative_orbit") == prefer_orbit else 1
            return same, abs((parse_dt(it).date() - when).days)

        last_err = None
        for raw in sorted(items, key=rank)[:4]:
            item = planetary_computer.sign(raw)
            try:
                vv = read_to_grid(item.assets["vv"].href, grid, Resampling.bilinear)
                vh = read_to_grid(item.assets["vh"].href, grid, Resampling.bilinear)
            except Exception as exc:  # noqa: BLE001
                last_err = f"{item.id}: {type(exc).__name__}: {exc}"
                continue
            valid = grid.mask & np.isfinite(vv) & np.isfinite(vh) & (vv > 0) & (vh > 0)
            frac = float(valid.sum()) / max(grid.n_aoi_pixels, 1)
            if frac < self.min_valid_fraction:
                last_err = f"{item.id}: only {frac:.2f} of AOI covered by valid SAR pixels"
                continue
            orbit = item.properties.get("sat:relative_orbit")
            return Observation(
                self.sensor, when, scene_id=item.id, acquired=parse_dt(item),
                source_api=self.source_api, bands={"vv": vv, "vh": vh}, valid_mask=valid,
                clear_fraction=frac,
                meta={
                    "relative_orbit": orbit,
                    "orbit_state": item.properties.get("sat:orbit_state", "UNKNOWN"),
                    "platform": item.properties.get("platform", "UNKNOWN"),
                    "orbit_matched_to_target": (prefer_orbit is None) or (orbit == prefer_orbit),
                    "valid_pixels": int(valid.sum()),
                },
            )
        return Observation(self.sensor, when, ReasonCode.ASSET_READ_FAILED if last_err
                           else ReasonCode.NO_SAR_OVERPASS_IN_WINDOW, last_err)


def linear_mean_db(obs: Observation, band: str) -> float:
    arr = obs.bands[band][obs.valid_mask]
    return float(10.0 * np.log10(np.mean(arr)))
