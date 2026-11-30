import type { Geometry, Position } from "geojson";
import { LngLatBounds, Map as MapLibreMap, setWorkerUrl, type MapOptions } from "maplibre-gl";

// MapLibre can't find its worker file once it is bundled, so the worker is bundled too and its address is set here.
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

/** Hidden layers that mark the drawing order, lowest first. Adding a layer before one puts it in that group. */
export const SLOTS = { basemap: "slot-basemap", images: "slot-images", shapes: "slot-shapes", areas: "slot-areas" } as const;
export type Slot = keyof typeof SLOTS;

/** MapLibre's zoom levels are one lower than those of 256-pixel tiles. */
export const MIN_ZOOM = 2;
export const MAX_ZOOM = 18;

const removed = new WeakSet<MapLibreMap>();

/** React can clean up a layer after its map has gone, and MapLibre throws if the map is used then. */
export const isRemoved = (map: MapLibreMap) => removed.has(map);

/** A flat, north-up map with no background yet. Throws if the browser has no WebGL. */
export function createMap(container: HTMLElement, options: Partial<MapOptions>): MapLibreMap {
  const map = new MapLibreMap({
    container,
    style: {
      version: 8,
      sources: {},
      layers: Object.values(SLOTS).map((id) => ({ id, type: "background", layout: { visibility: "none" } })),
    },
    minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM, maxPitch: 0, dragRotate: false, touchPitch: false, pitchWithRotate: false,
    attributionControl: { compact: false },
    ...options,
  });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  // Maps are drawn on a canvas, so the browser tests use this to check what is on them.
  (container as HTMLElement & { maplibre?: MapLibreMap }).maplibre = map;
  return map;
}

export function removeMap(map: MapLibreMap) {
  removed.add(map);
  map.remove();
}

export function geometryBounds(geometry: Geometry): LngLatBounds {
  const bounds = new LngLatBounds();
  const visit = (value: Position | Position[] | Position[][] | Position[][][]) => {
    if (typeof value[0] === "number") bounds.extend([value[0], value[1] as number]);
    else (value as Position[]).forEach(visit);
  };
  if (geometry.type === "GeometryCollection") geometry.geometries.forEach((part) => bounds.extend(geometryBounds(part)));
  else visit(geometry.coordinates);
  return bounds;
}
