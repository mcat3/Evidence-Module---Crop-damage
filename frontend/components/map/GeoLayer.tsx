"use client";

import type { GeoJSON } from "geojson";
import type {
  CircleLayerSpecification, FillLayerSpecification, GeoJSONSource, LineLayerSpecification, Map as MapLibreMap,
} from "maplibre-gl";
import { useEffect } from "react";

import { isRemoved, SLOTS, type Slot } from "@/lib/map/map";

type Style<T> = Omit<T, "id" | "source">;
export type ShapeStyle = Style<FillLayerSpecification> | Style<LineLayerSpecification> | Style<CircleLayerSpecification>;

/** The ID of one of a GeoLayer's styles. */
export const layerId = (id: string, index = 0) => `${id}-${index}`;

/** Draws GeoJSON on a map. Keep `styles` the same object between renders, or the layers are added again. */
export default function GeoLayer({ map, id, data, styles, slot }: {
  map: MapLibreMap; id: string; data: GeoJSON; styles: ShapeStyle[]; slot: Slot;
}) {
  useEffect(() => {
    if (isRemoved(map)) return;
    map.addSource(id, { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    styles.forEach((style, i) => map.addLayer({ ...style, id: layerId(id, i), source: id }, SLOTS[slot]));
    return () => {
      if (isRemoved(map)) return;
      styles.forEach((_, i) => map.removeLayer(layerId(id, i)));
      map.removeSource(id);
    };
  }, [map, id, styles, slot]);

  useEffect(() => {
    if (!isRemoved(map)) void map.getSource<GeoJSONSource>(id)?.setData(data);
  }, [map, id, styles, slot, data]);
  return null;
}
