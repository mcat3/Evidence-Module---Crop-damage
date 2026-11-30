"""Works out the offset in Sentinel-2 files, and checks the result for values that can't be real.

From processing version 04.00, ESA adds 1000 to every file value. It must be removed exactly once. Removing it twice makes
dark bands 0 and NDVI 1, and leaving it in is wrong too, but either result can still look believable.

Microsoft's files still have the offset. Earth Search usually removes it, and says so in `earthsearch:boa_offset_applied`.
When that says True, it was right in every image compared with Microsoft's copy. When it doesn't, it's often wrong. On
2026-11-30, 102 such images (04.00 or later) were compared: the offset was still there in all 20 from February 2022, and
had been removed from all 82 from 12 March 2022 onwards.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
import rasterio

OFFSET_FROM = 4.0
SCALE, OFFSET = 1e-4, -0.1

# If the darkest 1% of the whole blue band is below this, the offset must have been removed: in images that still had it,
# that value was never below 1032. A higher value proves nothing, because bright deserts without it reach 2029.
REMOVED_BELOW = 800

# The most clear land pixels (%) that can be zero or below in blue, green or red. It was at most 8.3% in 54 correct images,
# and usually 57-100% with the offset removed twice. Bright deserts and snow can still pass, so this is only a backup.
MAX_IMPOSSIBLE_PCT = 20.0
MIN_LAND_PIXELS = 100
VISIBLE = ("blue", "green", "red")
# Vegetation and bare ground. Water, shadow and snow can really be slightly below zero.
SCL_LAND = (4, 5)

GDAL_OPTIONS = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR", "GDAL_HTTP_CONNECTTIMEOUT": "10", "GDAL_HTTP_TIMEOUT": "30",
                "GDAL_HTTP_MAX_RETRY": "2"}


class UnusableImage(ValueError):
    """The image's values can't be trusted, so another image should be used."""


@dataclass(frozen=True)
class Radiometry:
    """How to turn file values into reflectance (`value * scale + offset`), and how that was decided."""
    scale: float
    offset: float
    decided_by: str
    label: bool | None
    dark_value: float | None = None

    def evidence(self) -> dict:
        return {key: value for key, value in asdict(self).items() if key not in ("scale", "offset")}


def read_overview(link: str) -> np.ndarray:
    """The file's first band, using its smallest copy of the whole image."""
    with rasterio.Env(**GDAL_OPTIONS), rasterio.open(link) as src:
        factor = max(src.overviews(1), default=1)
        return src.read(1, out_shape=(-(-src.height // factor), -(-src.width // factor)))


def dark_value(blue: np.ndarray) -> float:
    """The value that the darkest 1% of a whole image is below. Zero means no data."""
    blue = blue[blue > 0]
    if not blue.size:
        raise UnusableImage("its blue band is empty")
    return float(np.percentile(blue, 1))


def find_radiometry(properties: dict, catalog: str, blue_link: str, read=read_overview) -> Radiometry:
    """The offset to use for an image. Raises UnusableImage if that can't be known: it's never guessed."""
    label = properties.get("earthsearch:boa_offset_applied")
    if catalog == "earth-search" and label is True:
        return Radiometry(SCALE, 0.0, "catalogue label", label)
    try:
        version = float(properties["s2:processing_baseline"])
    except (KeyError, TypeError, ValueError):
        raise UnusableImage("its processing version is unknown, so its offset is too") from None
    if version < OFFSET_FROM:
        return Radiometry(SCALE, 0.0, "processing version", label)
    if catalog == "planetary-computer":
        return Radiometry(SCALE, OFFSET, "processing version", label)
    dark = dark_value(read(blue_link))
    if dark < REMOVED_BELOW:
        return Radiometry(SCALE, 0.0, "image file", label, round(dark, 1))
    raise UnusableImage(f"its offset isn't clear: its label says {label}, and its darkest blue values ({dark:.0f}) could mean either")


def impossible_pct(reflectance: dict[str, np.ndarray], scl: np.ndarray, inside: np.ndarray) -> float | None:
    """The % of clear land pixels at or below zero in a visible band, or None with too few to tell.

    Use reflectance from before it's limited to 0 and above, because that hides the problem.
    """
    bands = [reflectance[name] for name in VISIBLE]
    land = inside & np.isin(scl, SCL_LAND) & np.all([np.isfinite(band) for band in bands], axis=0)
    if land.sum() < MIN_LAND_PIXELS:
        return None
    return round(float(100 * np.mean(np.any([band[land] <= 0 for band in bands], axis=0))), 2)
