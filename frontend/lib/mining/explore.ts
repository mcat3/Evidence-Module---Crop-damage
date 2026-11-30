import type { Geometry, Point, Polygon, Position } from "geojson";

import { request } from "./api";
import { isoDate, km2, polygonAreaKm2, shiftYears } from "./format";

/** An area of interest in Explore. Circles are turned into polygons. */
export type Area = Polygon | Point;

export interface Satellite {
  id: string;
  name: string;
  about: string;
  /** Radar images have no cloud value, so the cloud filter doesn't apply to them. */
  has_cloud: boolean;
}

/** One satellite image. Null means the catalogue has no value. */
export interface ExploreImage {
  id: string;
  satellite: string;
  collection: string;
  platform: string;
  date: string | null;
  cloud: number | null;
  geometry: Geometry | null;
  gsd: number;
  bands: number;
  sun_azimuth: number | null;
  sun_elevation: number | null;
  off_nadir: number | null;
  thumbnail: string;
  export: string;
  tiles: string;
  max_zoom: number;
  credit: string;
}

export interface ExploreFilters {
  satellite: string;
  start: string;
  end: string;
  maxCloud: number;
}

export interface SavedArea {
  id: string;
  name: string;
  geometry: Area;
  satellite: string;
  start_date: string;
  end_date: string;
  max_cloud: number;
  images: { satellite: string; id: string }[];
  updated_at: string;
}

export interface SearchRequest {
  geometry: Area;
  satellite: string;
  start_date: string;
  end_date: string;
  max_cloud: number;
}

export type AreaRequest = Omit<SavedArea, "id" | "updated_at">;

const post = <T>(path: string, body: unknown, signal?: AbortSignal) => request<T>(`/explore${path}`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
});

export const exploreApi = {
  satellites: () => request<Satellite[]>("/explore/satellites"),
  search: (search: SearchRequest, signal: AbortSignal) =>
    post<{ images: ExploreImage[]; truncated: boolean }>("/search", search, signal),
  images: (images: SavedArea["images"]) => post<{ images: ExploreImage[]; missing: string[] }>("/images", { images }),
  areas: () => request<SavedArea[]>("/explore/areas"),
  saveArea: (id: string | null, area: AreaRequest) => post<SavedArea>(id ? `/areas/${id}` : "/areas", area),
};

/** Sentinel-2 over the last 12 months, with any amount of cloud. */
export function defaultFilters(): ExploreFilters {
  const today = isoDate(new Date());
  return { satellite: "sentinel-2", start: shiftYears(today, -1), end: today, maxCloud: 100 };
}

export function dateProblem({ start, end }: ExploreFilters): string | null {
  if (!start || !end) return "Choose a start date and an end date.";
  return start > end ? "The start date must not be after the end date." : null;
}

export type ImageSort = "date" | "cloud";
export const IMAGE_SORTS: Record<ImageSort, string> = { date: "Date", cloud: "Cloud coverage" };

/** Newest or clearest first. Images with no cloud value go last. */
export function sortImages(images: ExploreImage[], order: ImageSort): ExploreImage[] {
  const newest = (a: ExploreImage, b: ExploreImage) => (b.date ?? "").localeCompare(a.date ?? "");
  return [...images].sort((a, b) => (order === "cloud" ? (a.cloud ?? 101) - (b.cloud ?? 101) : 0) || newest(a, b));
}

/** IDs are only unique within one satellite's images. */
export const imageKey = (image: { satellite: string; id: string }) => `${image.satellite}/${image.id}`;

export const imageDate = (image: ExploreImage, withTime = false) => (image.date
  ? new Date(image.date).toLocaleString(undefined, {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
    ...(withTime && { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
  })
  : "—");

export const measure = (value: number | null, unit: string, digits = 2) =>
  (value === null ? "—" : `${value.toFixed(digits)}${unit}`);

export const areaSize = (area: Area) => (area.type === "Point" ? "Point" : km2(polygonAreaKm2(area)));

/** Middle of the area's bounding box, as [longitude, latitude]. */
export function areaCenter(area: Area): Position {
  if (area.type === "Point") return area.coordinates;
  const lons = area.coordinates[0].map(([lon]) => lon);
  const lats = area.coordinates[0].map(([, lat]) => lat);
  return [(Math.min(...lons) + Math.max(...lons)) / 2, (Math.min(...lats) + Math.max(...lats)) / 2];
}

export const areaGeoJSON = (area: Area, name?: string) =>
  JSON.stringify({ type: "Feature", properties: name ? { name } : {}, geometry: area }, null, 2);

/** What the map is showing. */
export interface MapExtent {
  west: number;
  south: number;
  east: number;
  north: number;
  zoom: number;
}

export function extentPolygon({ west, south, east, north }: MapExtent): Polygon {
  const [w, e] = [Math.max(west, -180), Math.min(east, 180)];
  const [s, n] = [Math.max(south, -90), Math.min(north, 90)];
  return { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] };
}

/** True after a pan or zoom. Showing or hiding the sidebar also resizes the map, but barely moves its centre. */
export function hasMoved(a: MapExtent, b: MapExtent): boolean {
  const shift = (from: number, to: number, size: number) => Math.abs(from - to) > size * 0.04;
  return a.zoom !== b.zoom
    || shift(a.west + a.east, b.west + b.east, a.east - a.west)
    || shift(a.south + a.north, b.south + b.north, a.north - a.south);
}

/** Saves a file from the browser. */
export function saveFile(content: Blob, name: string) {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function exportJpg(image: ExploreImage) {
  const response = await fetch(image.export);
  if (!response.ok) throw new Error("The image service didn't respond. Try again in a moment.");
  saveFile(await response.blob(), `${image.id}.jpg`);
}
