"""Explore: search public satellite images over an area, and save areas with the images chosen for them.

Searches use Microsoft's Planetary Computer catalogue, which needs no account. Only the area, dates, satellite and
cloud limit are sent to it. Its public image service also draws the previews and map tiles, which browsers load directly.

Once there is an area, images are cropped to its outline. Sentinel-2 is cropped on this machine (cropper.py). For the
others, or if that fails, the outline and the image ID are sent to the image service.
Saving an area stores the cropped images first, so a saved area never depends on full images.
"""
from __future__ import annotations

import hashlib
import io
import json
import logging
import math
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from typing import Annotated, Any, Literal
from urllib.parse import quote, urlencode

import requests
from fastapi import APIRouter, HTTPException, Response
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field, StringConstraints, ValidationError, field_validator, model_validator
from pystac_client import Client
from shapely import make_valid
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from . import cropper, db, storage

log = logging.getLogger("terraproof.explore")
router = APIRouter(prefix="/api/explore", tags=["explore"])

CATALOGUE_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
IMAGES_URL = "https://planetarycomputer.microsoft.com/api/data/v1/item"
TIMEOUT_S = 30
MAX_IMAGES = 500
# With a frequency, up to this many images are checked to choose one for each period. This takes about 10 seconds.
MAX_CHECKED = 3000
MAX_POINTS = 5000
# Crops use the satellite's own detail, up to this many pixels on the longest side. Tiny ones are enlarged.
MIN_CROP_PX, MAX_CROP_PX = 256, 2048
MAX_CROP_BYTES = 32 * 1024 * 1024
# A full Docker disk can crash the databases, so saved crops can't grow without limit.
MAX_CROPS_BYTES = 1024 ** 3
# Saving an area crops up to this many images that the page hasn't cropped already, so it can't take too long.
MAX_CROPS_ON_SAVE = 24
CROPS_AT_ONCE = 4
# Part of every crop's key. Raise it if a change to cropping means old crops shouldn't be reused.
CROP_VERSION = 1
EARTH_RADIUS_M = 6378137

Frequency = Literal["all", "daily", "weekly", "monthly", "custom"]
CroppedBy = Literal["this machine", "image service"]
SatelliteId = Literal["sentinel-2", "landsat-8-9", "modis-sr", "modis-nbar", "modis-lst", "sentinel-1"]

# `render` says how to draw each collection. Landsat and MODIS use the Planetary Computer's own settings, and Sentinel-2
# uses its ready-made true-colour image. Sentinel-1 uses twice their brightness range (0-0.2), which turned land white.
# `bands` leaves out quality,
# viewing-angle and other supporting layers.
SATELLITES: dict[str, dict[str, Any]] = {
    "sentinel-2": {
        "name": "Sentinel-2", "collection": "sentinel-2-l2a", "gsd": 10, "bands": 12, "max_zoom": 14,
        "credit": "Contains modified Copernicus Sentinel data",
        "about": "Optical images at 10 m, every few days.",
        "render": [("assets", "visual"), ("asset_bidx", "visual|1,2,3"), ("nodata", "0")],
    },
    "landsat-8-9": {
        "name": "Landsat 8-9", "collection": "landsat-c2-l2", "gsd": 30, "bands": 8, "max_zoom": 13,
        "credit": "Landsat data: USGS/NASA",
        "about": "Optical and thermal images at 30 m, about every 8 days.",
        "query": {"platform": {"in": ["landsat-8", "landsat-9"]}},
        "render": [("assets", "red"), ("assets", "green"), ("assets", "blue"), ("nodata", "0"),
                   ("color_formula", "gamma RGB 2.7, saturation 1.5, sigmoidal RGB 15 0.55")],
    },
    "modis-sr": {
        "name": "MODIS SR 8-Day 250m", "collection": "modis-09Q1-061", "gsd": 250, "bands": 2, "max_zoom": 9,
        "credit": "MODIS data: NASA LP DAAC",
        "about": "Surface reflectance combined over 8 days. Shown in false colour.",
        "render": [("assets", "sur_refl_b02"), ("assets", "sur_refl_b01"), ("assets", "sur_refl_b01"),
                   ("color_formula", "gamma RGB 3.0, saturation 1.9, sigmoidal RGB 0 0.55")],
    },
    "modis-nbar": {
        "name": "MODIS NBAR Daily", "collection": "modis-43A4-061", "gsd": 500, "bands": 7, "max_zoom": 9,
        "credit": "MODIS data: NASA LP DAAC",
        "about": "Daily reflectance at 500 m, using 16 days of images.",
        "render": [("assets", "Nadir_Reflectance_Band1"), ("assets", "Nadir_Reflectance_Band4"),
                   ("assets", "Nadir_Reflectance_Band3"), ("rescale", "0,2000")],
    },
    "modis-lst": {
        "name": "MODIS LST/E 8-Day", "collection": "modis-11A2-061", "gsd": 1000, "bands": 4, "max_zoom": 8,
        "credit": "MODIS data: NASA LP DAAC",
        "about": "Daytime land temperature at 1 km over 8 days. Blue is 255 K (-18 °C) and red is 310 K (37 °C).",
        "render": [("assets", "LST_Day_1km"), ("colormap_name", "jet"), ("rescale", "255,310"), ("unscale", "True")],
    },
    "sentinel-1": {
        "name": "Sentinel-1 (RTC)", "collection": "sentinel-1-rtc", "gsd": 10, "bands": 2, "max_zoom": 14,
        "credit": "Contains modified Copernicus Sentinel data",
        "about": "Radar, which sees through cloud. Shown in grey (VV, or HH near the poles).", "has_cloud": False,
        "render": [("assets", "vv"), ("rescale", "0,.4"), ("colormap_name", "gray")],
    },
}

ImageId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9._-]{1,200}$")]


class ImageRef(BaseModel):
    satellite: SatelliteId
    id: ImageId


class Filters(BaseModel):
    satellite: SatelliteId
    start_date: date
    end_date: date
    max_cloud: int = Field(default=100, ge=0, le=100)
    frequency: Frequency = "all"
    frequency_days: int | None = Field(default=None, ge=1, le=365, description="Only used when frequency is custom")

    @model_validator(mode="after")
    def _frequency(self):
        if self.frequency != "custom":
            self.frequency_days = None
        elif self.frequency_days is None:
            raise ValueError("a custom frequency needs a number of days")
        return self

    @model_validator(mode="after")
    def _dates(self):
        if self.start_date > self.end_date:
            raise ValueError("the start date must not be after the end date")
        return self


def check_area(v: dict) -> dict:
    if v.get("type") not in ("Polygon", "Point"):
        raise ValueError("the area must be a GeoJSON Polygon or Point")
    try:
        geom = shape(v)
        minx, miny, maxx, maxy = geom.bounds
    except Exception as exc:
        raise ValueError("the area's coordinates are not valid") from exc
    if not (-180 <= minx <= maxx <= 180 and -90 <= miny <= maxy <= 90):
        raise ValueError("coordinates must be WGS84 longitude/latitude")
    if geom.geom_type == "Polygon" and sum(len(r.coords) for r in (geom.exterior, *geom.interiors)) > MAX_POINTS:
        raise ValueError(f"the area has more than {MAX_POINTS} points")
    if not geom.is_valid:
        raise ValueError("the area crosses over itself")
    return {"type": v["type"], "coordinates": v["coordinates"]}


class AreaFilters(Filters):
    geometry: dict[str, Any] = Field(description="GeoJSON Polygon or Point in WGS84")

    _geometry = field_validator("geometry")(check_area)


class SearchRequest(AreaFilters):
    limit: int = Field(default=MAX_IMAGES, ge=1, le=MAX_IMAGES)


AreaName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class AreaRequest(AreaFilters):
    name: AreaName
    images: list[ImageRef] = Field(min_length=1, max_length=MAX_IMAGES)


class RenameRequest(BaseModel):
    name: AreaName


class ImagesRequest(BaseModel):
    images: list[ImageRef] = Field(min_length=1, max_length=MAX_IMAGES)
    geometry: dict[str, Any] | None = Field(default=None, description="Also look for each image's saved crop to this area")

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: dict | None) -> dict | None:
        return v and check_area(v)


class CropRequest(ImageRef):
    geometry: dict[str, Any] = Field(description="GeoJSON Polygon in WGS84")

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: dict) -> dict:
        area = check_area(v)
        if area["type"] != "Polygon" or not shape(area).area:
            raise ValueError("only an area with a size can be cropped to")
        if max(abs(lat) for _, lat, *_ in area["coordinates"][0]) > 85:
            raise ValueError("areas this close to the poles can't be cropped to")
        return area


def fetch_items(**search: Any) -> list[dict]:
    """Search the catalogue and return plain STAC items without their file links. Tests replace this."""
    client = Client.open(CATALOGUE_URL, timeout=TIMEOUT_S)
    return list(client.search(**search, limit=250, fields={"exclude": ["assets", "links"]}).items_as_dicts())


def _fetch(**search: Any) -> list[dict]:
    try:
        return fetch_items(**search)
    except Exception as exc:
        log.exception("catalogue search failed")
        raise HTTPException(502, "The satellite catalogue didn't respond. Try again in a moment.") from exc


def platform_name(platform: str | None) -> str | None:
    """"landsat-9" -> "Landsat 9", "sentinel-1d" -> "Sentinel-1D", "aqua,terra" -> "Aqua + Terra"."""
    if not platform:
        return None
    if platform.startswith("landsat-"):
        return platform.replace("landsat-", "Landsat ")
    if platform.lower().startswith("sentinel-"):
        return "Sentinel-" + platform[len("sentinel-"):].upper()
    return " + ".join(part.strip().capitalize() for part in platform.split(","))


def image_query(satellite: str, image_id: str, polarizations: list[str] | None) -> str:
    """Tells the image service which image to draw, and how. Some radar images have HH instead of VV."""
    sat = SATELLITES[satellite]
    render = sat["render"]
    if polarizations and "VV" not in polarizations:
        render = [(key, "hh" if key == "assets" else value) for key, value in render]
    return urlencode([("collection", sat["collection"]), ("item", image_id), *render], quote_via=quote)


def image_summary(satellite: str, item: dict) -> dict:
    """What the page needs for one image. Values the catalogue doesn't have are null, never guessed."""
    sat, props = SATELLITES[satellite], item["properties"]
    zenith = props.get("s2:mean_solar_zenith")
    polarizations = props.get("sar:polarizations")
    query = image_query(satellite, item["id"], polarizations)
    return {
        "id": item["id"],
        "satellite": satellite,
        "collection": sat["name"],
        "platform": platform_name(props.get("platform")) or sat["name"],
        "date": props.get("datetime") or props.get("start_datetime"),
        "cloud": props.get("eo:cloud_cover") if sat.get("has_cloud", True) else None,
        "geometry": item.get("geometry"),
        "gsd": sat["gsd"],
        "bands": len(polarizations) if polarizations else sat["bands"],
        "sun_azimuth": props.get("view:sun_azimuth", props.get("s2:mean_solar_azimuth")),
        "sun_elevation": props.get("view:sun_elevation", None if zenith is None else 90 - zenith),
        "off_nadir": props.get("view:off_nadir"),
        "thumbnail": f"{IMAGES_URL}/preview.jpg?{query}&max_size=256",
        "export": f"{IMAGES_URL}/preview.jpg?{query}&max_size=1024",
        "tiles": f"{IMAGES_URL}/tiles/WebMercatorQuad/{{z}}/{{x}}/{{y}}@1x?{query}",
        "max_zoom": sat["max_zoom"],
        "credit": sat["credit"],
    }


def clear_share(area: BaseGeometry, image: dict) -> float:
    """Roughly how much of the area the image shows clearly, from 0 to 1. Cloud is for the whole image, so it's an estimate."""
    if not image["geometry"]:
        return 0.0
    footprint = make_valid(shape(image["geometry"]))
    covered = footprint.intersection(area).area / area.area if area.area else float(footprint.intersects(area))
    return round(covered * (1 - (image["cloud"] or 0) / 100), 4)


def period_of(taken: date, req: Filters) -> Any:
    """The period an image belongs to. Weekly and custom periods are counted from the start date."""
    taken = max(taken, req.start_date)  # MODIS images can begin before the dates they overlap
    if req.frequency == "monthly":
        return taken.year, taken.month
    days = {"daily": 1, "weekly": 7}.get(req.frequency) or req.frequency_days
    return (taken - req.start_date).days // days


def pick_by_frequency(images: list[dict], req: SearchRequest, cut_short: bool) -> list[dict]:
    """The image showing most of the area clearly in each period. `images` is newest first, and the newest wins a tie."""
    area = shape(req.geometry)
    best: dict[Any, tuple[float, dict]] = {}
    for image in images:
        if not image["date"]:
            continue
        period, share = period_of(date.fromisoformat(image["date"][:10]), req), clear_share(area, image)
        if period not in best or share > best[period][0]:
            best[period] = (share, image)
    if cut_short and len(best) > 1:
        del best[min(best)]  # some of the oldest period's images weren't checked
    return sorted((image for _, image in best.values()), key=lambda image: image["date"], reverse=True)


@router.get("/satellites")
def list_satellites() -> list[dict]:
    return [{"id": key, "name": s["name"], "about": s["about"], "has_cloud": s.get("has_cloud", True)}
            for key, s in SATELLITES.items()]


@router.post("/search")
def search_images(req: SearchRequest) -> dict:
    """Images that overlap the area, newest first. A frequency keeps one for each period.

    `checked` is how many images were found before that, and `truncated` means there are more than could be shown or checked.
    """
    sat = SATELLITES[req.satellite]
    query = dict(sat.get("query", {}))
    if sat.get("has_cloud", True) and req.max_cloud < 100:
        query["eo:cloud_cover"] = {"lte": req.max_cloud}
    most = req.limit if req.frequency == "all" else MAX_CHECKED
    items = _fetch(
        collections=[sat["collection"]], intersects=req.geometry, query=query or None, max_items=most + 1,
        datetime=f"{req.start_date.isoformat()}/{req.end_date.isoformat()}",
        sortby=[{"field": "datetime", "direction": "desc"}])
    images = [image_summary(req.satellite, item) for item in items[:most]]
    images.sort(key=lambda image: image["date"] or "", reverse=True)
    cut_short, checked = len(items) > most, len(images)
    if req.frequency != "all":
        images = pick_by_frequency(images, req, cut_short)
    return {"images": images[:req.limit], "truncated": cut_short or len(images) > req.limit, "checked": checked}


@router.post("/images")
def get_images(req: ImagesRequest) -> dict:
    """Look up images by ID, in the order given. Any the catalogue no longer has are listed in `missing`."""
    found: dict[tuple[str, str], dict] = {}
    for satellite in dict.fromkeys(ref.satellite for ref in req.images):
        ids = [ref.id for ref in req.images if ref.satellite == satellite]
        for item in _fetch(collections=[SATELLITES[satellite]["collection"]], ids=ids, max_items=len(ids)):
            found[satellite, item["id"]] = image_summary(satellite, item)
    keys = [(ref.satellite, ref.id) for ref in req.images]
    if req.geometry and req.geometry["type"] == "Polygon":
        for (satellite, image_id), image in found.items():
            key = crop_key(satellite, image_id, req.geometry)
            image["crop"] = key if _stored(storage.has_crop, key) else None
    return {"images": [found[k] for k in keys if k in found], "missing": [k[1] for k in keys if k not in found]}


# ---------------------------------------------------------------- cropping

def _stored(action, *args):
    """Run a storage action, reporting problems without their details."""
    try:
        return action(*args)
    except Exception as exc:
        log.exception("crop storage failed")
        raise HTTPException(503, "Image storage isn't available. Try again in a moment.") from exc


def crop_key(satellite: str, image_id: str, geometry: dict) -> str:
    """The same image and area always give the same key, so a crop is only made once."""
    rings = [[[round(float(lon), 7), round(float(lat), 7)] for lon, lat, *_ in ring] for ring in geometry["coordinates"]]
    return hashlib.sha256(json.dumps([CROP_VERSION, satellite, image_id, rings]).encode()).hexdigest()[:32]


def crop_size(satellite: str, geometry: dict) -> tuple[int, int]:
    """The crop's width and height in pixels. It uses the map's projection, so it lines up when drawn on the map."""
    west, south, east, north = shape(geometry).bounds
    mercator = lambda lat: math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))  # noqa: E731
    width, height = math.radians(east - west), mercator(north) - mercator(south)
    longest = max(width, height)
    metres = longest * EARTH_RADIUS_M * math.cos(math.radians((south + north) / 2))
    pixels = min(max(math.ceil(metres / SATELLITES[satellite]["gsd"]), MIN_CROP_PX), MAX_CROP_PX)
    return max(1, round(pixels * width / longest)), max(1, round(pixels * height / longest))


def fetch_crop(url: str, feature: dict) -> requests.Response:
    """Ask the image service for a crop. Tests replace this."""
    return requests.post(url, json=feature, timeout=90)


def make_crop(req: CropRequest) -> tuple[bytes, CroppedBy]:
    """A PNG of the image inside the area, and where it was cropped. Everything outside the outline is transparent.

    Sentinel-2 is cropped on this machine. If that fails, and for the other satellites, the image service does it.
    """
    width, height = crop_size(req.satellite, req.geometry)
    if req.satellite == "sentinel-2":
        try:
            return cropper.crop_sentinel2(CATALOGUE_URL, req.id, req.geometry, width, height), "this machine"
        except cropper.ImageNotFound as exc:
            raise HTTPException(404, "This image is no longer in the catalogue.") from exc
        except cropper.NoData as exc:
            raise HTTPException(422, "This image has no data inside your AOI.") from exc
        except Exception as exc:
            # Only the type: the message can include a link with a temporary access key.
            log.warning("couldn't crop %s on this machine (%s), so using the image service", req.id, type(exc).__name__)
    return service_crop(req, width, height), "image service"


def service_crop(req: CropRequest, width: int, height: int) -> bytes:
    """Crop with the image service."""
    polarizations = None
    if req.satellite == "sentinel-1":
        items = _fetch(collections=[SATELLITES[req.satellite]["collection"]], ids=[req.id], max_items=1)
        if not items:
            raise HTTPException(404, "This image is no longer in the catalogue.")
        polarizations = items[0]["properties"].get("sar:polarizations")
    url = f"{IMAGES_URL}/crop/{width}x{height}.png?{image_query(req.satellite, req.id, polarizations)}&dst_crs=epsg:3857"
    failed = HTTPException(502, "The image service couldn't crop this image. Try again in a moment.")
    try:
        reply = fetch_crop(url, {"type": "Feature", "properties": {}, "geometry": req.geometry})
    except requests.RequestException as exc:
        log.warning("crop request failed: %s", type(exc).__name__)
        raise failed from exc
    if reply.status_code == 404:
        raise HTTPException(404, "This image is no longer in the catalogue.")
    if not reply.ok or len(reply.content) > MAX_CROP_BYTES:
        log.warning("crop of %s failed: HTTP %s, %d bytes", req.id, reply.status_code, len(reply.content))
        raise failed
    try:
        with Image.open(io.BytesIO(reply.content)) as image:
            image.load()
            usable = image.format == "PNG" and image.size == (width, height) and "A" in image.getbands()
            has_data = usable and image.getchannel("A").getextrema()[1] > 0
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise failed from exc
    if not usable:  # without transparency, the crop would show more than the area
        raise failed
    if not has_data:
        raise HTTPException(422, "This image has no data inside your AOI.")
    return reply.content


def ensure_crops(req: AreaRequest) -> None:
    """Make sure every image is cropped to the area and stored before the area is saved. Points can't be cropped to.

    The page normally does this first, so it can show progress. This covers a tab opened before cropping was added, which
    would otherwise have to be refreshed, losing unsaved work.
    """
    if req.geometry["type"] != "Polygon":
        return
    missing = [ref for ref in req.images if not _stored(storage.has_crop, crop_key(ref.satellite, ref.id, req.geometry))]
    if len(missing) > MAX_CROPS_ON_SAVE:
        raise HTTPException(409, f"{len(missing)} images still need cropping to your AOI, which is too many for this older "
                                 "version of the page. Select fewer images, or refresh the page. Refreshing clears unsaved work.")

    def crop(ref: ImageRef) -> str | None:
        try:
            store_crop(CropRequest(satellite=ref.satellite, id=ref.id, geometry=req.geometry))
        except HTTPException as exc:
            return f"{ref.id}: {exc.detail}"
        except ValidationError as exc:  # for example, too close to a pole
            return f"{ref.id}: {exc.errors()[0]['msg'].removeprefix('Value error, ')}"
        return None

    with ThreadPoolExecutor(CROPS_AT_ONCE) as pool:
        failed = [problem for problem in pool.map(crop, missing) if problem]
    if failed:
        more = f" And {len(failed) - 3} more." if len(failed) > 3 else ""
        raise HTTPException(422, f"The AOI wasn't saved, because {len(failed)} of its images couldn't be cropped. "
                                 + " ".join(failed[:3]) + more)


@router.post("/crops/preview")
def preview_crop(req: CropRequest) -> Response:
    """The crop that saving would store. This doesn't store anything."""
    png, cropped_by = make_crop(req)
    return Response(png, media_type="image/png", headers={"X-Cropped-By": cropped_by})


@router.post("/crops")
def store_crop(req: CropRequest) -> dict:
    """Crop an image and store it. `cropped_by` is null if that was already done."""
    cropped_by = None
    key = crop_key(req.satellite, req.id, req.geometry)
    if not _stored(storage.has_crop, key):
        if _stored(storage.crops_size) >= MAX_CROPS_BYTES:
            raise HTTPException(507, "Storage for cropped images is full (1 GB), so nothing more can be saved.")
        png, cropped_by = make_crop(req)
        _stored(storage.save_crop, key, png)
    return {"crop": key, "cropped_by": cropped_by}


@router.get("/crops/{key}")
def read_crop(key: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]) -> Response:
    if not _stored(storage.has_crop, key):
        raise HTTPException(404, "cropped image not found")
    return Response(_stored(storage.read_crop, key), media_type="image/png",
                    headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/areas")
def list_areas() -> list[dict]:
    return db.list_areas()


@router.post("/areas", status_code=201)
def create_area(req: AreaRequest) -> dict:
    ensure_crops(req)
    return db.save_area(None, req.model_dump(mode="json"))


@router.get("/areas/{area_id}/analyses")
def area_analyses(area_id: uuid.UUID) -> list[dict]:
    """Every analysis with this saved AOI's outline, newest first. This only reads them: Explore never starts one."""
    if db.get_area(area_id) is None:
        raise HTTPException(404, "saved area not found")
    return db.jobs_on_area(area_id)


@router.post("/areas/{area_id}")
def update_area(area_id: uuid.UUID, req: AreaRequest) -> dict:
    ensure_crops(req)
    saved = db.save_area(area_id, req.model_dump(mode="json"))
    if saved is None:
        raise HTTPException(404, "saved area not found")
    return saved


@router.patch("/areas/{area_id}")
def rename_area(area_id: uuid.UUID, req: RenameRequest) -> dict:
    """Renames a saved AOI. Only its name changes, so nothing is cropped again. Analyses can't be renamed: see `db.py`."""
    renamed = db.rename_area(area_id, req.name)
    if renamed is None:
        raise HTTPException(404, "saved area not found")
    return renamed


@router.delete("/areas/{area_id}", status_code=204)
def delete_area(area_id: uuid.UUID) -> None:
    """Deletes a saved AOI. Its cropped images stay, because other AOIs may share them, and analyses of it are kept."""
    if not db.delete_area(area_id):
        raise HTTPException(404, "saved area not found")
