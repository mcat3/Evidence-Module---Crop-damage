import type { JobSummary } from "./api";

export type StatusFilter = "all" | "finished" | "active" | "failed";
export type SortOrder = "added" | "image" | "cloud";

export interface JobFilters {
  /** Earliest and latest target date, as YYYY-MM-DD, or "" for no limit. */
  from: string;
  to: string;
  status: StatusFilter;
  /** Highest cloud cover (%) to show. 100 also shows jobs that have no cloud value yet. */
  maxCloud: number;
}

export const NO_FILTERS: JobFilters = { from: "", to: "", status: "all", maxCloud: 100 };

export const SORT_LABELS: Record<SortOrder, string> = {
  added: "Date added", image: "Target date", cloud: "Cloud cover",
};

export const hasFilters = (f: JobFilters) => !!f.from || !!f.to || f.status !== "all" || f.maxCloud < 100;

const STATUS: Record<StatusFilter, (job: JobSummary) => boolean> = {
  all: () => true,
  finished: (job) => job.status === "SUCCESS",
  active: (job) => job.status === "PENDING" || job.status === "RUNNING",
  failed: (job) => job.status === "FAILED",
};

export function filterJobs(jobs: JobSummary[], f: JobFilters): JobSummary[] {
  return jobs.filter((job) => STATUS[f.status](job)
    && (!f.from || job.target_date >= f.from)
    && (!f.to || job.target_date <= f.to)
    && (f.maxCloud >= 100 || (job.target_cloud_pct != null && job.target_cloud_pct <= f.maxCloud)));
}

const newest = (a: string, b: string) => b.localeCompare(a);

const ORDER: Record<SortOrder, (a: JobSummary, b: JobSummary) => number> = {
  added: () => 0,
  image: (a, b) => newest(a.target_date, b.target_date),
  // Clearest first. Jobs without a value go last.
  cloud: (a, b) => (a.target_cloud_pct ?? 101) - (b.target_cloud_pct ?? 101),
};

/** Ties are shown newest first. */
export function sortJobs(jobs: JobSummary[], order: SortOrder): JobSummary[] {
  return [...jobs].sort((a, b) => ORDER[order](a, b) || newest(a.created_at, b.created_at));
}

/** Scene IDs start with the satellite: "S2B_44QPK_…" is Sentinel-2B. */
export function satelliteName(sceneId: string | null | undefined): string | null {
  const match = /^S2([A-Z])_/.exec(sceneId ?? "");
  return match ? `Sentinel-2${match[1]}` : null;
}
