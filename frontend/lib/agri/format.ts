import type { Position } from "geojson";

import type { Aoi, MetricKey } from "./api";

export const FEATURE_GROUPS: [id: string, label: string][] = [
  ["optical_sentinel2", "Optical · Sentinel-2 L2A"],
  ["sar_sentinel1", "SAR · Sentinel-1 RTC"],
  ["weather_soil_openmeteo", "Weather & soil · Open-Meteo ERA5"],
];

export const METRICS: [key: MetricKey, label: string][] = [
  ["mae_pct_points", "MAE (pp)"], ["rmse_pct_points", "RMSE (pp)"], ["nrmse_pct", "NRMSE (%)"],
  ["r2", "R²"], ["mbe_pct_points", "MBE (pp)"], ["n_samples", "n"],
];

/** [from, to) damage % and colour: the same single-hue ramp as the dossier. */
export const DAMAGE_BINS: [from: number, to: number, color: string][] = [
  [0, 5, "#cde2fb"], [5, 10, "#9ec5f4"], [10, 15, "#6da7ec"], [15, 20, "#3987e5"],
  [20, 25, "#2a78d6"], [25, 33, "#1c5cab"], [33, 50, "#184f95"], [50, 101, "#0d366b"],
];

export const damageColor = (pct: number) =>
  (DAMAGE_BINS.find(([from, to]) => pct >= from && pct < to) ?? DAMAGE_BINS[DAMAGE_BINS.length - 1])[2];

/** Up to `digits` decimals, without trailing zeros. */
export function fmt(value: number, digits = 3): string {
  const s = String(Number(value.toFixed(digits)));
  return s === "-0" ? "0" : s;
}

export const signed = (value: number, digits = 2) => `${value > 0 ? "+" : ""}${fmt(value, digits)}`;

export const shortId = (value: string) => value.slice(0, 8);

/** Copy of the area moved east, used to test duplicate detection. */
export function shiftEast(aoi: Aoi, metres: number): Aoi {
  const ring = (r: Position[]) => r.map(([lon, lat]) => [lon + metres / (111320 * Math.cos((lat * Math.PI) / 180)), lat]);
  return aoi.type === "Polygon"
    ? { type: "Polygon", coordinates: aoi.coordinates.map(ring) }
    : { type: "MultiPolygon", coordinates: aoi.coordinates.map((polygon) => polygon.map(ring)) };
}
