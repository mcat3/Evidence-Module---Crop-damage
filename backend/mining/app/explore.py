"""Explore: search public satellite images over an area, and save areas with the images chosen for them.

Searches use Microsoft's Planetary Computer catalogue, which needs no account. Only the area, dates, satellite and
cloud limit are sent to it. Its public image service also draws the previews and map tiles, which browsers load directly.
"""
from __future__ import annotations

import logging
import uuid
from datetime import date
from typing import Annotated, Any, Literal
from urllib.parse import quote, urlencode

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator
from pystac_client import Client
from shapely import make_valid
from shapely.geometry import shape
from shapely.geometry.base import BaseGeometry

from . import db

log = logging.getLogger("terraproof.explore")
router = APIRouter(prefix="/api/explore", tags=["explore"])

CATALOGUE_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"
IMAGES_URL = "https://planetarycomputer.microsoft.com/api/data/v1/item"
TIMEOUT_S = 30
MAX_IMAGES = 500
# With a frequency, up to this many images are checked to choose one for each period. This takes about 10 seconds.
MAX_CHECKED = 3000
MAX_POINTS = 5000

Frequency = Literal["all", "daily", "weekly", "monthly", "custom"]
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


class AreaFilters(Filters):
    geometry: dict[str, Any] = Field(description="GeoJSON Polygon or Point in WGS84")

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: dict) -> dict:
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


class SearchRequest(AreaFilters):
    limit: int = Field(default=MAX_IMAGES, ge=1, le=MAX_IMAGES)


class AreaRequest(AreaFilters):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    images: list[ImageRef] = Field(min_length=1, max_length=MAX_IMAGES)


class ImagesRequest(BaseModel):
    images: list[ImageRef] = Field(min_length=1, max_length=MAX_IMAGES)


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


def image_summary(satellite: str, item: dict) -> dict:
    """What the page needs for one image. Values the catalogue doesn't have are null, never guessed."""
    sat, props = SATELLITES[satellite], item["properties"]
    zenith = props.get("s2:mean_solar_zenith")
    render, polarizations = sat["render"], props.get("sar:polarizations")
    if polarizations and "VV" not in polarizations:
        render = [(key, "hh" if key == "assets" else value) for key, value in render]
    query = urlencode([("collection", sat["collection"]), ("item", item["id"]), *render], quote_via=quote)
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
    return {"images": [found[k] for k in keys if k in found], "missing": [k[1] for k in keys if k not in found]}


@router.get("/areas")
def list_areas() -> list[dict]:
    return db.list_areas()


@router.post("/areas", status_code=201)
def create_area(req: AreaRequest) -> dict:
    return db.save_area(None, req.model_dump(mode="json"))


@router.post("/areas/{area_id}")
def update_area(area_id: uuid.UUID, req: AreaRequest) -> dict:
    saved = db.save_area(area_id, req.model_dump(mode="json"))
    if saved is None:
        raise HTTPException(404, "saved area not found")
    return saved
