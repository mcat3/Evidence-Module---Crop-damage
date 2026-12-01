"""Draws spectral indices (indices.py) for a saved AOI's Sentinel-2 images, and for an analysis's two dates.

They're calculated on this machine from the original bands, reading only the parts of each file that are needed. Nothing is
stored, and a saved analysis and its sealed evidence are never changed. Clients choose a saved AOI or analysis, never an
address or an outline: both come from the database.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import uuid
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from threading import BoundedSemaphore, Lock
from typing import Literal

import numpy as np
import planetary_computer
from fastapi import APIRouter, HTTPException, Response
from pydantic import ValidationError
from rasterio.warp import transform_bounds
from shapely.geometry import box, mapping, shape

from core.models.mining import radiometry

from . import cropper, db, indices
from .explore import CATALOGUE_URL, CropRequest, ImageId, crop_key, crop_size

log = logging.getLogger("terraproof.visualize")
router = APIRouter(prefix="/api/visualize", tags=["visualize"])

# Where analyses' images usually come from (Earth Search). These files are public and need no key.
PUBLIC_FILE = re.compile(r"(https://sentinel-cogs\.s3\.us-west-2\.amazonaws\.com/sentinel-s2-l2a-cogs/[A-Za-z0-9_/]+/)B02\.tif")
SCALE = radiometry.SCALE

PREVIEW_PX, PREVIEW_COLUMNS = 128, 8
# Very large images need about 150 MB each while they're calculated, so only two run at once.
_calculating = BoundedSemaphore(2)
MAX_CACHE_BYTES = 64 * 1024 * 1024

# Changes whenever an index or how it's drawn does, so browsers never show an old image beside a new scale.
VERSION = hashlib.sha256(json.dumps([2, *map(indices.summary, indices.INDICES)]).encode()).hexdigest()[:12]


@dataclass(frozen=True)
class Scene:
    """A Sentinel-2 image's band files. Reflectance is `file value * SCALE + offset`."""
    id: str
    files: dict[str, str]
    offset: float
    signed: bool
    """Whether the links need a temporary access key."""


class BandCache:
    """Recently read bands, up to a total size, so trying several indices doesn't download the same ones again."""

    def __init__(self, limit: int):
        self.limit, self.size = limit, 0
        self.bands: OrderedDict[tuple, np.ndarray] = OrderedDict()
        self.lock = Lock()
        self.reading = [Lock() for _ in range(64)]

    def get(self, key: tuple, read) -> np.ndarray:
        with self.reading[hash(key) % len(self.reading)]:  # two requests for the same band only read it once
            with self.lock:
                if key in self.bands:
                    self.bands.move_to_end(key)
                    return self.bands[key]
            band = read()
            with self.lock:
                self.bands[key] = band
                self.size += band.nbytes
                while self.size > self.limit:
                    self.size -= self.bands.popitem(last=False)[1].nbytes
            return band


_cache = BandCache(MAX_CACHE_BYTES)


@lru_cache(maxsize=256)
def catalogue_scene(image_id: str) -> Scene:
    """An image from Microsoft's catalogue. Its links are signed when they're used, because keys expire."""
    item = cropper.find_item(CATALOGUE_URL, image_id)
    files = {band: cropper.check_link(item.assets[band].href) for band in indices.BANDS}
    version = float(item.properties["s2:processing_baseline"])  # without this the offset isn't known, so fail
    return Scene(image_id, files, radiometry.OFFSET if version >= radiometry.OFFSET_FROM else 0.0, signed=True)


@lru_cache(maxsize=256)
def offset_removed(link: str) -> bool:
    """Whether a file's dark values prove that its offset has been removed. False means it isn't clear (see radiometry.py)."""
    with cropper.slots:
        return radiometry.dark_value(radiometry.read_overview(link)) < radiometry.REMOVED_BELOW


def analysis_scene(scene: dict) -> Scene:
    """An analysis's image. Analyses only list the bands they used, but the others are in the same folder.

    Analyses made before 2026-11-30 recorded an offset by trusting Earth Search's label, which can be wrong. One is only
    ignored if the file proves it has already been removed. Otherwise the offset isn't known, and nothing is drawn.
    """
    if scene["catalog"] == "planetary-computer":
        return catalogue_scene(scene["scene_id"])
    found = PUBLIC_FILE.fullmatch(scene["assets"]["B02"])
    if not found:
        raise ValueError("unexpected image address")
    offset = float(scene["reflectance_offset"])
    if offset:
        if not offset_removed(found[0]):
            raise radiometry.UnusableImage
        offset = 0.0
    return Scene(scene["scene_id"], {band: f"{found[1]}{band}.tif" for band in indices.BANDS}, offset, signed=False)


def read_band(link: str, geometry: dict, width: int, height: int) -> np.ndarray:
    """One band's file values. Tests replace this."""
    with cropper.slots:
        return cropper.read_area(link, geometry, width, height, [1])[0]


def read_reflectance(scene: Scene, geometry: dict, width: int, height: int, bands: list[str],
                     frame: dict | None = None) -> tuple[indices.Reflectance, np.ndarray]:
    """Each band's reflectance, and which pixels are inside the outline and have data in all of them. They cover the
    outline's bounding box, or the frame's if there is one."""
    covered = frame or geometry
    area = crop_key("sentinel-2", scene.id, covered)

    def read(band: str) -> np.ndarray:
        link = scene.files[band]
        return _cache.get((area, scene.signed, width, height, band), lambda: read_band(
            planetary_computer.sign(link) if scene.signed else link, covered, width, height))

    with ThreadPoolExecutor(cropper.AT_ONCE) as pool:
        files = dict(zip(bands, pool.map(read, bands)))
    visible = cropper.inside(geometry, width, height, frame)
    for pixels in files.values():
        visible &= pixels > 0
    if not visible.any():
        raise cropper.NoData
    # The same limits as the analysis (core/models/mining/ingestion.py). Very dark pixels can be just below 0.
    return {band: np.clip(pixels.astype("float32") * SCALE + scene.offset, 0, 1.5) for band, pixels in files.items()}, visible


def draw(index: indices.Index, scene: Scene, geometry: dict) -> bytes:
    """A PNG of the index inside the area. Anywhere it can't be calculated is transparent."""
    width, height = crop_size("sentinel-2", geometry)
    with _calculating:
        reflectance, visible = read_reflectance(scene, geometry, width, height, index.bands)
        result = indices.values(index, reflectance)
        visible &= ~np.isnan(result)
        if not visible.any():
            raise cropper.NoData
        return cropper.to_png(indices.colour(index, result), visible)


def preview_start(visible: np.ndarray) -> float:
    """Where along the image's longer side to take a square as big as its shorter side: 0 is one end and 1 is the other.

    It's the square nearest the middle that shows nearly as much as any other, because the middle of a curved or L-shaped
    area can be empty, and so can part of an image.
    """
    height, width = visible.shape
    side = min(height, width)
    totals = np.concatenate([[0], np.cumsum(visible.sum(axis=0 if width >= height else 1))])
    shown = totals[side:] - totals[:-side]
    last = len(shown) - 1
    starts = np.flatnonzero(shown >= 0.98 * shown.max())
    return float(starts[np.argmin(np.abs(starts - last / 2))]) / last if last else 0.5


def preview_frame(geometry: dict, visible: np.ndarray) -> dict:
    """The square part of the area that previews show. `visible` is a small image of what can be shown in all of it."""
    start = preview_start(visible)
    left, bottom, right, top = transform_bounds(cropper.WGS84, cropper.MAP_CRS, *shape(geometry).bounds)
    side = min(right - left, top - bottom)
    if right - left > top - bottom:
        left += start * (right - left - side)
    else:
        top -= start * (top - bottom - side)  # rows start at the top
    return mapping(box(*transform_bounds(cropper.MAP_CRS, cropper.WGS84, left, top - side, left + side, top)))


def read_preview(scene: Scene, geometry: dict) -> tuple[indices.Reflectance, np.ndarray]:
    """What previews show. Only that part is read, because reading all of a long area takes several times as long."""
    def read(frame: dict) -> tuple[indices.Reflectance, np.ndarray]:
        return read_reflectance(scene, geometry, PREVIEW_PX, PREVIEW_PX, list(indices.BANDS), frame)

    width, height = crop_size("sentinel-2", geometry)
    shrink = PREVIEW_PX / max(width, height)
    width, height = max(1, round(width * shrink)), max(1, round(height * shrink))
    frame = preview_frame(geometry, cropper.inside(geometry, width, height))
    found = None
    try:
        found = read(frame)
        if found[1].sum() >= 0.9 * cropper.inside(geometry, PREVIEW_PX, PREVIEW_PX, frame).sum():
            return found
    except cropper.NoData:
        pass
    # Some of the image is missing there, so one small read finds where it isn't.
    better = preview_frame(geometry, read_reflectance(scene, geometry, width, height, ["B01"])[1])
    if found and better == frame:
        return found
    return read(better)


def draw_previews(scene: Scene, geometry: dict) -> bytes:
    """One small picture of every index, in order, in rows of PREVIEW_COLUMNS. One PNG is much faster than one each.

    Each fills its square without being stretched, so only part of a long area is shown. All of them show the same part.
    """
    rows = -(-len(indices.INDICES) // PREVIEW_COLUMNS)
    colours = np.zeros((3, rows * PREVIEW_PX, PREVIEW_COLUMNS * PREVIEW_PX), "uint8")
    shown = np.zeros(colours.shape[1:], bool)
    with _calculating:
        reflectance, visible = read_preview(scene, geometry)
        for number, index in enumerate(indices.INDICES):
            result = indices.values(index, reflectance)
            row, column = divmod(number, PREVIEW_COLUMNS)
            top, left = row * PREVIEW_PX, column * PREVIEW_PX
            place = np.s_[top:top + PREVIEW_PX, left:left + PREVIEW_PX]
            colours[:, *place] = indices.colour(index, result)
            shown[place] = visible & ~np.isnan(result)
    return cropper.to_png(colours, shown)


# ---------------------------------------------------------------- routes

def _area(geometry: dict | None) -> dict:
    try:
        return CropRequest(satellite="sentinel-2", id="area", geometry=geometry or {}).geometry
    except ValidationError as exc:
        raise HTTPException(422, "Indices can't be shown for this AOI: "
                                 + exc.errors()[0]["msg"].removeprefix("Value error, ") + ".") from exc


def _reply(find_scene, geometry: dict | None, index_id: str) -> Response:
    """`index_id` can also be "previews"."""
    index = indices.BY_ID.get(index_id)
    if index is None and index_id != "previews":
        raise HTTPException(404, "index not found")
    area = _area(geometry)
    try:
        scene = find_scene()
        png = draw(index, scene, area) if index else draw_previews(scene, area)
    except cropper.ImageNotFound as exc:
        raise HTTPException(404, "This image is no longer in the catalogue.") from exc
    except radiometry.UnusableImage as exc:
        raise HTTPException(422, "This image's brightness offset isn't clear, so its indices could be wrong.") from exc
    except cropper.NoData as exc:
        raise HTTPException(422, "This image has nothing to show inside your AOI.") from exc
    except Exception as exc:
        # Only the type: the message can include a link with a temporary access key. `from None` keeps it out of the log too.
        log.warning("couldn't draw %s (%s)", index_id, type(exc).__name__)
        raise HTTPException(502, "The image's bands couldn't be read. Try again in a moment.") from None
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


@router.get("/indices")
def list_indices() -> dict:
    """Every index, in the order used by previews. Add `version` to image addresses, so browsers don't reuse old ones."""
    return {"version": VERSION, "preview_columns": PREVIEW_COLUMNS, "indices": [indices.summary(index) for index in indices.INDICES]}


@router.get("/areas/{area_id}/{image_id}/{index_id}")
def area_index(area_id: uuid.UUID, image_id: ImageId, index_id: str) -> Response:
    area = db.get_area(area_id)
    if area is None:
        raise HTTPException(404, "saved area not found")
    if {"satellite": "sentinel-2", "id": image_id} not in area["images"]:
        raise HTTPException(404, "This AOI doesn't have that Sentinel-2 image.")
    return _reply(lambda: catalogue_scene(image_id), area["geometry"], index_id)


@router.get("/jobs/{job_id}/{role}/{index_id}")
def job_index(job_id: uuid.UUID, role: Literal["baseline", "target"], index_id: str) -> Response:
    job = db.get_job(job_id)
    scene = ((job or {}).get("result") or {}).get("scenes", {}).get(role)
    if not scene:
        raise HTTPException(404, "This analysis doesn't have that image.")
    return _reply(lambda: analysis_scene(scene), job["aoi_geojson"], index_id)
