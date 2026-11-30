"""Spectral indices for Sentinel-2: what each one is, how it's calculated and how it's coloured.

Formulas come from published sources, mainly the Awesome Spectral Indices catalogue, the Sentinel Hub index database and
Esri's indices gallery. Descriptions are our own. Inputs are surface reflectance (about 0 to 1), never raw file values.

Each index has one fixed range, so the same colour means the same value on every date and in every area.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

import numpy as np

BANDS = ("B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B8A", "B11", "B12")
Reflectance = dict[str, np.ndarray]

# Centre wavelengths in nm, for FAI.
RED_NM, NIR_NM, SWIR_NM = 665, 842, 1610

# One colour that gets darker means "more of it". Two colours with grey between them mean zero is a real middle.
SCALES: dict[str, list[str]] = {
    "green": ["#eef6e4", "#b9dd9f", "#74b96b", "#2f8a45", "#0b5a2c", "#04361b"],
    "blue": ["#cce3fd", "#84b9f3", "#338ced", "#1b64be", "#0e3d7e"],
    "orange": ["#fdebd3", "#f9c083", "#ea8a3a", "#b95a14", "#6f3208"],
    "purple": ["#efe6f7", "#cbb0e3", "#9d74c8", "#6d42a0", "#3d1d66"],
    "red-blue": ["#b3262a", "#dc6a66", "#efefef", "#519ced", "#1757ac"],
    "blue-red": ["#1757ac", "#519ced", "#efefef", "#dc6a66", "#b3262a"],
}


@dataclass(frozen=True)
class Index:
    id: str
    name: str
    title: str
    about: str
    formula: str
    """Shown to the user, so keep it the same as `calculate`."""
    low: float
    high: float
    scale: str
    calculate: Callable[[Reflectance], np.ndarray]

    @property
    def bands(self) -> list[str]:
        return [band for band in BANDS if band in self.formula]


def difference(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    return (a - b) / (a + b)


def _ndvi(b: Reflectance) -> np.ndarray:
    return difference(b["B08"], b["B04"])


def _msavi2(b: Reflectance) -> np.ndarray:
    n = 2 * b["B08"] + 1
    return (n - np.sqrt(n ** 2 - 8 * (b["B08"] - b["B04"]))) / 2


def _gemi(b: Reflectance) -> np.ndarray:
    n, r = b["B08"], b["B04"]
    eta = (2 * (n ** 2 - r ** 2) + 1.5 * n + 0.5 * r) / (n + r + 0.5)
    return eta * (1 - 0.25 * eta) - (r - 0.125) / (1 - r)


def _mtvi2(b: Reflectance) -> np.ndarray:
    n, r, g = b["B08"], b["B04"], b["B03"]
    return 1.5 * (1.2 * (n - g) - 2.5 * (r - g)) / np.sqrt((2 * n + 1) ** 2 - (6 * n - 5 * np.sqrt(r)) - 0.5)


def _mcari2(b: Reflectance) -> np.ndarray:
    n, r, g = b["B08"], b["B04"], b["B03"]
    return 1.5 * (2.5 * (n - r) - 1.3 * (n - g)) / np.sqrt((2 * n + 1) ** 2 - (6 * n - 5 * np.sqrt(r)) - 0.5)


def _fai(b: Reflectance) -> np.ndarray:
    slope = (NIR_NM - RED_NM) / (SWIR_NM - RED_NM)
    return b["B08"] - (b["B04"] + (b["B11"] - b["B04"]) * slope)


def _nddi(b: Reflectance) -> np.ndarray:
    return difference(_ndvi(b), difference(b["B08"], b["B11"]))


def _nmdi(b: Reflectance) -> np.ndarray:
    return difference(b["B8A"], b["B11"] - b["B12"])


INDICES: list[Index] = [
    # Mining first, because that's what this app is for.
    Index("ioi", "IOI", "Iron Oxide Index", "Highlights rust-coloured, iron-rich ground, such as exposed ore, oxidised waste rock and laterite.",
          "B04 / B02", 0.8, 2.2, "orange", lambda b: b["B04"] / b["B02"]),
    Index("fmi", "FMI", "Ferrous Minerals Index", "Highlights rock and soil with iron-bearing minerals. Dry bare ground is also high.",
          "B11 / B08", 0.4, 1.8, "orange", lambda b: b["B11"] / b["B08"]),
    Index("cmi", "CMI", "Clay Minerals Index", "Highlights clays and other water-bearing minerals. Moist vegetation is also high.",
          "B11 / B12", 1, 2.2, "orange", lambda b: b["B11"] / b["B12"]),
    Index("ndbi", "NDBI", "Normalized Difference Built-up Index", "Positive values suggest buildings or bare ground, including pits and haul roads.",
          "(B11 - B08) / (B11 + B08)", -0.5, 0.5, "blue-red", lambda b: difference(b["B11"], b["B08"])),
    Index("si", "SI", "Salinity Index", "Bright, bare ground, which can include salt crusts. Other bright surfaces and cloud are also high.",
          "sqrt(B02 × B04)", 0, 0.25, "orange", lambda b: np.sqrt(b["B02"] * b["B04"])),

    # Vegetation: how much, and how green.
    Index("ndvi", "NDVI", "Normalized Difference Vegetation Index", "The most widely used measure of how much green vegetation there is. Bare ground is near 0.",
          "(B08 - B04) / (B08 + B04)", 0, 0.9, "green", _ndvi),
    Index("evi", "EVI", "Enhanced Vegetation Index", "Like NDVI, but better at separating dense vegetation, and less affected by haze and soil.",
          "2.5 × (B08 - B04) / (B08 + 6 × B04 - 7.5 × B02 + 1)", 0, 0.6, "green",
          lambda b: 2.5 * (b["B08"] - b["B04"]) / (b["B08"] + 6 * b["B04"] - 7.5 * b["B02"] + 1)),
    Index("evi2", "EVI2", "Enhanced Vegetation Index 2", "EVI without the blue band, which can be noisy.",
          "2.4 × (B08 - B04) / (B08 + B04 + 1)", 0, 0.7, "green",
          lambda b: 2.4 * (b["B08"] - b["B04"]) / (b["B08"] + b["B04"] + 1)),
    Index("evi2-2", "EVI2 - 2", "Enhanced Vegetation Index 2 (second version)", "The other published version of EVI2, with more weight on red.",
          "2.5 × (B08 - B04) / (B08 + 2.4 × B04 + 1)", 0, 0.6, "green",
          lambda b: 2.5 * (b["B08"] - b["B04"]) / (b["B08"] + 2.4 * b["B04"] + 1)),
    Index("savi", "SAVI", "Soil Adjusted Vegetation Index", "Reduces the effect of soil brightness where plants are sparse, such as restored mine land.",
          "1.5 × (B08 - B04) / (B08 + B04 + 0.5)", 0, 0.6, "green",
          lambda b: 1.5 * (b["B08"] - b["B04"]) / (b["B08"] + b["B04"] + 0.5)),
    Index("osavi", "OSAVI", "Optimized Soil Adjusted Vegetation Index", "SAVI with a smaller soil correction that suits a wider range of plant cover.",
          "(B08 - B04) / (B08 + B04 + 0.16)", 0, 0.6, "green",
          lambda b: (b["B08"] - b["B04"]) / (b["B08"] + b["B04"] + 0.16)),
    Index("msavi2", "MSAVI2", "Modified Soil Adjusted Vegetation Index 2", "Adjusts its soil correction to each pixel, which helps with early growth.",
          "(2 × B08 + 1 - sqrt((2 × B08 + 1)² - 8 × (B08 - B04))) / 2", 0, 0.6, "green", _msavi2),
    Index("arvi", "ARVI", "Atmospherically Resistant Vegetation Index", "Uses blue light to reduce the effect of dust, smoke and haze.",
          "(B08 - 2 × B04 + B02) / (B08 + 2 × B04 - B02)", -0.1, 0.9, "green",
          lambda b: difference(b["B08"], 2 * b["B04"] - b["B02"])),
    Index("vari", "VARI", "Visible Atmospherically Resistant Index", "How green the ground looks, using only visible light.",
          "(B03 - B04) / (B03 + B04 - B02)", -0.3, 0.5, "green",
          lambda b: (b["B03"] - b["B04"]) / (b["B03"] + b["B04"] - b["B02"])),
    Index("gemi", "GEMI", "Global Environment Monitoring Index", "Designed to compare vegetation over large areas. Bright bare soil can be misleading.",
          "η × (1 - 0.25 × η) - (B04 - 0.125) / (1 - B04), where η = (2 × (B08² - B04²) + 1.5 × B08 + 0.5 × B04) / (B08 + B04 + 0.5)",
          0.2, 0.8, "green", _gemi),
    Index("gndvi", "GNDVI", "Green Normalized Difference Vegetation Index", "NDVI with green instead of red, so it responds more to chlorophyll.",
          "(B08 - B03) / (B08 + B03)", 0, 0.9, "green", lambda b: difference(b["B08"], b["B03"])),
    Index("grvi", "GRVI", "Green Ratio Vegetation Index", "Near-infrared compared with green. Rises with leaf chlorophyll.",
          "B08 / B03", 1, 8, "green", lambda b: b["B08"] / b["B03"]),
    Index("sr", "SR", "Simple Ratio", "Near-infrared divided by red. Dense vegetation stands out strongly.",
          "B08 / B04", 1, 10, "green", lambda b: b["B08"] / b["B04"]),
    Index("rdvi", "RDVI", "Renormalized Difference Vegetation Index", "Works with both sparse and dense vegetation, with less effect from soil.",
          "(B08 - B04) / sqrt(B08 + B04)", 0, 0.6, "green", lambda b: (b["B08"] - b["B04"]) / np.sqrt(b["B08"] + b["B04"])),
    Index("tvi", "TVI", "Transformed Vegetation Index", "The square root of NDVI plus 0.5. Areas where NDVI is below -0.5 have no value.",
          "sqrt((B08 - B04) / (B08 + B04) + 0.5)", 0.7, 1.2, "green", lambda b: np.sqrt(_ndvi(b) + 0.5)),
    Index("wdrvi", "WDRVI", "Wide Dynamic Range Vegetation Index", "Shows differences in dense vegetation, where NDVI levels off.",
          "(0.1 × B08 - B04) / (0.1 × B08 + B04)", -0.85, 0.2, "green", lambda b: difference(0.1 * b["B08"], b["B04"])),
    Index("mtvi", "MTVI", "Modified Triangular Vegetation Index", "Estimates leaf cover from green, red and near-infrared light.",
          "1.2 × (1.2 × (B08 - B03) - 2.5 × (B04 - B03))", 0, 0.5, "green",
          lambda b: 1.2 * (1.2 * (b["B08"] - b["B03"]) - 2.5 * (b["B04"] - b["B03"]))),
    Index("mtvi2", "MTVI2", "Modified Triangular Vegetation Index 2", "MTVI with a soil correction. Gives the same values as MCARI2.",
          "1.5 × (1.2 × (B08 - B03) - 2.5 × (B04 - B03)) / sqrt((2 × B08 + 1)² - (6 × B08 - 5 × sqrt(B04)) - 0.5)",
          0, 0.6, "green", _mtvi2),

    # Chlorophyll and the red edge, between red and near-infrared.
    Index("ndre", "NDRE", "Normalized Difference Red Edge", "Chlorophyll in established crops and forest, where NDVI levels off.",
          "(B08 - B05) / (B08 + B05)", 0, 0.7, "green", lambda b: difference(b["B08"], b["B05"])),
    Index("rendvi", "RENDVI", "Red Edge Normalized Difference Vegetation Index", "Picks up small changes in leaf health, using two red-edge bands.",
          "(B06 - B05) / (B06 + B05)", 0, 0.55, "green", lambda b: difference(b["B06"], b["B05"])),
    Index("rededge2", "Rededge2", "Red Edge 2", "Compares red-edge light with red. Uses the same formula as NDCI, but here it's for plants.",
          "(B05 - B04) / (B05 + B04)", -0.1, 0.6, "green", lambda b: difference(b["B05"], b["B04"])),
    Index("reci", "RECI", "Red Edge Chlorophyll Index", "Rises with the amount of chlorophyll in the leaves.",
          "B08 / B05 - 1", 0, 3.5, "green", lambda b: b["B08"] / b["B05"] - 1),
    Index("gci", "GCI", "Green Chlorophyll Index", "Estimates leaf chlorophyll from near-infrared and green light.",
          "B08 / B03 - 1", 0, 7, "green", lambda b: b["B08"] / b["B03"] - 1),
    Index("reip", "REIP", "Red Edge Inflection Point", "The wavelength, in nm, where reflectance rises fastest. Higher suggests more chlorophyll. Only meaningful for plants.",
          "705 + 35 × ((B04 + B07) / 2 - B05) / (B06 - B05)", 710, 730, "green",
          lambda b: 705 + 35 * ((b["B04"] + b["B07"]) / 2 - b["B05"]) / (b["B06"] - b["B05"])),
    Index("ccci", "CCCI", "Canopy Chlorophyll Content Index", "NDRE divided by NDVI, to separate chlorophyll from plant cover. Not reliable on bare ground or water.",
          "((B08 - B05) / (B08 + B05)) / ((B08 - B04) / (B08 + B04))", 0, 1, "green",
          lambda b: difference(b["B08"], b["B05"]) / _ndvi(b)),
    Index("cvi", "CVI", "Chlorophyll Vegetation Index", "Responds to leaf chlorophyll, with less effect from the amount of leaf cover.",
          "B08 × B04 / B03²", 1, 5, "green", lambda b: b["B08"] * b["B04"] / b["B03"] ** 2),
    Index("mcari", "MCARI", "Modified Chlorophyll Absorption in Reflectance Index", "How strongly leaves absorb red light. Leaf cover and soil also affect it.",
          "((B05 - B04) - 0.2 × (B05 - B03)) × (B05 / B04)", 0, 0.2, "green",
          lambda b: ((b["B05"] - b["B04"]) - 0.2 * (b["B05"] - b["B03"])) * (b["B05"] / b["B04"])),
    Index("mcari2", "MCARI2", "Modified Chlorophyll Absorption in Reflectance Index 2", "Estimates green leaf cover, with a soil correction. Gives the same values as MTVI2.",
          "1.5 × (2.5 × (B08 - B04) - 1.3 × (B08 - B03)) / sqrt((2 × B08 + 1)² - (6 × B08 - 5 × sqrt(B04)) - 0.5)",
          0, 0.6, "green", _mcari2),
    Index("tcari", "TCARI", "Transformed Chlorophyll Absorption in Reflectance Index", "Changes with chlorophyll. Higher values often mean less of it.",
          "3 × ((B05 - B04) - 0.2 × (B05 - B03) × (B05 / B04))", 0, 0.2, "green",
          lambda b: 3 * ((b["B05"] - b["B04"]) - 0.2 * (b["B05"] - b["B03"]) * (b["B05"] / b["B04"]))),

    # Other pigments, and plant stress.
    Index("sipi", "SIPI", "Structure Insensitive Pigment Index", "Compares carotenoids with chlorophyll. Higher values can mean stressed plants. Not reliable on bare ground.",
          "(B08 - B01) / (B08 - B04)", 0.9, 2, "purple", lambda b: (b["B08"] - b["B01"]) / (b["B08"] - b["B04"])),
    Index("psri", "PSRI", "Plant Senescence Reflectance Index", "Rises as leaves age, dry out or ripen. Bare soil is also high.",
          "(B04 - B02) / B06", -0.1, 0.4, "purple", lambda b: (b["B04"] - b["B02"]) / b["B06"]),
    Index("ari", "ARI", "Anthocyanin Reflectance Index", "Rises with red pigments, found in new, ageing or stressed leaves. Dark surfaces can also be high.",
          "1 / B03 - 1 / B05", 0, 14, "purple", lambda b: 1 / b["B03"] - 1 / b["B05"]),
    Index("ari2", "ARI2", "Anthocyanin Reflectance Index 2", "ARI multiplied by near-infrared, so dark surfaces affect it less.",
          "B08 × (1 / B03 - 1 / B05)", 0, 3, "purple", lambda b: b["B08"] * (1 / b["B03"] - 1 / b["B05"])),
    Index("cri1", "CRI1", "Carotenoid Reflectance Index 1", "Rises with carotenoids compared with chlorophyll, using blue and green. Dark surfaces can also be high.",
          "1 / B02 - 1 / B03", 0, 20, "purple", lambda b: 1 / b["B02"] - 1 / b["B03"]),
    Index("cri2", "CRI2", "Carotenoid Reflectance Index 2", "Like CRI1, but uses the red edge instead of green. Dark surfaces can also be high.",
          "1 / B02 - 1 / B05", 0, 30, "purple", lambda b: 1 / b["B02"] - 1 / b["B05"]),

    # Moisture, drought and fire.
    Index("ndmi", "NDMI", "Normalized Difference Moisture Index", "How much water is in plants. Dry plants and bare ground are lower.",
          "(B08 - B11) / (B08 + B11)", -0.5, 0.5, "red-blue", lambda b: difference(b["B08"], b["B11"])),
    Index("ndwi", "NDWI", "Normalized Difference Water Index", "Water in leaves, from the narrow near-infrared band. For ponds and rivers, use NDWI_GREEN.",
          "(B8A - B11) / (B8A + B11)", -0.5, 0.5, "red-blue", lambda b: difference(b["B8A"], b["B11"])),
    Index("msi", "MSI", "Moisture Stress Index", "Higher values mean drier plants. Uses the same formula as FMI, but here it's for plants.",
          "B11 / B08", 0.4, 1.8, "orange", lambda b: b["B11"] / b["B08"]),
    Index("nmdi-veg", "NMDI VEG", "Normalized Multi-band Drought Index for Vegetation", "For dense vegetation, where higher values mean wetter plants.",
          "(B8A - (B11 - B12)) / (B8A + (B11 - B12))", 0.4, 1, "blue", _nmdi),
    Index("nmdi-soil", "NMDI SOIL", "Normalized Multi-band Drought Index for Soil", "For bare soil, where higher values mean drier ground, the opposite of NMDI VEG.",
          "(B8A - (B11 - B12)) / (B8A + (B11 - B12))", 0.4, 1, "orange", _nmdi),
    Index("nddi", "NDDI", "Normalized Difference Drought Index", "Combines NDVI and NDMI. Higher values can mean drought in vegetation. Not reliable on bare ground or water.",
          "(NDVI - NDMI) / (NDVI + NDMI), from B04, B08 and B11", 0, 1.5, "orange", _nddi),
    Index("nbri", "NBRI", "Normalized Burn Ratio Index", "Low values can be burnt land, but bare ground is low too. Compare dates to find fires.",
          "(B08 - B12) / (B08 + B12)", -0.6, 0.6, "red-blue", lambda b: difference(b["B08"], b["B12"])),

    # Water and snow.
    Index("ndwi-green", "NDWI_GREEN", "Normalized Difference Water Index (green)", "Open water, such as ponds and flooded pits, is usually above 0.",
          "(B03 - B08) / (B03 + B08)", -0.8, 0.8, "red-blue", lambda b: difference(b["B03"], b["B08"])),
    Index("mndwi", "MNDWI", "Modified Normalized Difference Water Index", "Open water is usually above 0. Better than NDWI_GREEN near buildings. Snow is also high.",
          "(B03 - B11) / (B03 + B11)", -0.7, 0.7, "red-blue", lambda b: difference(b["B03"], b["B11"])),
    Index("ndsi", "NDSI", "Normalized Difference Snow Index", "Snow is usually above 0.4, but water can be too. Uses the same formula as MNDWI.",
          "(B03 - B11) / (B03 + B11)", -0.7, 0.7, "red-blue", lambda b: difference(b["B03"], b["B11"])),
    Index("ndti", "NDTI", "Normalized Difference Turbidity Index", "Higher values suggest muddier water. Only meaningful on water.",
          "(B04 - B03) / (B04 + B03)", -0.3, 0.3, "blue-red", lambda b: difference(b["B04"], b["B03"])),
    Index("ndci", "NDCI", "Normalized Difference Chlorophyll Index", "Higher values suggest more algae in water. Only meaningful on water.",
          "(B05 - B04) / (B05 + B04)", -0.2, 0.5, "green", lambda b: difference(b["B05"], b["B04"])),
    Index("fai", "FAI", "Floating Algae Index", "Highlights algae and plants floating on water. Plants on land are high too.",
          "B08 - (B04 + (B11 - B04) × (842 - 665) / (1610 - 665))", -0.1, 0.3, "green", _fai),
    Index("osi", "OSI", "Oil Spill Index", "Can highlight oil on open water. It can't confirm a spill, and means nothing on land.",
          "(B03 + B04) / B02", 1.8, 3.6, "purple", lambda b: (b["B03"] + b["B04"]) / b["B02"]),
]
BY_ID = {index.id: index for index in INDICES}


def values(index: Index, reflectance: Reflectance) -> np.ndarray:
    """The index for each pixel. It's NaN wherever it can't be calculated, such as when dividing by zero."""
    with np.errstate(all="ignore"):
        result = index.calculate(reflectance)
    return np.where(np.isfinite(result), result, np.nan)


def colour(index: Index, result: np.ndarray) -> np.ndarray:
    """Red, green and blue for each value. Values beyond the range get the colour at that end."""
    stops = np.array([[int(stop[i:i + 2], 16) for i in (1, 3, 5)] for stop in SCALES[index.scale]], "float32")
    place = np.clip((np.nan_to_num(result) - index.low) / (index.high - index.low), 0, 1)
    positions = np.linspace(0, 1, len(stops))
    return np.stack([np.rint(np.interp(place, positions, stops[:, channel])).astype("uint8") for channel in range(3)])


def summary(index: Index) -> dict:
    return {"id": index.id, "name": index.name, "title": index.title, "about": index.about, "formula": index.formula,
            "bands": index.bands, "low": index.low, "high": index.high, "colours": SCALES[index.scale]}
