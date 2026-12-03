/** Agriculture's stages, for the shared run telemetry in `lib/telemetry.ts`. */
import type { JobDetail, JobState } from "./api";
import { QUEUED, type PlanStage, type TracedRun } from "../telemetry";

/**
 * In order. The names are the ones the worker saves: `STAGE_*` in `core/models/agri/pipelines/feature_extraction/
 * features.py` and `assessment/assess.py`, then `backend/worker/tasks.py`.
 */
export const AGRI_STAGES: PlanStage[] = [
  QUEUED,
  { match: "Land cover", label: "Land cover check (ESA WorldCover)", kind: "landcover" },
  { match: "Sentinel-2", label: "Sentinel-2 optical images", kind: "optical" },
  { match: "Sentinel-1", label: "Sentinel-1 radar images", kind: "radar" },
  { match: "Open-Meteo", label: "Weather & soil (Open-Meteo)", kind: "weather" },
  { match: "17-feature", label: "17-feature vector", kind: "features" },
  { match: "Damage model", label: "Damage model (Random Forest)", kind: "predict" },
  { match: "Signing", label: "Signing package (SHA-256 + HMAC)", kind: "package" },
  { match: "Storing", label: "Storing evidence & dossier", kind: "upload" },
];

const STATE: Record<JobState, TracedRun["state"]> = { PENDING: "waiting", RUNNING: "running", COMPLETED: "done", FAILED: "failed" };

export function traced(job: JobDetail): TracedRun {
  return { ...job, state: STATE[job.status] };
}
