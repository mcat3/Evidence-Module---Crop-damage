"""Crops Sentinel-2 images to an area's outline on this machine, reading only the parts of the file it needs.

Image links carry temporary access keys, and error messages can include the link. Callers must only log an error's type.
"""
from __future__ import annotations

import io
from threading import BoundedSemaphore
from urllib.parse import urlsplit

import numpy as np
import planetary_computer
import rasterio
from affine import Affine
from PIL import Image
from pystac import Item
from pystac_client import Client
from rasterio.enums import Resampling
from rasterio.features import geometry_mask
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT
from rasterio.warp import calculate_default_transform, transform_bounds, transform_geom
from shapely.geometry import shape

WGS84, MAP_CRS = "EPSG:4326", "EPSG:3857"
COLLECTION, ASSET = "sentinel-2-l2a", "visual"
IMAGE_HOST = ".blob.core.windows.net"
TIMEOUT_S = 30
GDAL_OPTIONS = {
    "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR",  # don't look for other files beside the image
    "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif",
    "GDAL_HTTP_MULTIRANGE": "YES",
    "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES": "YES",
    "GDAL_HTTP_CONNECTTIMEOUT": "10",
    "GDAL_HTTP_TIMEOUT": "30",
    "GDAL_HTTP_MAX_RETRY": "1",
    "GDAL_CACHEMAX": 128 * 1024 * 1024,  # rasterio needs this as a number of bytes
}

# In a test, four very large crops at once took the API to about 550 MB. Any more wait, so they can't use up Docker's memory.
AT_ONCE = 4
slots = BoundedSemaphore(AT_ONCE)


class ImageNotFound(Exception):
    """The catalogue doesn't have this image."""


class NoData(Exception):
    """The image has nothing inside the area."""


def check_link(link: str) -> str:
    """Only files in Microsoft's image storage are ever opened with a temporary access key."""
    parts = urlsplit(link)
    if parts.scheme != "https" or not (parts.hostname or "").endswith(IMAGE_HOST):
        raise ValueError("unexpected image address")
    return link


def find_item(catalogue_url: str, image_id: str) -> Item:
    """A Sentinel-2 image's catalogue entry. Tests replace this."""
    client = Client.open(catalogue_url, timeout=TIMEOUT_S)
    item = next(client.search(collections=[COLLECTION], ids=[image_id], max_items=1).items(), None)
    if item is None:
        raise ImageNotFound
    return item


def find_file(catalogue_url: str, image_id: str) -> str:
    """The link to the image's ready-made true-colour file. Tests replace this."""
    return planetary_computer.sign(check_link(find_item(catalogue_url, image_id).assets[ASSET].href))


def best_overview(src: rasterio.DatasetReader, pixel_size: float) -> int | None:
    """Which of the file's smaller copies to read, or None for full size. Its pixels are never larger than the crop's.

    `pixel_size` is in map units. Without this, a large area would read the full-size image just to shrink it.
    """
    transform, _, _ = calculate_default_transform(src.crs, MAP_CRS, src.width, src.height, *src.bounds)
    usable = [level for level, factor in enumerate(src.overviews(1)) if factor * transform.a <= pixel_size]
    return usable[-1] if usable else None


def read_area(link: str, geometry: dict, width: int, height: int, bands: list[int]) -> np.ndarray:
    """Some of a file's bands over the area's bounding box, in the map's projection. Gaps are 0."""
    transform = map_transform(geometry, width, height)
    with rasterio.Env(**GDAL_OPTIONS):
        with rasterio.open(link) as src:
            level = best_overview(src, transform.a)
        options = {} if level is None else {"overview_level": level}
        with rasterio.open(link, **options) as src, WarpedVRT(
                src, crs=MAP_CRS, transform=transform, width=width, height=height, src_nodata=0, nodata=0,
                resampling=Resampling.nearest) as warped:
            return warped.read(bands)


def read_overview(link: str) -> np.ndarray:
    """The file's first band, using its smallest copy of the whole image."""
    with rasterio.Env(**GDAL_OPTIONS), rasterio.open(link) as src:
        factor = max(src.overviews(1), default=1)
        return src.read(1, out_shape=(-(-src.height // factor), -(-src.width // factor)))


def map_transform(geometry: dict, width: int, height: int) -> Affine:
    return from_bounds(*transform_bounds(WGS84, MAP_CRS, *shape(geometry).bounds), width, height)


def inside(geometry: dict, width: int, height: int) -> np.ndarray:
    """Which pixels are inside the area's outline."""
    outline = transform_geom(WGS84, MAP_CRS, geometry)
    return geometry_mask([outline], (height, width), map_transform(geometry, width, height), invert=True)


def to_png(colours: np.ndarray, visible: np.ndarray) -> bytes:
    """A PNG of red, green and blue. Hidden pixels are blanked too, so nothing outside the outline is left in the file."""
    alpha = np.full(visible.shape, 255, colours.dtype)
    pixels = np.where(visible, np.stack([*colours, alpha]), 0)
    out = io.BytesIO()
    Image.fromarray(np.moveaxis(pixels, 0, -1).astype("uint8")).save(out, "PNG")
    return out.getvalue()


def crop_file(link: str, geometry: dict, width: int, height: int) -> bytes:
    """A PNG of the file inside the area, in the map's projection. Gaps and anything outside the outline are transparent."""
    colours = read_area(link, geometry, width, height, [1, 2, 3])
    visible = inside(geometry, width, height) & (colours > 0).any(axis=0)
    if not visible.any():
        raise NoData
    return to_png(colours, visible)


def crop_sentinel2(catalogue_url: str, image_id: str, geometry: dict, width: int, height: int) -> bytes:
    with slots:
        return crop_file(find_file(catalogue_url, image_id), geometry, width, height)
