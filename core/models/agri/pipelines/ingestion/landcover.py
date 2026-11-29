"""AOI land-cover sanity check: ESA WorldCover 10 m (2021, v200) via Planetary Computer.

A crop-loss estimate is only meaningful over cropland. This check reports the AOI's class
mix and a per-pixel cropland mask. If cropland is below `MIN_CROPLAND_FRACTION`, the
parcel-level damage prediction is withheld as NOT_MEASURED / AOI_NOT_CROPLAND.
WorldCover cannot verify the *declared crop type* (e.g. soybean); that stays a declared
input and is disclosed as such.
"""
from __future__ import annotations

from typing import Any

import numpy as np
import planetary_computer
from pystac_client import Client
from rasterio.enums import Resampling
from shapely.geometry import mapping

from core.models.agri.common.aoi import AOI, AnalysisGrid
from core.models.agri.pipelines.ingestion.base import read_to_grid

WORLDCOVER_CLASSES = {
    10: "tree_cover", 20: "shrubland", 30: "grassland", 40: "cropland", 50: "built_up",
    60: "bare_sparse_vegetation", 70: "snow_ice", 80: "permanent_water", 90: "herbaceous_wetland",
    95: "mangroves", 100: "moss_lichen",
}
CROPLAND = 40
MIN_CROPLAND_FRACTION = 0.5


def landcover_check(aoi: AOI, grid: AnalysisGrid) -> tuple[dict[str, Any], np.ndarray | None]:
    try:
        cat = Client.open("https://planetarycomputer.microsoft.com/api/stac/v1")
        items = [i for i in cat.search(collections=["esa-worldcover"],
                                       intersects=mapping(aoi.geom_wgs84)).items() if "2021" in i.id]
        if not items:
            raise LookupError("no ESA WorldCover 2021 tile intersects AOI")
        lc = np.zeros((grid.height, grid.width), dtype="float32")
        for it in items:
            a = read_to_grid(planetary_computer.sign(it).assets["map"].href, grid, Resampling.nearest)
            lc = np.where((lc == 0) & np.isfinite(a), a, lc)
    except Exception as exc:  # noqa: BLE001
        return ({"status": "NOT_MEASURED", "value": None, "reason": "LANDCOVER_UNAVAILABLE",
                 "detail": f"{type(exc).__name__}: {exc}"}, None)

    vals = lc[grid.mask].astype(int)
    classes, counts = np.unique(vals, return_counts=True)
    hist = {WORLDCOVER_CLASSES.get(int(c), f"class_{int(c)}"): int(n) for c, n in zip(classes, counts)}
    frac = float((vals == CROPLAND).mean())
    return ({
        "status": "MEASURED",
        "source": "ESA WorldCover 10m 2021 v200 (Planetary Computer: esa-worldcover)",
        "tiles": [i.id for i in items],
        "cropland_fraction": round(frac, 4),
        "class_pixel_counts": hist,
        "min_cropland_fraction_required": MIN_CROPLAND_FRACTION,
        "is_cropland_aoi": frac >= MIN_CROPLAND_FRACTION,
        "crop_type_verification": "NOT_VERIFIED_DECLARED_BY_REQUESTER",
    }, (lc == CROPLAND) & grid.mask)
