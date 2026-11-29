"""Pre-defined demo cases (CLAUDE.md §5.2): Marathwada drought, Kharif soybean, Beed district.

The coordinate in CLAUDE.md (18.989 N, 75.760 E) is the centre of Beed *town*: ESA WorldCover
2021 classifies 399/400 pixels of a 200 m square there as built-up, and Sentinel-1 VV shows
urban double-bounce (median ~ -0.5 dB). It is kept as `beed_town` — a negative control that
the pipeline must refuse to score (AOI_NOT_CROPLAND).

`beed` (the default demo) is the nearest 200 m square that is 100% WorldCover cropland and at
least 3 km from the town centre (to avoid peri-urban plots): centre 18.96744 N, 75.74274 E,
~3.0 km SW of the CLAUDE.md coordinate. Found by a sliding-window search over a 16 km box.
"""
from datetime import date

from core.models.agri.common.aoi import AOI

SIDE_M = 200.0
_COMMON = {
    "crop_type": "soybean",
    # "July 2023 vs September 2023": mid-month anchors; scene search spans ±16 days (optical)
    # and ±12 days (SAR) so the whole month is eligible.
    "baseline_date": date(2023, 7, 15),
    "target_date": date(2023, 9, 15),
}

CASES = {
    "beed": {
        **_COMMON,
        "case_id": "beed_soybean_2023",
        "title": "Marathwada Drought & Kharif Soybean Stress — Beed District, Maharashtra",
        "point": {"lat": 18.96744, "lon": 75.74274},
        "aoi_note": (
            "Demo AOI is a 200 m x 200 m square (4 ha) centred on 18.96744 N, 75.74274 E: the nearest "
            "100%-cropland square (ESA WorldCover 2021) >= 3 km from the CLAUDE.md coordinate "
            "18.989 N, 75.760 E, which lies in Beed town (built-up). It is NOT a surveyed field "
            "boundary, and the soybean crop type is declared, not verified."
        ),
    },
    "beed_town": {
        **_COMMON,
        "case_id": "beed_town_negative_control",
        "title": "Negative control — CLAUDE.md coordinate (Beed town centre, built-up)",
        "point": {"lat": 18.989, "lon": 75.760},
        "aoi_note": (
            "200 m x 200 m square on the exact CLAUDE.md coordinate. ESA WorldCover marks it built-up; "
            "the pipeline is expected to withhold the damage estimate (AOI_NOT_CROPLAND)."
        ),
    },
}

# Back-compat alias used by earlier code/tests.
BEED_CASE = CASES["beed"]


def case_aoi(name: str) -> AOI:
    c = CASES[name]
    return AOI.square_around(c["point"]["lat"], c["point"]["lon"], SIDE_M, c["title"])


def beed_aoi() -> AOI:
    return case_aoi("beed")
