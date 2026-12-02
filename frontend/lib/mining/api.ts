import type { FeatureCollection, Polygon } from "geojson";

export type JobState = "PENDING" | "RUNNING" | "SUCCESS" | "FAILED";
export type LatLng = [number, number];

/** The values that compare two dates are missing if there's no baseline. */
export interface Kpis {
  pit_expansion_ha?: number;
  pit_expansion_pct?: number | null;
  overburden_change_ha?: number;
  vegetation_change_ha?: number;
  vegetation_lost_to_mining_ha?: number;
  new_stockpiles_detected?: number;
  mean_confidence_pct: number;
  evidence_reliability_grade: "HIGH" | "MEDIUM" | "LOW";
  risk_flag_count?: number;
}

export interface RiskFlag {
  code: string;
  severity: "HIGH" | "MEDIUM" | "LOW";
  message: string;
  value: number;
  unit: string;
}

export interface Scene {
  scene_id: string;
  acquired: string;
  platform: string;
  catalog: string;
  aoi_cloud_pct: number;
  requested_date: string;
  mgrs_tile: string;
}

export interface ClassChange {
  class_id: number;
  baseline_ha: number;
  target_ha: number;
  change_ha: number;
  change_pct: number | null;
}

export interface Artifact {
  sha256: string;
  bytes: number;
  content_type: string;
}

export type RoleLayer = { baseline?: string; target?: string };

export interface JobResult {
  site_name: string;
  kpis: Kpis;
  risk_flags: RiskFlag[];
  risk_metrics: Record<string, number>;
  /** Null if there's no baseline. Risks aren't checked then either, so `risk_flags` being empty doesn't mean there are none. */
  change_detection: {
    per_class: Record<string, ClassChange>;
    comparable_area_ha: number;
    vegetation_lost_to_mining_ha: number;
  } | null;
  land_cover_area_ha: { baseline?: Record<string, number>; target: Record<string, number> };
  scenes: { baseline?: Scene; target: Scene };
  image_bounds_wgs84: [LatLng, LatLng];
  image_corners_wgs84?: { top_left: LatLng; top_right: LatLng; bottom_left: LatLng; bottom_right: LatLng } | null;
  class_legend: Record<string, { name: string; rgb: [number, number, number] }>;
  validation: {
    grade: string;
    reasons: string[];
    per_date: Record<string, { mean_confidence: number; median_confidence: number; low_confidence_pct: number; cloud_free_aoi_pct: number }>;
    qa_checks: { coregistration?: { shift_m: number; shift_px: number; pass: boolean }; comparable_area_pct?: number;
      /** Missing from older analyses. A null date couldn't be measured, and so can `pass`. */
      reflectance?: { impossible_land_pct: Partial<Record<"baseline" | "target", number | null>>; limit_pct: number; pass: boolean | null };
    };
  };
  hyperspectral: {
    data_source: string;
    composition: Record<string, { area_ha: number; pct_of_tagged: number }>;
    tagged_pct: number;
    pixels_analysed: number;
  };
  model: { model: string; training_strategy: string; pseudo_label_holdout_agreement: number };
  pipeline_runtime_s: number;
  evidence: { package_sha256: string; package_file_sha256: string; report_sha256: string };
  report_pages?: number | null;
  layers: {
    rgb?: RoleLayer;
    false_color?: RoleLayer;
    ndvi?: RoleLayer;
    landcover?: RoleLayer;
    landcover_polygons?: RoleLayer;
    mineral_tags?: string;
    new_stockpiles?: string;
    low_confidence?: string;
    report_pdf?: string;
    evidence_json?: string;
  };
  artifacts: Record<string, Artifact>;
}

export interface Job {
  id: string;
  status: JobState;
  stage: string | null;
  error: string | null;
  is_demo: boolean;
  /** The model that made it (`lib/mining/models.ts`). Missing from an API older than models. */
  model_id?: string;
  model_version?: string | null;
  site_name: string;
  target_date: string;
  baseline_date: string | null;
  evidence_sha256: string | null;
  aoi_geojson: Polygon | null;
  aoi_area_ha: number | null;
  result: JobResult | null;
  /** The rest are missing from an API older than run telemetry (2026-12-03). */
  created_at?: string;
  updated_at?: string;
  /** The database's clock when this was read, so a running stage is timed by the server's clock, not the browser's. */
  server_time?: string;
  /** Null for runs from before telemetry was recorded. */
  telemetry?: RunTelemetry | null;
  /** Only while waiting or running, and only once the model has finished a run before. */
  estimate?: RunEstimate | null;
}

export type StepStatus = "running" | "done" | "failed";

export interface TelemetryLogLine {
  /** Seconds since the run started. */
  t: number;
  level: "debug" | "info" | "warning" | "error" | "critical";
  msg: string;
}

/** One stage of a run (`backend/mining/app/telemetry.py`). */
export interface TelemetryStep {
  name: string;
  status: StepStatus;
  started_at: string;
  ended_at: string | null;
  duration_s: number | null;
  cpu_s?: number;
  peak_rss_mb?: number;
  rss_mb?: number | null;
  /** What it found, as the model reported it: plain JSON. */
  details: Record<string, unknown>;
  log: TelemetryLogLine[];
  log_dropped?: number;
  warnings: number;
  error?: string;
}

export interface RunTelemetry {
  version: number;
  status: "running" | "done" | "failed";
  started_at: string;
  finished_at: string | null;
  duration_s?: number;
  cpu_s?: number;
  peak_rss_mb?: number;
  worker: { host: string; pid: number; python: string; cpus: number | null; model: string };
  steps: TelemetryStep[];
}

/** How long earlier successful runs of the same model took. */
export interface RunEstimate {
  runs: number;
  /** How many of them recorded each stage's time. */
  timed_runs: number;
  total_s: number | null;
  total_range_s: [number, number] | null;
  /** Typical seconds per stage, by the stage's exact name. */
  steps: Record<string, number>;
}

export interface JobSummary {
  id: string;
  status: JobState;
  stage: string | null;
  is_demo: boolean;
  model_id?: string;
  site_name: string;
  target_date: string;
  baseline_date: string | null;
  created_at: string;
  /** The target image's ID and cloud cover (%). Null until the job has finished. */
  target_scene_id?: string | null;
  target_cloud_pct?: number | null;
}

export interface VerifyReport {
  valid: boolean;
  checks: Record<string, boolean>;
  package_sha256: string;
  artifacts_checked?: number;
  artifacts_failed?: string[];
  matches_job_record: boolean;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function detailMessage(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((d: { msg?: string; loc?: unknown[] }) => (d.msg ?? "").replace(/^Value error, /, ""))
      .filter(Boolean)
      .join("; ");
  }
  return fallback;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/mining${path}`, { cache: "no-store", ...init });
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, detailMessage(body, `${res.status} ${res.statusText}`));
  return body as T;
}

export const api = {
  demo: () => request<Job>("/demo"),
  jobs: () => request<JobSummary[]>("/jobs"),
  job: (id: string) => request<Job>(`/jobs/${id}`),
  /** Every analysis with the same outline as this one, including itself, newest first. */
  sameArea: (id: string) => request<JobSummary[]>(`/jobs/${id}/same-area`),
  verify: (id: string) => request<VerifyReport>(`/jobs/${id}/verify`),
  /** Deletes the analysis and its evidence files. The demo and running analyses can't be deleted. */
  deleteJob: (id: string) => request<null>(`/jobs/${id}`, { method: "DELETE" }),
  createJob: (payload: { aoi_geojson: Polygon; target_date: string; baseline_date: string | null; site_name: string; model_id: string }) =>
    request<Job>("/jobs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
};

export const artifactUrl = (jobId: string, name: string, download = false) =>
  `/api/mining/jobs/${jobId}/artifacts/${encodeURIComponent(name)}${download ? "?download=true" : ""}`;

const geojsonCache = new Map<string, Promise<FeatureCollection>>();

export function fetchGeoJSON(jobId: string, name: string): Promise<FeatureCollection> {
  const key = `${jobId}/${name}`;
  let hit = geojsonCache.get(key);
  if (!hit) {
    hit = fetch(artifactUrl(jobId, name)).then((r) => {
      if (!r.ok) throw new ApiError(r.status, `could not load ${name}`);
      return r.json() as Promise<FeatureCollection>;
    });
    hit.catch(() => geojsonCache.delete(key));
    geojsonCache.set(key, hit);
  }
  return hit;
}
