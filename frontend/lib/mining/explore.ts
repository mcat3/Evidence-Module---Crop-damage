import type { Geometry, Point, Polygon, Position } from "geojson";

import { requestAt, type JobSummary } from "./api";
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
  /** Where its crop to the AOI is. Missing if it hasn't been cropped. */
  cropUrl?: string;
}

type ImageRef = SavedArea["images"][number];

export type Frequency = "all" | "daily" | "weekly" | "monthly" | "custom";
export const FREQUENCIES: Record<Frequency, string> = {
  all: "All", daily: "Daily", weekly: "Weekly", monthly: "Monthly", custom: "Custom",
};
export const MAX_FREQUENCY_DAYS = 365;
export const DEFAULT_FREQUENCY_DAYS = 10;

export interface ExploreFilters {
  satellite: string;
  start: string;
  end: string;
  maxCloud: number;
  frequency: Frequency;
  /** Only used, and sent, when the frequency is custom. */
  frequencyDays: number;
}

export interface SavedArea {
  id: string;
  name: string;
  geometry: Area;
  satellite: string;
  start_date: string;
  end_date: string;
  max_cloud: number;
  frequency: Frequency;
  frequency_days: number | null;
  images: { satellite: string; id: string }[];
  created_at?: string;
  updated_at: string;
  /** Agriculture only: the key its assessments are grouped by, its size, and its centre. */
  aoi_key?: string;
  area_ha?: number;
  lat?: number;
  lon?: number;
}

export interface SearchRequest {
  geometry: Area;
  satellite: string;
  start_date: string;
  end_date: string;
  max_cloud: number;
  frequency: Frequency;
  frequency_days: number | null;
}

export type AreaRequest = Omit<SavedArea, "id" | "created_at" | "updated_at">;

/**
 * Explore's API. Mining's is at `/api/mining/explore`, and Agriculture's at `/api/agri/explore`, which offers only the
 * satellites its assessment reads and snaps outlines the way its assessments do.
 */
export function createExploreApi(base: string) {
  const request = <T>(path: string, init?: RequestInit) => requestAt<T>(base, path, init);
  const post = <T>(path: string, body: unknown, signal?: AbortSignal) => request<T>(`/explore${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  const CROPS = `${base}/explore/crops`;
  return {
    satellites: () => request<Satellite[]>("/explore/satellites"),
    search: (search: SearchRequest, signal: AbortSignal) =>
      post<{ images: ExploreImage[]; truncated: boolean; checked: number }>("/search", search, signal),
    /** With an area, each image also gets the link to its saved crop. */
    images: async (images: ImageRef[], geometry?: Area) => {
      const reply = await post<{ images: (ExploreImage & { crop?: string | null })[]; missing: string[] }>("/images", { images, geometry });
      return {
        missing: reply.missing,
        images: reply.images.map(({ crop, ...image }): ExploreImage => (crop ? { ...image, cropUrl: `${CROPS}/${crop}` } : image)),
      };
    },
    /** Crops an image to the area and stores the result, unless that's already been done. */
    storeCrop: ({ satellite, id }: ImageRef, geometry: Area, signal: AbortSignal) =>
      post<{ crop: string }>("/crops", { satellite, id, geometry }, signal),
    /** The crop that saving would store, as a PNG. Nothing is stored. */
    previewCrop: async ({ satellite, id }: ImageRef, geometry: Area, signal?: AbortSignal) => {
      const reply = await fetch(`${CROPS}/preview`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ satellite, id, geometry }), signal,
      });
      if (reply.ok) return reply.blob();
      const problem = await reply.json().catch(() => null) as { detail?: unknown } | null;
      throw new Error(typeof problem?.detail === "string" ? problem.detail : "The image couldn't be cropped. Try again in a moment.");
    },
    areas: () => request<SavedArea[]>("/explore/areas"),
    /** Every analysis with the same outline as this saved AOI, newest first. */
    analyses: (id: string) => request<JobSummary[]>(`/explore/areas/${id}/analyses`),
    deleteArea: (id: string) => request<null>(`/explore/areas/${id}`, { method: "DELETE" }),
    /** Changes only the name. */
    renameArea: (id: string, name: string) => request<SavedArea>(`/explore/areas/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }),
    }),
    saveArea: (id: string | null, area: AreaRequest) => post<SavedArea>(id ? `/areas/${id}` : "/areas", area),
    /** Where a stored crop is. */
    cropUrl: (key: string) => `${CROPS}/${key}`,
  };
}

export type ExploreApi = ReturnType<typeof createExploreApi>;

export const exploreApi = createExploreApi("/api/mining");

/** Every Sentinel-2 image from the last 12 months, with any amount of cloud. */
export function defaultFilters(): ExploreFilters {
  const today = isoDate(new Date());
  return {
    satellite: "sentinel-2", start: shiftYears(today, -1), end: today, maxCloud: 100,
    frequency: "all", frequencyDays: DEFAULT_FREQUENCY_DAYS,
  };
}

/** The filters as the API expects them. */
export const filterRequest = (f: ExploreFilters) => ({
  satellite: f.satellite, start_date: f.start, end_date: f.end, max_cloud: f.maxCloud,
  frequency: f.frequency, frequency_days: f.frequency === "custom" ? f.frequencyDays : null,
});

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

export function areaBounds(area: Area) {
  const points = area.type === "Point" ? [area.coordinates] : area.coordinates[0];
  const [lons, lats] = [points.map(([lon]) => lon), points.map(([, lat]) => lat)];
  return { west: Math.min(...lons), south: Math.min(...lats), east: Math.max(...lons), north: Math.max(...lats) };
}

/** Middle of the area's bounding box, as [longitude, latitude]. */
export function areaCenter(area: Area): Position {
  const { west, south, east, north } = areaBounds(area);
  return [(west + east) / 2, (south + north) / 2];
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

/** Saves the crop as a PNG, because JPGs can't be transparent outside the outline. Without an area, saves a JPG preview. */
export async function exportImage(image: ExploreImage, area: Area | null, api: ExploreApi = exploreApi) {
  if (area?.type === "Polygon" && !image.cropUrl) {
    return saveFile(await api.previewCrop(image, area), `${image.id}_cropped.png`);
  }
  const response = await fetch(image.cropUrl ?? image.export);
  if (!response.ok) throw new Error("The image couldn't be downloaded. Try again in a moment.");
  saveFile(await response.blob(), image.cropUrl ? `${image.id}_cropped.png` : `${image.id}.jpg`);
}
