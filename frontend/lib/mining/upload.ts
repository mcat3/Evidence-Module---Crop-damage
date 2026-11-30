import type { Polygon, Position } from "geojson";

export const MAX_UPLOAD_BYTES = 1_000_000;
const MAX_POINTS = 5000;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every polygon in a geometry, Feature or FeatureCollection. Other shapes are rejected, not skipped. */
function polygons(node: unknown): unknown[] {
  if (!isObject(node)) throw new Error("it is not GeoJSON");
  switch (node.type) {
    case "FeatureCollection":
      if (!Array.isArray(node.features)) throw new Error("its list of features is missing");
      return node.features.flatMap(polygons);
    case "Feature":
      return polygons(node.geometry);
    case "Polygon":
      return [node.coordinates];
    case "MultiPolygon":
      if (!Array.isArray(node.coordinates)) throw new Error("its coordinates are missing");
      return node.coordinates;
    default:
      throw new Error(typeof node.type === "string" ? `it contains a ${node.type}, not a polygon` : "it is not GeoJSON");
  }
}

function position(value: unknown): Position {
  const [lon, lat] = Array.isArray(value) ? value : [];
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) throw new Error("some of its coordinates are not numbers");
  if (Math.abs(lon) > 180 || Math.abs(lat) > 90) {
    throw new Error("its coordinates are not longitude and latitude (WGS84)");
  }
  return [lon, lat]; // drops any height
}

function ring(value: unknown): Position[] {
  if (!Array.isArray(value)) throw new Error("its coordinates are missing");
  if (value.length > MAX_POINTS) throw new Error(`it has more than ${MAX_POINTS} points`);
  const points = value.map(position);
  const first = points[0];
  const last = points[points.length - 1];
  if (points.length < 4 || first[0] !== last[0] || first[1] !== last[1]) throw new Error("its outline is not closed");
  return points;
}

/** Reads one polygon from GeoJSON text. Error messages finish the sentence "<file> can't be used because …". */
export function parseAoi(text: string): Polygon {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("it is not valid JSON");
  }
  const found = polygons(json);
  if (found.length !== 1) throw new Error(`it has ${found.length} polygons, and an analysis needs exactly one`);
  const rings = found[0];
  if (!Array.isArray(rings) || rings.length === 0) throw new Error("its coordinates are missing");
  return { type: "Polygon", coordinates: rings.map(ring) };
}
