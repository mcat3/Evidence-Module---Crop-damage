import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { RunEstimate, RunTelemetry } from "../telemetry";
import type { ChosenScenes } from "./explore";

export type Aoi = Polygon | MultiPolygon;
export type CropType = "soybean" | "cotton" | "sugarcane" | "wheat";
export type JobState = "PENDING" | "RUNNING" | "COMPLETED" | "FAILED";

/** A missing value. It is always shown as NOT MEASURED with its reason, never as blank or zero. */
export interface NotMeasured {
  status: "NOT_MEASURED";
  reason: string;
  detail?: string | null;
}

export interface Measured<T = number> {
  status: "MEASURED";
  value: T;
  unit?: string;
}

export type Value<T = number> = Measured<T> | NotMeasured;

export function isNotMeasured(v: unknown): v is NotMeasured {
  return typeof v === "object" && v !== null && (v as { status?: unknown }).status === "NOT_MEASURED";
}

export interface AssessRequest {
  aoi: Aoi;
  baseline_date: string;
  target_date: string;
  crop_type: CropType;
  force_recompute?: boolean;
  /** Images chosen in Explore, which the assessment reads instead of searching near the dates. */
  chosen_scenes?: ChosenScenes;
}

export type FeatureRow = { name: string; group: string; index: number; unit: string } & (Measured | NotMeasured);

export type MetricKey = "mae_pct_points" | "rmse_pct_points" | "nrmse_pct" | "r2" | "mbe_pct_points" | "n_samples";
export type Metrics = Partial<Record<MetricKey, number>>;

export interface PixelDamage {
  status: "MEASURED";
  pixels_in_aoi?: number;
  pixels_predicted?: number;
  damage_pct_mean?: number;
  damage_pct_median?: number;
  damage_pct_p10?: number;
  damage_pct_p90?: number;
  share_pixels_ge_33pct?: number;
  not_measured_pixel_groups?: ({ group: string; pixels: number; status: "NONE" } | (NotMeasured & { group: string; pixels: number }))[];
  grid: {
    crs: string;
    width?: number;
    height?: number;
    pixel_size_m?: number;
    transform: [number, number, number, number, number, number];
    /** A damage %, "OUTSIDE_AOI", or "NOT_MEASURED:<reason>". */
    values_damage_pct: (number | string)[][];
  };
}

export interface GroundTruth {
  status: "MEASURED";
  ground_truth_loss_pct: number;
  predicted_loss_pct: number;
  absolute_error_pct_points: number;
  signed_error_pct_points?: number;
  rmse_r2_nrmse: NotMeasured;
}

/** A day of weather. Any value can be missing, and then says so. */
export interface WeatherDay {
  date: string;
  precip_mm: number | NotMeasured;
  tmax_c: number | NotMeasured;
  tmin_c: number | NotMeasured;
  vpd_kpa: number | NotMeasured;
  sm_7_28_m3: number | NotMeasured;
}

/** One satellite image used for one date, or why there wasn't one. */
export type Acquisition = ({
  status: "MEASURED";
  scene_id: string;
  acquired: string;
  offset_days: number;
  clear_fraction: number;
  source_api: string;
  relative_orbit?: number;
  orbit_state?: string;
  platform?: string;
  processing_baseline?: string;
  tile_cloud_cover_pct?: number;
  /** How Sentinel-2's +1000 offset was decided. Only in assessments run after 2026-12-03. */
  radiometry?: {
    offset: number;
    decided_by: string;
    catalogue_label: boolean | "missing";
    darkest_blue_p1?: number;
    impossible_reflectance_pct: number | string;
    impossible_reflectance_limit_pct: number;
  };
} | (NotMeasured & { best_clear_fraction?: number | null; candidates_evaluated?: unknown[] })) & {
  requested_date?: string;
  /** "chosen" if it was chosen in Explore and read as given, "pipeline" if the assessment searched near the date.
   *  Missing from assessments run before 2026-12-03. */
  selection?: "chosen" | "pipeline";
  /** The image chosen, which is the only one tried. */
  chosen_scene_id?: string;
};

/** What the evidence says about the parcel, its images and its weather. Every part is optional, so older packages open. */
export interface EvidenceDetails {
  request?: { aoi_area_ha?: number; aoi_centroid?: { lat: number; lon: number } };
  landcover_check?: NotMeasured | {
    status: "MEASURED";
    cropland_fraction: number;
    min_cropland_fraction_required: number;
    is_cropland_aoi: boolean;
    class_pixel_counts: Record<string, number>;
    source: string;
    crop_type_verification?: string;
  };
  not_measured_audit?: { feature: string; group: string; reason: string; detail?: string }[];
  out_of_calibration_range?: { feature: string; value: number; calibration_p01: number; calibration_p99: number }[];
  provenance?: {
    pixel_groups?: { aoi_pixels?: number; pixel_size_m?: number; analysis_crs?: string };
    sentinel2?: { baseline?: Acquisition; target?: Acquisition };
    sentinel1?: { baseline?: Acquisition; target?: Acquisition };
    weather?: NotMeasured | {
      status: "MEASURED"; source_api: string; grid_lat: number; grid_lon: number; elevation_m?: number; daily_timeline: WeatherDay[];
    };
  };
}

export interface Evidence extends EvidenceDetails {
  case?: { case_id?: string; title?: string };
  generated_at?: string;
  schema_version?: string;
  payload_sha256?: string;
  features: FeatureRow[];
  missingness: {
    measured: number; not_measured: number; features_total: number; missingness_rate?: number;
    by_group?: Record<string, { features: number; not_measured: number }>;
  };
  parcel_prediction: {
    damage_pct: Value;
    estimated_yield_loss_t_ha: Value;
    meets_33pct_loss_threshold: boolean | NotMeasured;
    reference_yield_t_ha: number;
    reference_yield_source?: string;
    imputation_method?: string;
    imputed_features?: string[];
    tree_ensemble_spread_pct?: { p10: number; p90: number; note?: string };
  };
  calibration_holdout_metrics: {
    label_provenance: string;
    limitations?: string[];
    complete_feature_metrics: Metrics;
    request_pattern_metrics: Metrics & { imputed_features: string[] };
    split: { method: string; test_locations: string[]; test_fraction_of_locations?: number; train_locations?: string[] };
    definitions: { nrmse: string; mbe: string; units?: string };
    metrics_by_missingness_pattern?: Record<string, Metrics>;
  };
  parcel_ground_truth_metrics: GroundTruth | NotMeasured;
  pixel_level_damage: PixelDamage | NotMeasured;
  disclosures: string[];
}

export interface Envelope {
  /** The package's SHA-256 and signature. Missing from stand-in replies in tests. */
  integrity?: {
    package_sha256: string;
    canonicalization?: string;
    signature?: { algorithm: string; key_id: string; value: string };
  };
  /** The API's check when it served the package. */
  verification?: { verified: boolean; checks?: Record<string, boolean> };
  package: {
    package_type?: string;
    canonical_aoi: Aoi;
    evidence: Evidence;
    job: {
      job_id: string;
      crop_type: CropType;
      baseline_date: string;
      target_date: string;
      aoi_area_ha: number;
      source: string;
      request_fingerprint: string;
      created_at?: string;
      supersedes_job_id?: string;
    };
  };
}

export interface DedupMatch {
  match_type: string;
  overlap_pct_of_request: number;
  overlap_pct_of_existing: number;
  baseline_offset_days: number;
  target_offset_days: number;
}

/** Every field is optional: this also covers error responses. */
export interface AssessBody {
  job_id?: string;
  overlapping_job_id?: string;
  request_fingerprint?: string;
  deduplication_status?: string;
  evidence_status?: string;
  match?: DedupMatch | null;
  superseded_match?: DedupMatch | null;
  evidence_package?: Envelope | null;
  integrity?: { verified: boolean } | null;
  error?: string;
  detail?: string | { message?: string; error?: string } | { loc?: (string | number)[]; msg: string }[];
}

export interface VerifyBody {
  verified?: boolean;
  checked_at?: string;
  checks?: Record<string, boolean>;
  recomputed_sha256?: string;
  database_sha256?: string;
  error?: string;
  status?: string;
  detail?: string;
}

/** 200: the evidence. 202, 4xx or 5xx: the job's state or an error. */
export interface PendingBody {
  status?: string;
  error?: string;
  detail?: string;
  job?: { error?: string };
}

export interface JobRow {
  job_id: string;
  status: JobState;
  source: string;
  crop_type: CropType;
  baseline_date: string;
  target_date: string;
  aoi_area_ha: number;
  lat: number;
  lon: number;
  /** The outline, rounded to 9 decimals. Missing from an API older than the parcels table. */
  aoi?: Aoi;
  /** The same for every job on exactly the same outline. */
  aoi_key?: string;
  created_at?: string;
  completed_at?: string;
  /** Only for the jobs the demos were seeded as. */
  case_id?: string;
  case_title?: string;
  /** Images chosen in Explore. Missing when the pipeline picked them all. */
  chosen_scenes?: ChosenScenes;
}

/** `GET /jobs/{id}`: the job, and how its run is going. The run fields are missing from an API older than them. */
export interface JobDetail extends Omit<JobRow, "lat" | "lon"> {
  error?: string;
  updated_at?: string;
  /** The stage the worker last started. */
  stage?: string;
  /** The database's clock when this was read. */
  server_time?: string;
  /** Each stage's times and findings. Missing for jobs from before it was recorded, and for demos. */
  telemetry?: RunTelemetry;
  /** Only while waiting or running: how long earlier live runs took. */
  estimate?: RunEstimate | null;
}

export interface DemoCase {
  case_id: string;
  title: string;
  request: Omit<AssessRequest, "aoi"> & { aoi: Aoi | Feature<Aoi> };
}

export interface ApiResult<T> {
  /** HTTP status, or 0 if there was no response. */
  status: number;
  body: T;
}

/** Never throws, because the HTTP status is part of what this dashboard shows. */
async function call<T>(path: string, body?: unknown): Promise<ApiResult<T>> {
  let res: Response;
  try {
    res = await fetch(`/api/agri${path}`, body === undefined ? { cache: "no-store" } : {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
  } catch {
    return { status: 0, body: { error: "No response from the dashboard server" } as T };
  }
  const parsed = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
  return { status: res.status, body: parsed as T };
}

const id = encodeURIComponent;

export const api = {
  assess: (request: AssessRequest) => call<AssessBody>("/assess", request),
  evidence: (jobId: string) => call<Envelope | PendingBody>(`/evidence/${id(jobId)}/json`),
  verify: (jobId: string) => call<VerifyBody>(`/evidence/${id(jobId)}/verify`),
  jobs: () => call<JobRow[]>("/jobs?limit=500"),
  job: (jobId: string) => call<JobDetail>(`/jobs/${id(jobId)}`),
  demoCases: () => call<DemoCase[]>("/demo/cases"),
};

export const dossierUrl = (jobId: string) => `/api/agri/evidence/${id(jobId)}/html`;

export function errorMessage(body: AssessBody | PendingBody | VerifyBody): string {
  const { detail } = body;
  if (Array.isArray(detail)) return detail.map((d) => `${(d.loc ?? []).slice(1).join(".")}: ${d.msg}`).join("; ");
  if (typeof detail === "string") return detail;
  return detail?.message ?? detail?.error ?? body.error ?? "Unknown error";
}
