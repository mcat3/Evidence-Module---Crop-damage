"""Explore for Agriculture: find Sentinel-2 and Sentinel-1 images over a parcel, crop them to its outline, save the
parcel with its images, and draw crop-health indices on them. An assessment can then read images chosen here instead
of searching near its dates (`chosen_scenes` in POST /api/v1/assess, checked by `check_chosen_scenes`).

GET    /api/v1/explore/satellites
POST   /api/v1/explore/search
POST   /api/v1/explore/images
POST   /api/v1/explore/crops/preview     the crop saving would store (stores nothing)
POST   /api/v1/explore/crops             crop and store
GET    /api/v1/explore/crops/{key}
GET    /api/v1/explore/areas             saved parcels, with the `aoi_key` their assessments are grouped by
POST   /api/v1/explore/areas             save (crops anything not cropped yet)
POST   /api/v1/explore/areas/{id}        save again
PATCH  /api/v1/explore/areas/{id}        rename
DELETE /api/v1/explore/areas/{id}
GET    /api/v1/explore/indices
GET    /api/v1/explore/areas/{id}/images/{satellite}/{image_id}/{index_id}   an index drawn over the parcel (PNG)

Searching, cropping and drawing reuse Mining's code (`backend/mining/app/`), which only calls Microsoft's public
services. Storage and the database are Agriculture's own, so this works while Mining is off. Only Sentinel-2 and
Sentinel-1 are offered, because they're the only satellites the assessment reads.

Every outline is snapped the way assessments snap theirs (`canonicalize_aoi`), so a saved parcel, its crops and the
assessments run on it share one outline: their crops have the same keys, and the parcels table groups them together.
"""
from __future__ import annotations

import hashlib
import json
import logging
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from typing import Annotated, Any, Literal

import numpy as np
import planetary_computer
from fastapi import APIRouter, HTTPException, Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, StringConstraints, ValidationError, field_validator, model_validator
from shapely.geometry import shape

from backend.db.session import connection
from backend.mining.app import cropper, indices, visualize
from backend.mining.app import explore as shared
from backend.services import storage
from backend.services.fingerprint import InvalidAOI, as_feature, canonicalize_aoi
from core.models.mining import radiometry

log = logging.getLogger("agriproof.explore")
router = APIRouter(prefix="/api/v1/explore", tags=["explore"])

Satellite = Literal["sentinel-2", "sentinel-1"]
SATELLITES: tuple[str, ...] = ("sentinel-2", "sentinel-1")
# The same limits as assessments (backend/services/dedup.py), so every saved parcel can be assessed.
MIN_AREA_HA, MAX_AREA_HA = 0.05, 500.0
# How far a chosen radar image may be from its date. The same as the pipeline's own search (sentinel1.py).
SAR_WINDOW_DAYS = 12


def outline(geometry: dict) -> dict:
    """The parcel's outline as assessments store it, as a Polygon. Raises InvalidAOI."""
    out = as_feature(canonicalize_aoi(geometry))["geometry"]
    if out["type"] != "Polygon":
        raise InvalidAOI("a parcel must be one polygon")
    return {"type": "Polygon", "coordinates": [[list(p) for p in ring] for ring in out["coordinates"]]}


def _outline_or_422(geometry: dict) -> dict:
    try:
        return outline(geometry)
    except InvalidAOI as exc:
        raise ValueError(str(exc)) from exc


# ---------------------------------------------------------------- requests

class ImageRef(shared.ImageRef):
    satellite: Satellite


class SearchRequest(shared.SearchRequest):
    satellite: Satellite


class CropRequest(shared.CropRequest):
    satellite: Satellite

    @model_validator(mode="after")
    def _snap(self):
        self.geometry = _outline_or_422(self.geometry)
        return self


class ImagesRequest(BaseModel):
    images: list[ImageRef] = Field(min_length=1, max_length=shared.MAX_IMAGES)
    geometry: dict[str, Any] | None = Field(default=None, description="Also look for each image's saved crop to this parcel")

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: dict | None) -> dict | None:
        area = v and shared.check_area(v)
        return _outline_or_422(area) if area and area["type"] == "Polygon" else None  # points have no crops


AreaName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class AreaRequest(shared.Filters):
    satellite: Satellite
    name: AreaName
    geometry: dict[str, Any] = Field(description="GeoJSON Polygon in WGS84")
    images: list[ImageRef] = Field(min_length=1, max_length=shared.MAX_IMAGES)

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: dict) -> dict:
        area = shared.check_area(v)
        if area["type"] != "Polygon":
            raise ValueError("a parcel must be a polygon, not a point")
        return _outline_or_422(area)


class RenameRequest(BaseModel):
    name: AreaName


# ---------------------------------------------------------------- searching and cropping

def _stored(action, *args):
    """Run a storage action, reporting problems without their details."""
    try:
        return action(*args)
    except Exception as exc:
        log.exception("crop storage failed")
        raise HTTPException(503, "Image storage isn't available. Try again in a moment.") from exc


@router.get("/satellites")
def list_satellites() -> list[dict]:
    return [s for s in shared.list_satellites() if s["id"] in SATELLITES]


@router.post("/search")
def search_images(req: SearchRequest) -> dict:
    return shared.search_images(req)


@router.post("/images")
def get_images(req: ImagesRequest) -> dict:
    """Images by ID, in the order given. Any the catalogue no longer has are listed in `missing`."""
    found: dict[tuple[str, str], dict] = {}
    for satellite in dict.fromkeys(ref.satellite for ref in req.images):
        ids = [ref.id for ref in req.images if ref.satellite == satellite]
        for item in shared._fetch(collections=[shared.SATELLITES[satellite]["collection"]], ids=ids, max_items=len(ids)):
            found[satellite, item["id"]] = shared.image_summary(satellite, item)
    keys = [(ref.satellite, ref.id) for ref in req.images]
    if req.geometry:
        for (satellite, image_id), image in found.items():
            key = shared.crop_key(satellite, image_id, req.geometry)
            image["crop"] = key if _stored(storage.has_crop, key) else None
    return {"images": [found[k] for k in keys if k in found], "missing": [k[1] for k in keys if k not in found]}


@router.post("/crops/preview")
def preview_crop(req: CropRequest) -> Response:
    """The crop that saving would store. This doesn't store anything."""
    png, cropped_by = shared.make_crop(req)
    return Response(png, media_type="image/png", headers={"X-Cropped-By": cropped_by})


@router.post("/crops")
def store_crop(req: CropRequest) -> dict:
    """Crop an image and store it. `cropped_by` is null if that was already done."""
    cropped_by = None
    key = shared.crop_key(req.satellite, req.id, req.geometry)
    if not _stored(storage.has_crop, key):
        if _stored(storage.crops_size) >= shared.MAX_CROPS_BYTES:
            raise HTTPException(507, "Storage for cropped images is full (1 GB), so nothing more can be saved.")
        png, cropped_by = shared.make_crop(req)
        _stored(storage.save_crop, key, png)
    return {"crop": key, "cropped_by": cropped_by}


@router.get("/crops/{key}")
def read_crop(key: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]) -> Response:
    if not _stored(storage.has_crop, key):
        raise HTTPException(404, "cropped image not found")
    return Response(_stored(storage.read_crop, key), media_type="image/png",
                    headers={"Cache-Control": "private, max-age=31536000, immutable"})


def ensure_crops(req: AreaRequest) -> None:
    """Every image is cropped to the parcel and stored before it's saved. The page normally does this first, to show
    progress; this covers an older tab."""
    missing = [ref for ref in req.images if not _stored(storage.has_crop, shared.crop_key(ref.satellite, ref.id, req.geometry))]
    if len(missing) > shared.MAX_CROPS_ON_SAVE:
        raise HTTPException(409, f"{len(missing)} images still need cropping to your parcel, which is too many for this "
                                 "older version of the page. Select fewer images, or refresh the page. Refreshing clears unsaved work.")

    def crop(ref: ImageRef) -> str | None:
        try:
            store_crop(CropRequest(satellite=ref.satellite, id=ref.id, geometry=req.geometry))
        except HTTPException as exc:
            return f"{ref.id}: {exc.detail}"
        except ValidationError as exc:
            return f"{ref.id}: {exc.errors()[0]['msg'].removeprefix('Value error, ')}"
        return None

    with ThreadPoolExecutor(shared.CROPS_AT_ONCE) as pool:
        failed = [problem for problem in pool.map(crop, missing) if problem]
    if failed:
        more = f" And {len(failed) - 3} more." if len(failed) > 3 else ""
        raise HTTPException(422, f"The parcel wasn't saved, because {len(failed)} of its images couldn't be cropped. "
                                 + " ".join(failed[:3]) + more)


# ---------------------------------------------------------------- saved parcels

# `geom` is the canonical MultiPolygon, like assessment_jobs.geom, so `aoi_key` matches its assessments' key.
AREA_COLUMNS = """id::text AS id, name, ST_AsGeoJSON(geom, 15)::json AS geometry, satellite, start_date, end_date,
    max_cloud, frequency, frequency_days, images, created_at, updated_at, md5(ST_AsGeoJSON(geom, 9)) AS aoi_key,
    ST_Area(geom::geography) / 10000 AS area_ha, ST_Y(ST_Centroid(geom)) AS lat, ST_X(ST_Centroid(geom)) AS lon"""


def _area_out(row: dict | None) -> dict | None:
    if row is None:
        return None
    out = dict(row)
    out["geometry"] = outline(row["geometry"])
    for k in ("start_date", "end_date", "created_at", "updated_at"):
        out[k] = row[k].isoformat()
    return out


def get_area(area_id: uuid.UUID) -> dict | None:
    with connection() as conn:
        return _area_out(conn.execute(f"SELECT {AREA_COLUMNS} FROM explore_areas WHERE id = %s", (area_id,)).fetchone())


def check_size(req: AreaRequest) -> None:
    """Measured as assessments measure it (dedup.check_area), before anything is cropped."""
    with connection() as conn:
        ha = conn.execute("SELECT ST_Area(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)::geography) / 10000 AS ha",
                          (json.dumps(canonicalize_aoi(req.geometry)),)).fetchone()["ha"]
    if not MIN_AREA_HA <= ha <= MAX_AREA_HA:
        raise HTTPException(422, f"A parcel must be {MIN_AREA_HA:g}–{MAX_AREA_HA:g} ha to be assessed, "
                                 f"and this one is {ha:,.2f} ha.")


def _save(area_id: uuid.UUID | None, req: AreaRequest) -> dict | None:
    canon = json.dumps(canonicalize_aoi(req.geometry))
    with connection() as conn:
        values = {"name": req.name, "geom": canon, "satellite": req.satellite, "start": req.start_date,
                  "end": req.end_date, "cloud": req.max_cloud, "freq": req.frequency, "days": req.frequency_days,
                  "images": Jsonb([ref.model_dump() for ref in req.images]), "id": area_id}
        if area_id is None:
            row = conn.execute(
                f"""INSERT INTO explore_areas (name, geom, satellite, start_date, end_date, max_cloud, frequency,
                        frequency_days, images)
                    VALUES (%(name)s, ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326), %(satellite)s, %(start)s, %(end)s,
                        %(cloud)s, %(freq)s, %(days)s, %(images)s)
                    RETURNING {AREA_COLUMNS}""", values).fetchone()
        else:
            row = conn.execute(
                f"""UPDATE explore_areas SET name = %(name)s, geom = ST_SetSRID(ST_GeomFromGeoJSON(%(geom)s), 4326),
                        satellite = %(satellite)s, start_date = %(start)s, end_date = %(end)s, max_cloud = %(cloud)s,
                        frequency = %(freq)s, frequency_days = %(days)s, images = %(images)s, updated_at = now()
                    WHERE id = %(id)s RETURNING {AREA_COLUMNS}""", values).fetchone()
        conn.commit()
    return _area_out(row)


@router.get("/areas")
def list_areas() -> list[dict]:
    with connection() as conn:
        rows = conn.execute(f"SELECT {AREA_COLUMNS} FROM explore_areas ORDER BY updated_at DESC LIMIT 200").fetchall()
    return [_area_out(row) for row in rows]


@router.post("/areas", status_code=201)
def create_area(req: AreaRequest) -> dict:
    check_size(req)
    ensure_crops(req)
    return _save(None, req)


@router.post("/areas/{area_id}")
def update_area(area_id: uuid.UUID, req: AreaRequest) -> dict:
    if get_area(area_id) is None:
        raise HTTPException(404, "saved parcel not found")
    check_size(req)
    ensure_crops(req)
    saved = _save(area_id, req)
    if saved is None:
        raise HTTPException(404, "saved parcel not found")
    return saved


@router.patch("/areas/{area_id}")
def rename_area(area_id: uuid.UUID, req: RenameRequest) -> dict:
    """Only the name changes, so nothing is cropped again. Assessments keep their own sealed evidence."""
    with connection() as conn:
        row = conn.execute(f"UPDATE explore_areas SET name = %s, updated_at = now() WHERE id = %s RETURNING {AREA_COLUMNS}",
                           (req.name, area_id)).fetchone()
        conn.commit()
    if row is None:
        raise HTTPException(404, "saved parcel not found")
    return _area_out(row)


@router.delete("/areas/{area_id}", status_code=204)
def delete_area(area_id: uuid.UUID) -> None:
    """Deletes a saved parcel. Its crops stay, because other parcels may share them, and its assessments are kept."""
    with connection() as conn:
        gone = conn.execute("DELETE FROM explore_areas WHERE id = %s RETURNING id", (area_id,)).fetchone()
        conn.commit()
    if gone is None:
        raise HTTPException(404, "saved parcel not found")


# ---------------------------------------------------------------- crop-health indices

# Bare Soil Index, as the assessment calculates it (core/models/agri/pipelines/feature_extraction/features.py).
BSI = indices.Index(
    "bsi", "BSI", "Bare Soil Index", "Exposed soil, such as after lodging, washout or harvest. Plants are low.",
    "((B11 + B04) - (B08 + B02)) / ((B11 + B04) + (B08 + B02))", -0.5, 0.5, "blue-red",
    lambda b: indices.difference(b["B11"] + b["B04"], b["B08"] + b["B02"]))

# The Sentinel-2 indices offered, in order, and the assessment feature each one matches, if any.
S2_INDICES: list[tuple[indices.Index, str | None]] = [
    (indices.BY_ID["ndvi"], "ndvi_target"),
    (indices.BY_ID["evi"], "evi_target"),
    (indices.BY_ID["ndre"], "rendvi_target"),
    (indices.BY_ID["ndwi-green"], "ndwi_target"),
    (BSI, "bsi_target"),
    (indices.BY_ID["ndmi"], None),
    (indices.BY_ID["msi"], None),
    (indices.BY_ID["gndvi"], None),
    (indices.BY_ID["savi"], None),
    (indices.BY_ID["psri"], None),
]

# Sentinel-1 radar, in decibels, averaged like the assessment's features (sentinel1.py) only when it summarises them.
RADAR_INDICES: list[tuple[indices.Index, str | None]] = [
    (indices.Index("vv", "VV", "Radar backscatter (VV)", "Rough or upright surfaces, such as standing crops, return more. "
                   "Flattened crops and smooth wet soil return less.", "10 × log10(VV)", -25, 0, "purple",
                   lambda b: 10 * np.log10(b["VV"])), "sar_vv_db"),
    (indices.Index("vh", "VH", "Radar backscatter (VH)", "Rises with the amount of leaves and stems, so it falls when a "
                   "crop is flattened or harvested.", "10 × log10(VH)", -30, -10, "green",
                   lambda b: 10 * np.log10(b["VH"])), "sar_vh_db"),
    (indices.Index("vh-vv", "VH − VV", "Cross-polarisation ratio", "Higher where there's more vegetation, and lower over "
                   "bare soil and water.", "10 × log10(VH) − 10 × log10(VV)", -20, -5, "blue",
                   lambda b: 10 * np.log10(b["VH"]) - 10 * np.log10(b["VV"])), "sar_vh_vv_ratio"),
]
INDEX_BY: dict[str, dict[str, indices.Index]] = {
    "sentinel-2": {index.id: index for index, _ in S2_INDICES},
    "sentinel-1": {index.id: index for index, _ in RADAR_INDICES},
}

# Changes whenever an index or how it's drawn does, so browsers never show an old image beside a new scale.
VERSION = hashlib.sha256(json.dumps(
    [1, visualize.VERSION, *(indices.summary(i) for group in INDEX_BY.values() for i in group.values())]).encode()).hexdigest()[:12]


def _summary(satellite: str, index: indices.Index, feature: str | None) -> dict:
    out = indices.summary(index) | {"satellite": satellite, "feature": feature}
    if satellite == "sentinel-1":
        out["bands"] = [band for band in ("VV", "VH") if band in index.formula]
    return out


@router.get("/indices")
def list_indices() -> dict:
    """Every index, Sentinel-2's then Sentinel-1's. `feature` names the assessment feature an index matches. Add
    `version` to image addresses, so browsers don't reuse old ones."""
    return {"version": VERSION, "indices": [
        *(_summary("sentinel-2", index, feature) for index, feature in S2_INDICES),
        *(_summary("sentinel-1", index, feature) for index, feature in RADAR_INDICES)]}


def find_radar_item(image_id: str):
    """A Sentinel-1 image's catalogue entry, with its file links. Tests replace this."""
    from pystac_client import Client

    client = Client.open(shared.CATALOGUE_URL, timeout=shared.TIMEOUT_S)
    item = next(client.search(collections=["sentinel-1-rtc"], ids=[image_id], max_items=1).items(), None)
    if item is None:
        raise cropper.ImageNotFound
    return item


# Sentinel-1's files end in .tiff, which Mining's cropper doesn't let GDAL open (it only reads Sentinel-2's .tif).
RADAR_GDAL_OPTIONS = {**cropper.GDAL_OPTIONS, "CPL_VSIL_CURL_ALLOWED_EXTENSIONS": ".tif,.tiff"}


def read_radar_band(link: str, geometry: dict, width: int, height: int) -> np.ndarray:
    """One radar band (linear power) over the parcel's bounding box, in the map's projection, like `cropper.read_area`.
    Gaps are 0. Tests replace this."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.vrt import WarpedVRT

    transform = cropper.map_transform(geometry, width, height)
    with cropper.slots, rasterio.Env(**RADAR_GDAL_OPTIONS):
        with rasterio.open(link) as src:
            level = cropper.best_overview(src, transform.a)
        options = {} if level is None else {"overview_level": level}
        with rasterio.open(link, **options) as src, WarpedVRT(
                src, crs=cropper.MAP_CRS, transform=transform, width=width, height=height, src_nodata=0, nodata=0,
                resampling=Resampling.nearest) as warped:
            return warped.read(1)


def draw_radar(index: indices.Index, image_id: str, geometry: dict) -> bytes:
    """A PNG of a radar index inside the parcel. Gaps and anything outside the outline are transparent."""
    item = find_radar_item(image_id)
    width, height = shared.crop_size("sentinel-1", geometry)
    with visualize._calculating:
        bands = {}
        for band in ("VV", "VH"):
            if band in index.formula:
                link = planetary_computer.sign(cropper.check_link(item.assets[band.lower()].href))
                bands[band] = read_radar_band(link, geometry, width, height).astype("float32")
        visible = cropper.inside(geometry, width, height)
        for pixels in bands.values():
            visible &= np.isfinite(pixels) & (pixels > 0)
        if not visible.any():
            raise cropper.NoData
        result = indices.values(index, {k: np.where(v > 0, v, np.nan) for k, v in bands.items()})
        visible &= ~np.isnan(result)
        if not visible.any():
            raise cropper.NoData
        return cropper.to_png(indices.colour(index, result), visible)


def draw_index(satellite: str, image_id: str, index: indices.Index, geometry: dict) -> bytes:
    """Tests replace this."""
    if satellite == "sentinel-1":
        return draw_radar(index, image_id, geometry)
    return visualize.draw(index, visualize.catalogue_scene(image_id), geometry)


@router.get("/areas/{area_id}/images/{satellite}/{image_id}/{index_id}")
def area_index(area_id: uuid.UUID, satellite: Satellite, image_id: shared.ImageId, index_id: str) -> Response:
    """An index for one of a saved parcel's images, drawn over the parcel. Calculated when asked for; nothing is stored."""
    area = get_area(area_id)
    if area is None:
        raise HTTPException(404, "saved parcel not found")
    if {"satellite": satellite, "id": image_id} not in area["images"]:
        raise HTTPException(404, "This parcel doesn't have that image.")
    index = INDEX_BY[satellite].get(index_id)
    if index is None:
        raise HTTPException(404, "index not found")
    try:
        png = draw_index(satellite, image_id, index, area["geometry"])
    except cropper.ImageNotFound as exc:
        raise HTTPException(404, "This image is no longer in the catalogue.") from exc
    except radiometry.UnusableImage as exc:
        raise HTTPException(422, "This image's brightness offset isn't clear, so its indices could be wrong.") from exc
    except cropper.NoData as exc:
        raise HTTPException(422, "This image has nothing to show inside your parcel.") from exc
    except Exception as exc:
        # Only the type: the message can include a link with a temporary access key. `from None` keeps it out of the log too.
        log.warning("couldn't draw %s (%s)", index_id, type(exc).__name__)
        raise HTTPException(502, "The image's bands couldn't be read. Try again in a moment.") from None
    return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------- images chosen for an assessment

def check_chosen_scenes(aoi: dict, baseline: date, target: date, scenes: dict[str, dict[str, str]]) -> None:
    """Refuses (422) chosen images that the catalogue doesn't have, that don't cover the parcel, or whose dates don't
    fit: a Sentinel-2 image must be from the request's date for its role, so the weather window and the image agree,
    and a Sentinel-1 image within the pipeline's own search window of it."""
    area = shape(aoi)
    problems = []
    for sensor, roles in scenes.items():
        collection = shared.SATELLITES[sensor]["collection"]
        ids = list(dict.fromkeys(roles.values()))
        found = {item["id"]: item for item in shared._fetch(collections=[collection], ids=ids, max_items=len(ids))}
        for role, scene_id in roles.items():
            when = baseline if role == "baseline" else target
            item = found.get(scene_id)
            if item is None:
                problems.append(f"the {role} {sensor} image {scene_id} isn't in the catalogue")
                continue
            if item.get("geometry") and not shape(item["geometry"]).intersects(area):
                problems.append(f"the {role} {sensor} image {scene_id} doesn't cover the parcel")
            taken = (item["properties"].get("datetime") or item["properties"].get("start_datetime") or "")[:10]
            try:
                taken_on = date.fromisoformat(taken)
            except ValueError:
                problems.append(f"the {role} {sensor} image {scene_id} has no date")
                continue
            if sensor == "sentinel-2" and taken_on != when:
                problems.append(f"the {role} date must be {taken_on.isoformat()}, the date of the chosen "
                                f"Sentinel-2 image, not {when.isoformat()}")
            elif sensor == "sentinel-1" and abs(taken_on - when) > timedelta(days=SAR_WINDOW_DAYS):
                problems.append(f"the {role} Sentinel-1 image is from {taken_on.isoformat()}, more than "
                                f"{SAR_WINDOW_DAYS} days from the {role} date")
    if problems:
        raise HTTPException(422, {"error": "INVALID_CHOSEN_SCENES",
                                  "message": "The chosen images can't be used: " + "; ".join(problems) + "."})
