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

from . import cropper, db, indices
from .explore import CATALOGUE_URL, CropRequest, ImageId, crop_key, crop_size

log = logging.getLogger("terraproof.visualize")
router = APIRouter(prefix="/api/visualize", tags=["visualize"])

# Where analyses' images usually come from (Earth Search). These files are public and need no key.
PUBLIC_FILE = re.compile(r"(https://sentinel-cogs\.s3\.us-west-2\.amazonaws\.com/sentinel-s2-l2a-cogs/[A-Za-z0-9_/]+/)B02\.tif")
# From this version of ESA's processing, 1000 is added to every value in the file. Leaving it in makes every index wrong.
OFFSET_FROM = 4.0
SCALE, OFFSET = 1e-4, -0.1

PREVIEW_PX, PREVIEW_COLUMNS = 128, 8
# Very large images need about 150 MB each while they're calculated, so only two run at once.
_calculating = BoundedSemaphore(2)
MAX_CACHE_BYTES = 64 * 1024 * 1024

# Changes whenever an index or how it's drawn does, so browsers never show an old image beside a new scale.
VERSION = hashlib.sha256(json.dumps([1, *map(indices.summary, indices.INDICES)]).encode()).hexdigest()[:12]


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
    return Scene(image_id, files, OFFSET if version >= OFFSET_FROM else 0.0, signed=True)


@lru_cache(maxsize=256)
def offset_removed(link: str) -> bool:
    """Whether a file labelled as having the offset has already had it removed.

    With the offset, even dark water is about 1000. So if 1% of the whole image is far below that, it must be gone. Earth
    Search labels some files wrongly (S2C_44QQL_20241210_1_L2A, for example), and removing it twice makes most bands 0.
    """
    with cropper.slots:
        blue = cropper.read_overview(link)
    blue = blue[blue > 0]
    return blue.size > 0 and bool(np.percentile(blue, 1) < 800)


def analysis_scene(scene: dict) -> Scene:
    """An analysis's image. Analyses only list the bands they used, but the others are in the same folder.

    Most of these files have had the offset removed already. The analysis recorded what its catalogue said, so a recorded
    offset is checked against the file before it's used.
    """
    if scene["catalog"] == "planetary-computer":
        return catalogue_scene(scene["scene_id"])
    found = PUBLIC_FILE.fullmatch(scene["assets"]["B02"])
    if not found:
        raise ValueError("unexpected image address")
    offset = float(scene["reflectance_offset"])
    if offset and offset_removed(found[0]):
        offset = 0.0
    return Scene(scene["scene_id"], {band: f"{found[1]}{band}.tif" for band in indices.BANDS}, offset, signed=False)


def read_band(link: str, geometry: dict, width: int, height: int) -> np.ndarray:
    """One band's file values. Tests replace this."""
    with cropper.slots:
        return cropper.read_area(link, geometry, width, height, [1])[0]


def read_reflectance(scene: Scene, geometry: dict, width: int, height: int, bands: list[str]) -> tuple[indices.Reflectance, np.ndarray]:
    """Each band's reflectance, and which pixels are inside the outline and have data in all of them."""
    area = crop_key("sentinel-2", scene.id, geometry)

    def read(band: str) -> np.ndarray:
        link = scene.files[band]
        return _cache.get((area, scene.signed, width, height, band), lambda: read_band(
            planetary_computer.sign(link) if scene.signed else link, geometry, width, height))

    with ThreadPoolExecutor(cropper.AT_ONCE) as pool:
        files = dict(zip(bands, pool.map(read, bands)))
    visible = cropper.inside(geometry, width, height)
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


def draw_previews(scene: Scene, geometry: dict) -> bytes:
    """One small picture of every index, in order, in rows of PREVIEW_COLUMNS. One PNG is much faster than one each."""
    width, height = crop_size("sentinel-2", geometry)
    shrink = PREVIEW_PX / max(width, height)
    width, height = max(1, round(width * shrink)), max(1, round(height * shrink))
    rows = -(-len(indices.INDICES) // PREVIEW_COLUMNS)
    colours = np.zeros((3, rows * PREVIEW_PX, PREVIEW_COLUMNS * PREVIEW_PX), "uint8")
    shown = np.zeros(colours.shape[1:], bool)
    with _calculating:
        reflectance, visible = read_reflectance(scene, geometry, width, height, list(indices.BANDS))
        for number, index in enumerate(indices.INDICES):
            result = indices.values(index, reflectance)
            row, column = divmod(number, PREVIEW_COLUMNS)
            top, left = row * PREVIEW_PX + (PREVIEW_PX - height) // 2, column * PREVIEW_PX + (PREVIEW_PX - width) // 2
            place = np.s_[top:top + height, left:left + width]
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
