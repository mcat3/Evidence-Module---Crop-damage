import type { Polygon, Position } from "geojson";

const MINUS = "−";

export function signed(value: number, digits = 1): string {
  const s = Math.abs(value).toFixed(digits);
  if (Number(s) === 0) return s;
  return value < 0 ? `${MINUS}${s}` : `+${s}`;
}

export function fixed(value: number, digits = 1): string {
  return value.toFixed(digits);
}

/** "46,103.11 km²" */
export const km2 = (value: number) =>
  `${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km²`;

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

export const shortHash = (h: string, n = 12) => `${h.slice(0, n)}…${h.slice(-6)}`;

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function shiftYears(iso: string, years: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return isoDate(d);
}

/** Geodesic area of a lon/lat polygon in km² (spherical excess on the WGS84 mean radius). */
export function polygonAreaKm2(poly: Polygon): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  let total = 0;
  poly.coordinates.forEach((ring, i) => {
    let sum = 0;
    for (let k = 0; k < ring.length - 1; k++) {
      const [lon1, lat1] = ring[k];
      const [lon2, lat2] = ring[k + 1];
      sum += (lon2 - lon1) * rad * (2 + Math.sin(lat1 * rad) + Math.sin(lat2 * rad));
    }
    const area = Math.abs((sum * R * R) / 2);
    total += i === 0 ? area : -area;
  });
  return total / 1e6;
}

/**
 * A point inside the polygon, even if it is curved, L-shaped or has holes. It is the middle of the widest part of the
 * polygon along its middle latitude, so for a rectangle or circle it is the centre.
 */
export function pointInside(poly: Polygon): Position {
  const lats = poly.coordinates[0].map(([, lat]) => lat);
  const middle = (Math.min(...lats) + Math.max(...lats)) / 2;
  const crossings: number[] = [];
  for (const ring of poly.coordinates) {
    for (let k = 0; k < ring.length - 1; k++) {
      const [lon1, lat1] = ring[k];
      const [lon2, lat2] = ring[k + 1];
      if ((lat1 > middle) !== (lat2 > middle)) crossings.push(lon1 + ((middle - lat1) / (lat2 - lat1)) * (lon2 - lon1));
    }
  }
  crossings.sort((a, b) => a - b);
  let best: Position = [poly.coordinates[0][0][0], middle];
  let widest = 0;
  for (let k = 0; k + 1 < crossings.length; k += 2) {
    const width = crossings[k + 1] - crossings[k];
    if (width > widest) {
      widest = width;
      best = [(crossings[k] + crossings[k + 1]) / 2, middle];
    }
  }
  return best;
}
