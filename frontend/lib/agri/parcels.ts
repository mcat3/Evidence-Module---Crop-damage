import type { Polygon } from "geojson";

import type { SavedArea } from "@/lib/mining/explore";
import type { Aoi, CropType, JobRow, JobState } from "./api";
import { fmt } from "./format";

/**
 * Every assessment of exactly the same outline (`aoi_key`), newest first, and the parcel saved in Explore with that
 * outline, if any. Outlines that only overlap are separate.
 */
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
  /** The newest assessment. Null for a parcel saved in Explore that hasn't been assessed. */
  latest: JobRow | null;
  /** Saved in Explore, with the images chosen for it. */
  saved: SavedArea | null;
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
/** When it was last assessed, or saved if it never has been. */
export const lastActivity = (p: Parcel) => (p.latest ? created(p.latest) : p.saved?.updated_at ?? "");

/**
 * Groups the jobs into parcels, with the parcels saved in Explore. Jobs from an API without outlines each get their own
 * parcel, so nothing is merged by guesswork. If two saved parcels have the same outline, the newest is used.
 */
export function parcelsOf(jobs: JobRow[], areas: SavedArea[] = []): Parcel[] {
  const groups = new Map<string, JobRow[]>();
  for (const job of jobs) {
    const key = job.aoi_key ?? `job-${job.job_id}`;
    groups.set(key, [...(groups.get(key) ?? []), job]);
  }
  const savedBy = new Map<string, SavedArea>();
  for (const area of [...areas].sort((a, b) => a.updated_at.localeCompare(b.updated_at))) {
    if (area.aoi_key && area.geometry.type === "Polygon") savedBy.set(area.aoi_key, area);
  }
  const parcels = [...groups].map(([key, runs]): Parcel => {
    runs.sort((a, b) => created(b).localeCompare(created(a)));
    const latest = runs[0];
    const seeded = runs.find((run) => run.case_id);
    const known = seeded && DEMO_CASES[seeded.case_id!];
    const saved = savedBy.get(key) ?? null;
    return {
      key, runs, latest, saved, aoi: latest.aoi ?? null, area_ha: latest.aoi_area_ha, lat: latest.lat, lon: latest.lon,
      demo: known?.demo ?? (seeded ? "demo" : null),
      name: known?.name ?? seeded?.case_title ?? saved?.name ?? `Parcel · ${place(latest)}`,
    };
  });
  for (const [key, saved] of savedBy) {
    if (groups.has(key)) continue;
    parcels.push({
      key, runs: [], latest: null, saved, aoi: saved.geometry as Polygon, area_ha: saved.area_ha ?? 0,
      lat: saved.lat ?? 0, lon: saved.lon ?? 0, demo: null, name: saved.name,
    });
  }
  return parcels;
}

/** The outline to submit: a single polygon as a Polygon, which is how it was drawn. */
export function submittable(aoi: Aoi): Aoi {
  return aoi.type === "MultiPolygon" && aoi.coordinates.length === 1
    ? { type: "Polygon", coordinates: aoi.coordinates[0] } satisfies Polygon : aoi;
}

/** The newest finished run, which is what opening a parcel shows. */
export const newestFinished = (parcel: Parcel) => parcel.runs.find((run) => run.status === "COMPLETED") ?? null;

/** The run that opening a parcel shows: the one asked for, the newest finished, or the newest. Null if there are none. */
export const runToShow = (parcel: Parcel, jobId?: string | null) =>
  (jobId && parcel.runs.find((run) => run.job_id === jobId)) || newestFinished(parcel) || parcel.latest;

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
    name: p.name.toLowerCase(), crop: p.latest ? CROP_LABELS[p.latest.crop_type] ?? p.latest.crop_type : "",
    area: p.area_ha, runs: p.runs.length, dates: p.latest?.target_date ?? "", created: lastActivity(p),
  })[by];
  const compare = (a: Parcel, b: Parcel) => {
    const [x, y] = [value(a), value(b)];
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return order * (descending ? -1 : 1);
  };
  return [...parcels].sort((a, b) => compare(a, b) || lastActivity(b).localeCompare(lastActivity(a)));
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
