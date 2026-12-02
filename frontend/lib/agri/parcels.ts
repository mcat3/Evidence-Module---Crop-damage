import type { Polygon } from "geojson";

import type { Aoi, CropType, JobRow, JobState } from "./api";
import { fmt } from "./format";

/** Every assessment of exactly the same outline (`aoi_key`), newest first. Outlines that only overlap are separate. */
export interface Parcel {
  key: string;
  name: string;
  /** Set for the demos, which the parcels table labels. */
  demo: "demo" | "control" | null;
  aoi: Aoi | null;
  area_ha: number;
  lat: number;
  lon: number;
  runs: JobRow[];
  /** The newest assessment. */
  latest: JobRow;
}

export const CROP_LABELS: Record<CropType, string> = {
  soybean: "Soybean (Kharif)", cotton: "Cotton (Kharif)", sugarcane: "Sugarcane", wheat: "Wheat (Rabi)",
};
export const CROPS = Object.entries(CROP_LABELS) as [CropType, string][];

export type Status = "finished" | "active" | "failed";
export const STATUS_LABELS: Record<Status, string> = { finished: "Finished", active: "In progress", failed: "Failed" };
export const statusOf = (state: JobState): Status =>
  state === "COMPLETED" ? "finished" : state === "FAILED" ? "failed" : "active";

/** The demos' names in the table. Their case titles are long, and the control's mentions our notes. */
const DEMO_CASES: Record<string, { demo: NonNullable<Parcel["demo"]>; name: string }> = {
  beed_soybean_2023: { demo: "demo", name: "Beed Kharif soybean 2023" },
  beed_town_negative_control: { demo: "control", name: "Beed town centre (built-up)" },
};

/** The coordinates, as the job history used to name a parcel. */
export const place = ({ lat, lon }: { lat: number; lon: number }) => `${fmt(lat, 4)}° N, ${fmt(lon, 4)}° E`;

const created = (job: JobRow) => job.created_at ?? "";

/**
 * Groups the jobs into parcels. Jobs from an API without outlines each get their own parcel, so nothing is merged by
 * guesswork.
 */
export function parcelsOf(jobs: JobRow[]): Parcel[] {
  const groups = new Map<string, JobRow[]>();
  for (const job of jobs) {
    const key = job.aoi_key ?? `job-${job.job_id}`;
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }
  return [...groups].map(([key, runs]) => {
    runs.sort((a, b) => created(b).localeCompare(created(a)));
    const latest = runs[0];
    const seeded = runs.find((run) => run.case_id);
    const known = seeded && DEMO_CASES[seeded.case_id!];
    return {
      key, runs, latest, aoi: latest.aoi ?? null, area_ha: latest.aoi_area_ha, lat: latest.lat, lon: latest.lon,
      demo: known?.demo ?? (seeded ? "demo" : null),
      name: known?.name ?? seeded?.case_title ?? `Parcel · ${place(latest)}`,
    };
  });
}

/** The outline to submit: a single polygon as a Polygon, which is how it was drawn. */
export function submittable(aoi: Aoi): Aoi {
  return aoi.type === "MultiPolygon" && aoi.coordinates.length === 1
    ? { type: "Polygon", coordinates: aoi.coordinates[0] } satisfies Polygon : aoi;
}

/** The newest finished run, which is what opening a parcel shows. */
export const newestFinished = (parcel: Parcel) => parcel.runs.find((run) => run.status === "COMPLETED") ?? null;

// ---------------------------------------------------------------- the table

export type SortKey = "name" | "crop" | "area" | "runs" | "dates" | "created";
export const COLUMNS: Record<Exclude<SortKey, "name">, string> = {
  crop: "Crop", area: "Area", runs: "Assessments", dates: "Latest dates", created: "Last run",
};

export interface Sort {
  by: SortKey;
  descending: boolean;
}

export const DEFAULT_SORT: Sort = { by: "created", descending: true };

/** Choosing a column sorts it newest, largest or most first, or A to Z. Choosing it again reverses it. */
export const nextSort = (sort: Sort, by: SortKey): Sort =>
  ({ by, descending: sort.by === by ? !sort.descending : by !== "name" && by !== "crop" });

/** Ties are shown newest first. */
export function sortParcels(parcels: Parcel[], { by, descending }: Sort): Parcel[] {
  const value = (p: Parcel): string | number => ({
    name: p.name.toLowerCase(), crop: CROP_LABELS[p.latest.crop_type] ?? p.latest.crop_type, area: p.area_ha,
    runs: p.runs.length, dates: p.latest.target_date, created: created(p.latest),
  })[by];
  const compare = (a: Parcel, b: Parcel) => {
    const [x, y] = [value(a), value(b)];
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return order * (descending ? -1 : 1);
  };
  return [...parcels].sort((a, b) => compare(a, b) || created(b.latest).localeCompare(created(a.latest)));
}

/** Matches the name, the place, a crop or a job ID. */
export function searchParcels(parcels: Parcel[], search: string): Parcel[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return parcels;
  return parcels.filter((p) => {
    const text = [p.name, place(p), ...p.runs.flatMap((run) => [run.job_id, run.crop_type, CROP_LABELS[run.crop_type]])]
      .join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
