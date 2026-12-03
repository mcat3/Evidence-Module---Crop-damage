"""Deterministic AOI canonicalisation + SHA-256 request fingerprint (CLAUDE.md §4A).

Canonical form (so that geometrically identical requests hash identically):
  1. Accept a Geometry, Feature or FeatureCollection (first feature); Polygon -> MultiPolygon.
  2. Snap every coordinate to 6 decimal places (~0.11 m) and drop repeated consecutive vertices.
  3. Enforce RFC 7946 winding: exterior rings counter-clockwise, holes clockwise.
  4. Rotate each ring to start at its lexicographically smallest vertex, then close it.
  5. Sort holes and polygons; serialise with sorted keys and no whitespace.

fingerprint = SHA256( canonical_geojson | baseline_date | target_date | crop_type [| chosen_scenes] )
"""
from __future__ import annotations

import hashlib
import json
from datetime import date
from typing import Any

from shapely.geometry import MultiPolygon, Polygon, mapping, shape

PRECISION = 6


class InvalidAOI(ValueError):
    pass


def _geometry(gj: dict[str, Any]) -> dict[str, Any]:
    t = gj.get("type")
    if t == "FeatureCollection":
        feats = gj.get("features") or []
        if len(feats) != 1:
            raise InvalidAOI("FeatureCollection must contain exactly one feature")
        return _geometry(feats[0])
    if t == "Feature":
        return gj.get("geometry") or {}
    return gj


def _signed_area(ring: list[tuple[float, float]]) -> float:
    return 0.5 * sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]))


def _canon_ring(coords: list[Any], ccw: bool) -> list[list[float]]:
    pts: list[tuple[float, float]] = []
    for c in coords:
        p = (round(float(c[0]), PRECISION), round(float(c[1]), PRECISION))
        if not pts or p != pts[-1]:
            pts.append(p)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    if len(set(pts)) < 3:
        raise InvalidAOI("ring collapses to fewer than 3 distinct vertices at 6-decimal precision")
    if (_signed_area(pts) > 0) != ccw:
        pts.reverse()
    i = pts.index(min(pts))
    pts = pts[i:] + pts[:i]
    return [list(p) for p in pts + [pts[0]]]


def canonicalize_aoi(gj: dict[str, Any]) -> dict[str, Any]:
    geom = _geometry(gj)
    if geom.get("type") not in ("Polygon", "MultiPolygon"):
        raise InvalidAOI(f"AOI must be a Polygon or MultiPolygon, got {geom.get('type')!r}")
    try:
        shp = shape(geom)
    except Exception as exc:  # noqa: BLE001
        raise InvalidAOI(f"malformed GeoJSON geometry: {exc}") from exc
    polys = [shp] if isinstance(shp, Polygon) else list(shp.geoms)
    out = []
    for p in polys:
        ext = _canon_ring(list(p.exterior.coords), ccw=True)
        holes = sorted(_canon_ring(list(h.coords), ccw=False) for h in p.interiors)
        out.append([ext, *holes])
    out.sort()
    canon = {"type": "MultiPolygon", "coordinates": out}
    snapped = shape(canon)
    if not snapped.is_valid:
        raise InvalidAOI("AOI geometry is invalid (self-intersection) after snapping to 6 decimals")
    for lon, lat in (pt for poly in out for ring in poly for pt in ring):
        if not (-180 <= lon <= 180 and -90 <= lat <= 90):
            raise InvalidAOI("coordinates must be WGS84 lon/lat")
    return canon


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def request_fingerprint(canonical_aoi: dict[str, Any], baseline: date, target: date, crop_type: str,
                        scenes: dict[str, dict[str, str]] | None = None) -> str:
    """Images chosen in Explore are part of the request, so they're added when there are any. Requests without them
    keep the fingerprints they always had."""
    parts = [canonical_json(canonical_aoi), baseline.isoformat(), target.isoformat(), crop_type.strip().lower()]
    if scenes:
        parts.append(canonical_json(scenes))
    material = "|".join(parts)
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


def as_feature(canonical_aoi: dict[str, Any], name: str = "aoi") -> dict[str, Any]:
    geom = shape(canonical_aoi)
    if isinstance(geom, MultiPolygon) and len(geom.geoms) == 1:
        geom = geom.geoms[0]
    return {"type": "Feature", "properties": {"name": name}, "geometry": mapping(geom)}
