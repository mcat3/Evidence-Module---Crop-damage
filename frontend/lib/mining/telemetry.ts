/** Mining's stages, for the shared run telemetry in `lib/telemetry.ts`. */
import type { Job, JobState } from "./api";
import { project as projectRun, QUEUED, rowsOf as rowsOfRun, type PlanStage, type Row, type TracedRun } from "../telemetry";

export { duration, type PlanStage, type Projection, type Row, type RowState, type StageKind } from "../telemetry";

// Added by the worker for every model (`backend/mining/app/tasks.py`).
const TAIL: PlanStage[] = [
  { match: "Stage 5", label: "Evidence packaging (SHA-256 + PDF)", kind: "package" },
  { match: "Uploading", label: "Publishing to object storage", kind: "upload" },
];
const CHANGE = "Stage 3: change";

/** Mining activity's stages, in order (`core/models/mining/pipeline.py`). */
export const MINING_STAGES: PlanStage[] = [
  QUEUED,
  { match: "Stage 1", label: "STAC search & ingestion", kind: "ingest" },
  { match: "Stage 2", label: "Spectral indices & composites", kind: "spectral" },
  { match: "Stage 3: Random Forest", label: "Random Forest classification", kind: "classify" },
  { match: CHANGE, label: "Change detection & risk patterns", kind: "change" },
  { match: "Stage 3: SAM", label: "SAM hyperspectral tagging", kind: "minerals" },
  { match: "Stage 4", label: "Validation & uncertainty audit", kind: "validate" },
  ...TAIL,
];

/** The stages a run will go through. Other models' own stages are only known once they start. */
export function planOf(job: Pick<Job, "model_id" | "baseline_date">): PlanStage[] {
  if ((job.model_id ?? "mining-activity") !== "mining-activity") return [QUEUED, ...TAIL];
  return job.baseline_date ? MINING_STAGES : MINING_STAGES.filter((s) => s.match !== CHANGE); // no baseline, nothing to compare
}

const STATE: Record<JobState, TracedRun["state"]> = { PENDING: "waiting", RUNNING: "running", SUCCESS: "done", FAILED: "failed" };

export function traced(job: Job): TracedRun {
  return { ...job, state: STATE[job.status] };
}

export const rowsOf = (job: Job, now: number) => rowsOfRun(traced(job), planOf(job), now);
export const project = (job: Job, rows: Row[], now: number) => projectRun(traced(job), rows, now);
