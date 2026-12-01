import type { JobState, JobSummary } from "./api";
import type { SavedArea, Satellite } from "./explore";

export type AoiKind = "analysis" | "saved";
export const KIND_LABELS: Record<AoiKind, string> = { analysis: "Analysis", saved: "Saved in Explore" };

/** One row of the AOIs page: a mining analysis, or an AOI saved in Explore. Null means there's no value. */
export interface AoiRow {
  id: string;
  kind: AoiKind;
  name: string;
  status: JobState;
  isDemo: boolean;
  satellite: string | null;
  from: string | null;
  to: string;
  cloud: number | null;
  created: string;
}

/** Scene IDs start with the satellite: "S2B_44QPK_…" is Sentinel-2B. */
export function satelliteName(sceneId: string | null | undefined): string | null {
  const match = /^S2([A-Z])_/.exec(sceneId ?? "");
  return match ? `Sentinel-2${match[1]}` : null;
}

export const satelliteNames = (area: SavedArea, satellites: Satellite[]) =>
  [...new Set(area.images.map(({ satellite }) => satellites.find((s) => s.id === satellite)?.name ?? satellite))].join(", ");

export function aoiRows(jobs: JobSummary[], areas: SavedArea[], satellites: Satellite[]): AoiRow[] {
  return [
    ...jobs.map((job): AoiRow => ({
      id: job.id, kind: "analysis", name: job.site_name, status: job.status, isDemo: job.is_demo,
      satellite: satelliteName(job.target_scene_id), from: job.baseline_date, to: job.target_date,
      cloud: job.target_cloud_pct ?? null, created: job.created_at,
    })),
    ...areas.map((area): AoiRow => ({
      id: area.id, kind: "saved", name: area.name, status: "SUCCESS", isDemo: false,
      satellite: satelliteNames(area, satellites) || null, from: area.start_date, to: area.end_date,
      cloud: null, created: area.created_at ?? area.updated_at,
    })),
  ];
}

// ---------------------------------------------------------------- filters

export type StatusFilter = "all" | "finished" | "active" | "failed";
export const STATUS_LABELS: Record<Exclude<StatusFilter, "all">, string> = {
  finished: "Finished", active: "In progress", failed: "Failed",
};

export interface AoiFilters {
  kind: AoiKind | "all";
  status: StatusFilter;
  /** Earliest and latest end date, as YYYY-MM-DD, or "" for no limit. For an analysis, this is its target date. */
  from: string;
  to: string;
  /** Highest cloud cover (%) to show. 100 also shows AOIs that have no cloud value. */
  maxCloud: number;
}

export const NO_FILTERS: AoiFilters = { kind: "all", status: "all", from: "", to: "", maxCloud: 100 };

export const hasFilters = (f: AoiFilters) =>
  f.kind !== "all" || f.status !== "all" || !!f.from || !!f.to || f.maxCloud < 100;

export const statusOf = (status: JobState): Exclude<StatusFilter, "all"> =>
  (status === "SUCCESS" ? "finished" : status === "FAILED" ? "failed" : "active");

export function filterAois(rows: AoiRow[], f: AoiFilters, search: string): AoiRow[] {
  const text = search.trim().toLowerCase();
  return rows.filter((row) => row.name.toLowerCase().includes(text)
    && (f.kind === "all" || row.kind === f.kind)
    && (f.status === "all" || statusOf(row.status) === f.status)
    && (!f.from || row.to >= f.from)
    && (!f.to || row.to <= f.to)
    && (f.maxCloud >= 100 || (row.cloud !== null && row.cloud <= f.maxCloud)));
}

// ---------------------------------------------------------------- columns and sorting

export type Column = "kind" | "satellite" | "dates" | "cloud" | "created";
/** The columns after the name. */
export const COLUMNS: Record<Column, string> = {
  kind: "Type", satellite: "Satellite", dates: "Dates", cloud: "Cloud cover", created: "Created On",
};

/** The columns that can be sorted. "dates" sorts by end date. */
export type SortKey = "name" | "dates" | "cloud" | "created";
const SORT_KEYS: string[] = ["name", "dates", "cloud", "created"] satisfies SortKey[];
export const isSortKey = (column: string): column is SortKey => SORT_KEYS.includes(column);

export interface Sort {
  by: SortKey;
  descending: boolean;
}

export const DEFAULT_SORT: Sort = { by: "created", descending: true };

/** Choosing a column sorts it newest first, A to Z or clearest first. Choosing it again reverses it. */
export const nextSort = (sort: Sort, by: SortKey): Sort =>
  ({ by, descending: sort.by === by ? !sort.descending : by === "created" || by === "dates" });

/** AOIs with no cloud value always go last. Ties are shown newest first. */
export function sortAois(rows: AoiRow[], { by, descending }: Sort): AoiRow[] {
  const compare = (a: AoiRow, b: AoiRow) => {
    if (by === "cloud") {
      if (a.cloud === null || b.cloud === null) return Number(a.cloud === null) - Number(b.cloud === null);
      return (a.cloud - b.cloud) * (descending ? -1 : 1);
    }
    const value = (row: AoiRow) => ({ created: row.created, name: row.name, dates: row.to })[by];
    return value(a).localeCompare(value(b)) * (descending ? -1 : 1);
  };
  return [...rows].sort((a, b) => compare(a, b) || b.created.localeCompare(a.created));
}

// ---------------------------------------------------------------- comparing images

export type CompareMode = "single" | "swipe" | "timeline";
export const COMPARE_LABELS: Record<CompareMode, string> = { single: "Single", swipe: "Swipe", timeline: "Timeline" };

/** One image on the timeline. */
export interface Frame {
  key: string;
  date: string;
  /** For example "Target · Sentinel-2B · 0.00% cloud". */
  detail: string;
}

// ---------------------------------------------------------------- links

export type Tool = "overview" | "scenes" | "visualization" | "analysis" | "layers" | "report";
export const TOOLS: Record<Tool, string> = {
  overview: "Overview", scenes: "Scenes", visualization: "Visualization", analysis: "Analysis", layers: "Layers", report: "Report",
};
export const isTool = (value: string | null): value is Tool => value !== null && value in TOOLS;

/** "YYYY-MM-DD", or a full time, as "30 Nov 2026". Dates are UTC. */
export const showDay = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
