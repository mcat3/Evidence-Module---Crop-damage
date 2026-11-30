"use client";

import type { Polygon } from "geojson";
import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { geometryBounds } from "@/lib/map/map";
import { km2, pointInside, polygonAreaKm2 } from "@/lib/mining/format";

/** Space to leave between the label and the area's outline, in pixels. */
const GAP = 6;

/** Shows an area's size inside it, or just above it when the area is too small on screen to fit the label. */
export default function AreaLabel({ map, area, className }: { map: MapLibreMap; area: Polygon; className?: string }) {
  const shown = useRef(area);
  const update = useRef(() => {});

  // One label is kept and updated, because the area changes with every mouse move while it is being drawn.
  useEffect(() => {
    const element = document.createElement("div");
    element.className = `aoi-size ${className ?? ""}`;
    const label = new Marker({ element }).setLngLat([0, 0]).addTo(map);
    const place = () => {
      element.textContent = km2(polygonAreaKm2(shown.current));
      const [lng, lat] = pointInside(shown.current);
      const bounds = geometryBounds(shown.current);
      const topLeft = map.project(bounds.getNorthWest());
      const bottomRight = map.project(bounds.getSouthEast());
      const fits = bottomRight.x - topLeft.x >= element.offsetWidth + GAP * 2
        && bottomRight.y - topLeft.y >= element.offsetHeight + GAP * 2;
      label.setOffset(fits ? [0, 0] : [0, -(element.offsetHeight / 2 + GAP)]);
      label.setLngLat(fits ? [lng, lat] : [bounds.getCenter().lng, bounds.getNorth()]);
    };
    update.current = place;
    map.on("zoom", place);
    return () => {
      map.off("zoom", place);
      label.remove();
    };
  }, [map, className]);

  useEffect(() => {
    shown.current = area;
    update.current();
  }, [map, className, area]);
  return null;
}
