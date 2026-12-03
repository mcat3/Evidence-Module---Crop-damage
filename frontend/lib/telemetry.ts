/**
 * A run's stages as the page shows them, and how long it should have left. Both apps use it: Mining
 * (`lib/mining/telemetry.ts`) and Agriculture (`lib/agri/telemetry.ts`) each list their own stages.
 *
 * The worker saves each stage's times and findings (`core/telemetry.py`), and the API adds how long earlier runs took
 * (`estimate`). Runs from before that, and APIs older than it, only have a status (and Mining a `stage`), so everything
 * here also works without telemetry.
 */

export type StepStatus = "running" | "done" | "failed";

export interface TelemetryLogLine {
  /** Seconds since the run started. */
  t: number;
  level: "debug" | "info" | "warning" | "error" | "critical";
  msg: string;
}

/** One stage of a run. */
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

/** How long earlier successful runs took. */
export interface RunEstimate {
  runs: number;
  /** How many of them recorded each stage's time. */
  timed_runs: number;
  total_s: number | null;
  total_range_s: [number, number] | null;
  /** Typical seconds per stage, by the stage's exact name. */
  steps: Record<string, number>;
}

/** What both apps' jobs have in common, for this file. */
export interface TracedRun {
  state: "waiting" | "running" | "done" | "failed";
  /** The stage the API last named. Only used without telemetry. */
  stage?: string | null;
  created_at?: string;
  /** The database's clock when this was read. */
  server_time?: string;
  telemetry?: RunTelemetry | null;
  estimate?: RunEstimate | null;
}

export type StageKind =
  | "queue" | "ingest" | "spectral" | "classify" | "change" | "minerals" | "validate" | "package" | "upload"
  | "landcover" | "optical" | "radar" | "weather" | "features" | "predict" | "other";

export interface PlanStage {
  /** The start of the stage's name, as the worker saves it. */
  match: string;
  label: string;
  kind: StageKind;
}

export const QUEUED: PlanStage = { match: "Queued", label: "Queued for worker", kind: "queue" };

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

/** Every stage, finished, running and still to come. `plan` lists the stages in order. */
export function rowsOf(run: TracedRun, plan: PlanStage[], now: number): Row[] {
  const steps = run.telemetry?.steps ?? [];
  const failed = run.state === "failed";
  const succeeded = run.state === "done";

  if (!steps.length) return rowsFromStage(run, plan, now);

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
      expected_s: step.name === "Queued" ? undefined : expectedFor(stage, step.name, run.estimate),
    });
  }
  if (!failed && !succeeded) {
    for (const stage of plan.slice(lastPlanned + 1)) {
      rows.push({ key: stage.match, label: stage.label, kind: stage.kind, state: "pending", expected_s: expectedFor(stage, undefined, run.estimate) });
    }
  }
  return rows;
}

/** Without telemetry: the stage named in `stage` is running (the first, if none is), the ones before it are done. */
function rowsFromStage(run: TracedRun, plan: PlanStage[], now: number): Row[] {
  const done = run.state === "done";
  const found = run.stage ? plan.findIndex((s) => run.stage!.startsWith(s.match)) : -1;
  const current = done ? plan.length : run.state === "waiting" || found < 0 ? 0 : found;
  return plan.map((stage, i) => {
    const state: RowState = i < current ? "done" : i > current ? "pending" : run.state === "failed" ? "failed" : "running";
    const queued = i === 0 && state === "running" && run.created_at && run.server_time;
    return {
      key: stage.match, label: stage.label, kind: stage.kind, state,
      elapsed_s: queued ? since(run.created_at!, now) : undefined,
      expected_s: stage.kind === "queue" ? undefined : expectedFor(stage, undefined, run.estimate),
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

export function project(run: TracedRun, rows: Row[], now: number): Projection {
  const start = run.created_at ?? run.telemetry?.started_at;
  const finished = run.state === "done" || run.state === "failed";
  const total = run.telemetry?.finished_at && start ? (Date.parse(run.telemetry.finished_at) - Date.parse(start)) / 1000 : null;
  const elapsed = finished ? total : start && run.server_time ? since(start, now) : null;
  if (finished) return { elapsed_s: elapsed, remaining_s: 0, fraction: run.state === "done" ? 1 : null, basis: null, slow: false };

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
  } else if (run.estimate?.total_s && elapsed !== null) {
    basis = "total";
    remaining = Math.max(run.estimate.total_s - elapsed, 0);
    slow = elapsed > run.estimate.total_s * SLOW;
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
