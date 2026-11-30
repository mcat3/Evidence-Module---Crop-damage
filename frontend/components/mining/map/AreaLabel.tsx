"use client";

import type { Polygon } from "geojson";
import { useEffect } from "react";
import { useMap } from "react-leaflet";

import L from "@/lib/leaflet-global";
import { km2, pointInside, polygonAreaKm2 } from "@/lib/mining/format";

/** Space to leave between the label and the area's outline, in pixels. */
const GAP = 6;

export const areaLabel = (className = "") =>
  L.tooltip({ permanent: true, direction: "center", offset: [0, 0], className: `aoi-size ${className}` });

/** Shows an area's size inside it, or just above it when the area is too small on screen to fit the label. */
export function placeAreaLabel(map: L.Map, label: L.Tooltip, area: Polygon) {
  const [lng, lat] = pointInside(area);
  label.setContent(km2(polygonAreaKm2(area))).setLatLng([lat, lng]).addTo(map);
  const bounds = L.geoJSON(area).getBounds();
  const size = map.latLngToContainerPoint(bounds.getSouthEast()).subtract(map.latLngToContainerPoint(bounds.getNorthWest()));
  const { offsetWidth = 0, offsetHeight = 0 } = label.getElement() ?? {};
  const fits = size.x >= offsetWidth + GAP * 2 && size.y >= offsetHeight + GAP * 2;
  label.options.direction = fits ? "center" : "top";
  label.options.offset = fits ? [0, 0] : [0, -GAP];
  label.setLatLng(fits ? [lat, lng] : [bounds.getNorth(), bounds.getCenter().lng]);
}

/** Keeps the finished area's size on the map. */
export default function AreaLabel({ area }: { area: Polygon | null }) {
  const map = useMap();
  useEffect(() => {
    if (!area) return;
    const label = areaLabel();
    const place = () => placeAreaLabel(map, label, area);
    place();
    map.on("zoomend", place);
    return () => {
      map.off("zoomend", place);
      label.remove();
    };
  }, [map, area]);
  return null;
}
