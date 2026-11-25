"""Area-of-interest handling: GeoJSON parsing, UTM analysis grid, pixel mask.

All rasters (Sentinel-2 at 10/20 m, Sentinel-1 RTC at 10 m) are warped onto ONE fixed
10 m UTM grid derived from the AOI, so baseline and target pixels align exactly and
per-pixel deltas are meaningful.
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from affine import Affine
from pyproj import CRS, Transformer
from rasterio.features import geometry_mask
from shapely.geometry import box, mapping, shape
from shapely.geometry.base import BaseGeometry
from shapely.geometry.polygon import orient
import shapely

PIXEL_SIZE_M = 10.0


def _reproject(geom: BaseGeometry, transformer: Transformer) -> BaseGeometry:
    def fn(xy: np.ndarray) -> np.ndarray:
        return np.column_stack(transformer.transform(xy[:, 0], xy[:, 1]))
    return shapely.transform(geom, fn)


@dataclass(frozen=True)
class AnalysisGrid:
    crs: CRS
    transform: Affine
    width: int
    height: int
    mask: np.ndarray  # True = pixel centre inside AOI

    @property
    def n_aoi_pixels(self) -> int:
        return int(self.mask.sum())


@dataclass(frozen=True)
class AOI:
    geom_wgs84: BaseGeometry
    label: str = "aoi"

    @classmethod
    def from_geojson(cls, gj: dict[str, Any] | str | Path, label: str = "aoi") -> "AOI":
        if isinstance(gj, (str, Path)):
            gj = json.loads(Path(gj).read_text())
        if gj.get("type") == "FeatureCollection":
            gj = gj["features"][0]
        if gj.get("type") == "Feature":
            label = gj.get("properties", {}).get("name", label)
            gj = gj["geometry"]
        geom = shape(gj)
        if geom.geom_type not in ("Polygon", "MultiPolygon"):
            raise ValueError(f"AOI must be a Polygon/MultiPolygon, got {geom.geom_type}")
        if not geom.is_valid:
            raise ValueError("AOI geometry is invalid (self-intersecting or malformed)")
        return cls(orient(geom, sign=1.0) if geom.geom_type == "Polygon" else geom, label)

    @classmethod
    def square_around(cls, lat: float, lon: float, side_m: float, label: str) -> "AOI":
        """Square AOI of `side_m` metres centred on a point (built in UTM, returned in WGS84)."""
        utm = utm_crs_for(lon, lat)
        fwd = Transformer.from_crs(4326, utm, always_xy=True)
        inv = Transformer.from_crs(utm, 4326, always_xy=True)
        x, y = fwd.transform(lon, lat)
        h = side_m / 2
        sq = _reproject(box(x - h, y - h, x + h, y + h), inv)
        return cls(orient(sq, sign=1.0), label)

    @property
    def centroid(self) -> tuple[float, float]:
        c = self.geom_wgs84.centroid
        return c.y, c.x  # lat, lon

    @property
    def utm_crs(self) -> CRS:
        lat, lon = self.centroid
        return utm_crs_for(lon, lat)

    def geom_in(self, crs: CRS) -> BaseGeometry:
        t = Transformer.from_crs(4326, crs, always_xy=True)
        return _reproject(self.geom_wgs84, t)

    @property
    def area_ha(self) -> float:
        return self.geom_in(self.utm_crs).area / 10_000

    def analysis_grid(self, pixel_size: float = PIXEL_SIZE_M) -> AnalysisGrid:
        crs = self.utm_crs
        g = self.geom_in(crs)
        minx, miny, maxx, maxy = g.bounds
        minx = math.floor(minx / pixel_size) * pixel_size
        miny = math.floor(miny / pixel_size) * pixel_size
        maxx = math.ceil(maxx / pixel_size) * pixel_size
        maxy = math.ceil(maxy / pixel_size) * pixel_size
        width = int(round((maxx - minx) / pixel_size))
        height = int(round((maxy - miny) / pixel_size))
        transform = Affine(pixel_size, 0, minx, 0, -pixel_size, maxy)
        mask = geometry_mask([mapping(g)], out_shape=(height, width), transform=transform, invert=True)
        return AnalysisGrid(crs, transform, width, height, mask)

    def to_geojson(self) -> dict[str, Any]:
        return {"type": "Feature", "properties": {"name": self.label}, "geometry": mapping(self.geom_wgs84)}


def utm_crs_for(lon: float, lat: float) -> CRS:
    zone = int((lon + 180) // 6) + 1
    return CRS.from_epsg((32600 if lat >= 0 else 32700) + zone)
