/**
 * A run's stages as the page shows them, and how long it should have left.
 *
 * The worker saves each stage's times and findings (`backend/mining/app/telemetry.py`), and the API adds how long earlier
 * runs of the same model took (`estimate`). Runs from before that, and APIs older than it, only have `stage`, so every
 * function here also works from that alone.
 */
import type { Job, RunEstimate, TelemetryStep } from "./api";

export interface PlanStage {
  /** The start of the stage's name, as the worker saves it. */
  match: string;
  label: string;
  kind: StageKind;
}

export type StageKind = "queue" | "ingest" | "spectral" | "classify" | "change" | "minerals" | "validate" | "package" | "upload" | "other";

const QUEUED: PlanStage = { match: "Queued", label: "Queued for worker", kind: "queue" };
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

export type RowState = "done" | "running" | "failed" | "pending";

export interface Row {
  key: string;
  label: string;
  kind: StageKind;
  state: RowState;
  /** What the worker saved, if it has started this stage. */
  step?: TelemetryStep;
  /** Seconds so far: its whole time once it has ended. */
  elapsed_s?: number;
  /** How long it usually takes, from earlier runs. */
  expected_s?: number;
}

function planFor(name: string, plan: PlanStage[]): PlanStage | undefined {
  return plan.find((s) => name.startsWith(s.match));
}

function expectedFor(stage: PlanStage | undefined, name: string | undefined, estimate: RunEstimate | null | undefined) {
  if (!estimate) return undefined;
  if (name && estimate.steps[name] !== undefined) return estimate.steps[name];
  if (!stage) return undefined;
  const key = Object.keys(estimate.steps).find((k) => k.startsWith(stage.match));
  return key === undefined ? undefined : estimate.steps[key];
}

/** Seconds between two times; `now` is the server's clock in milliseconds. */
function since(iso: string, now: number) {
  return Math.max(0, (now - Date.parse(iso)) / 1000);
}

/** Every stage, finished, running and still to come. */
export function rowsOf(job: Job, now: number): Row[] {
  const plan = planOf(job);
  const steps = job.telemetry?.steps ?? [];
  const failed = job.status === "FAILED";
  const succeeded = job.status === "SUCCESS";

  if (!steps.length) return rowsFromStage(job, plan, now);

  const rows: Row[] = [];
  let lastPlanned = -1;
  for (const step of steps) {
    const stage = planFor(step.name, plan);
    if (stage) lastPlanned = Math.max(lastPlanned, plan.indexOf(stage));
    const running = step.status === "running";
    const state: RowState = step.status === "failed" || (running && failed) ? "failed"
      : running && !succeeded ? "running" : "done";
    rows.push({
      key: step.name, label: stage?.label ?? step.name, kind: stage?.kind ?? "other", state, step,
      elapsed_s: step.duration_s ?? (running ? since(step.started_at, now) : undefined),
      expected_s: step.name === "Queued" ? undefined : expectedFor(stage, step.name, job.estimate),
    });
  }
  if (!failed && !succeeded) {
    for (const stage of plan.slice(lastPlanned + 1)) {
      rows.push({ key: stage.match, label: stage.label, kind: stage.kind, state: "pending", expected_s: expectedFor(stage, undefined, job.estimate) });
    }
  }
  return rows;
}

/** Without telemetry: the stage named in `stage` is running, the ones before it are done. */
function rowsFromStage(job: Job, plan: PlanStage[], now: number): Row[] {
  const done = job.status === "SUCCESS";
  const found = job.stage ? plan.findIndex((s) => job.stage!.startsWith(s.match)) : -1;
  const current = done ? plan.length : job.status === "PENDING" || found < 0 ? 0 : found;
  return plan.map((stage, i) => {
    const state: RowState = i < current ? "done" : i > current ? "pending" : job.status === "FAILED" ? "failed" : "running";
    const queued = i === 0 && state === "running" && job.created_at && job.server_time;
    return {
      key: stage.match, label: stage.label, kind: stage.kind, state,
      elapsed_s: queued ? since(job.created_at!, now) : undefined,
      expected_s: stage.kind === "queue" ? undefined : expectedFor(stage, undefined, job.estimate),
    };
  });
}

export interface Projection {
  /** Since the run was sent, including the queue. */
  elapsed_s: number | null;
  /** Null when there's nothing to go by. */
  remaining_s: number | null;
  /** 0-1, for the bar. */
  fraction: number | null;
  /** "stages" adds up each stage's typical time; "total" only knows how long whole runs took. */
  basis: "stages" | "total" | null;
  /** It's taking clearly longer than earlier runs did. */
  slow: boolean;
}

const SLOW = 1.5;

export function project(job: Job, rows: Row[], now: number): Projection {
  const start = job.created_at ?? job.telemetry?.started_at;
  const finished = job.status === "SUCCESS" || job.status === "FAILED";
  const total = job.telemetry?.finished_at && start ? (Date.parse(job.telemetry.finished_at) - Date.parse(start)) / 1000 : null;
  const elapsed = finished ? total : start && job.server_time ? since(start, now) : null;
  if (finished) return { elapsed_s: elapsed, remaining_s: 0, fraction: job.status === "SUCCESS" ? 1 : null, basis: null, slow: false };

  const ahead = rows.filter((r) => r.state === "running" || r.state === "pending");
  const timed = ahead.filter((r) => r.kind !== "queue");
  let remaining: number | null = null;
  let basis: Projection["basis"] = null;
  let slow = false;
  if (timed.length && timed.every((r) => r.expected_s !== undefined)) {
    basis = "stages";
    remaining = timed.reduce((sum, r) => {
      if (r.state === "running") {
        if ((r.elapsed_s ?? 0) > r.expected_s! * SLOW + 5) slow = true;
        return sum + Math.max(r.expected_s! - (r.elapsed_s ?? 0), 0);
      }
      return sum + r.expected_s!;
    }, 0);
  } else if (job.estimate?.total_s && elapsed !== null) {
    basis = "total";
    remaining = Math.max(job.estimate.total_s - elapsed, 0);
    slow = elapsed > job.estimate.total_s * SLOW;
  }
  const fraction = elapsed !== null && remaining !== null && elapsed + remaining > 0
    ? Math.min(elapsed / (elapsed + remaining), 0.99) : null;
  return { elapsed_s: elapsed, remaining_s: remaining, fraction, basis, slow };
}

/** "0.4 s", "12 s", "3 min 05 s". */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  if (seconds < 10) return Number.isInteger(seconds) ? `${seconds} s` : `${seconds.toFixed(1)} s`;
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds - m * 60);
  return s === 60 ? `${m + 1} min 00 s` : `${m} min ${String(s).padStart(2, "0")} s`;
}
