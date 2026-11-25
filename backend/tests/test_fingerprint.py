"""SHA-256 fingerprint canonicalisation (pure; no services needed)."""
from datetime import date

import pytest

from backend.services.fingerprint import InvalidAOI, canonicalize_aoi, request_fingerprint
from backend.tests.conftest import square

B, T = date(2023, 7, 15), date(2023, 9, 15)


def fp(aoi, b=B, t=T, crop="soybean"):
    return request_fingerprint(canonicalize_aoi(aoi), b, t, crop)


def test_fingerprint_is_64_hex_and_deterministic():
    a = fp(square())
    assert len(a) == 64 and int(a, 16) >= 0
    assert a == fp(square())


def test_fingerprint_invariant_to_ring_start_winding_wrapper_and_sub_precision_noise():
    base = square()
    ring = base["coordinates"][0][:-1]
    rotated = ring[2:] + ring[:2]
    clockwise = list(reversed(ring))
    noisy = [[x + 3e-8, y - 2e-8] for x, y in ring]
    variants = [
        {"type": "Polygon", "coordinates": [rotated + [rotated[0]]]},
        {"type": "Polygon", "coordinates": [clockwise + [clockwise[0]]]},
        {"type": "Polygon", "coordinates": [noisy + [noisy[0]]]},
        {"type": "Feature", "properties": {"name": "x"}, "geometry": base},
        {"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {}, "geometry": base}]},
        {"type": "MultiPolygon", "coordinates": [base["coordinates"]]},
    ]
    assert {fp(v) for v in variants} == {fp(base)}


def test_canonical_form_is_ccw_multipolygon_snapped_to_6_decimals():
    c = canonicalize_aoi(square())
    assert c["type"] == "MultiPolygon"
    ext = c["coordinates"][0][0]
    assert ext[0] == ext[-1] and ext[0] == min(ext)
    assert all(len(str(v).split(".")[-1]) <= 6 for pt in ext for v in pt)
    area2 = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ext[:-1], ext[1:]))
    assert area2 > 0  # counter-clockwise exterior (RFC 7946)


@pytest.mark.parametrize("change", [
    {"b": date(2023, 7, 16)}, {"t": date(2023, 9, 14)}, {"crop": "cotton"},
])
def test_fingerprint_changes_with_dates_and_crop(change):
    assert fp(square(), **change) != fp(square())


def test_fingerprint_changes_with_geometry():
    assert fp(square(shift_east_m=1.0)) != fp(square())


@pytest.mark.parametrize("bad", [
    {"type": "Point", "coordinates": [75.7, 18.9]},
    {"type": "Polygon", "coordinates": [[[0, 0], [1, 1], [1, 0], [0, 1], [0, 0]]]},  # bow-tie
    {"type": "Polygon", "coordinates": [[[0, 0], [1e-8, 0], [0, 1e-8], [0, 0]]]},   # collapses
    {"type": "Polygon", "coordinates": [[[200, 0], [201, 0], [201, 1], [200, 0]]]},  # not lon/lat
])
def test_invalid_aoi_rejected(bad):
    with pytest.raises(InvalidAOI):
        canonicalize_aoi(bad)
