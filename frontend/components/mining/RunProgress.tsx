"use client";

import { Badge, Button, Note, type Tone } from "@/components/common";
import type { Job, JobState } from "@/lib/mining/api";
import { modelOf, useModels } from "@/lib/mining/models";
import { duration, project, rowsOf, type Projection, type Row } from "@/lib/mining/telemetry";
import RunTrace, { useServerNow } from "./RunTrace";

const STATE_BADGE: Record<JobState, Tone> = {
  PENDING: "primary", RUNNING: "primary", SUCCESS: "success", FAILED: "danger",
};
const STATE_WORD: Record<JobState, string> = { PENDING: "Queued", RUNNING: "Running", SUCCESS: "Finished", FAILED: "Failed" };

/** A running or finished analysis: each stage as a shadcn Trace line, with what it found, and how long is left. */
export default function RunProgress({ run, onOpen, onDismiss }: { run: Job; onOpen: () => void; onDismiss: () => void }) {
  const live = run.status === "PENDING" || run.status === "RUNNING";
  const now = useServerNow(run, live);
  const rows = rowsOf(run, now);
  const projection = project(run, rows, now);
  const failed = run.status === "FAILED";
  return (
    <section className="panel run" aria-label={`Analysis: ${run.site_name}`}>
      <header className="panel-head">
        <h3 className="min-w-0 truncate">{run.site_name}</h3>
        <Badge tone={STATE_BADGE[run.status]}>{STATE_WORD[run.status]}</Badge>
      </header>
      <Summary run={run} projection={projection} />
      <StageBar rows={rows} projection={projection} live={live} />
      <RunTrace rows={rows} telemetry={run.telemetry} />
      {/* The failed stage shows its own error, so it's only repeated here for runs without telemetry. */}
      {failed && !run.telemetry?.steps.some((s) => s.error) && <Note tone="danger" role="alert">{run.error}</Note>}
      {!live && (
        <div className="run-actions">
          {run.status === "SUCCESS" && <Button size="sm" onClick={onOpen}>Open results</Button>}
          <Button variant="outline" size="sm" onClick={onDismiss}>Dismiss</Button>
        </div>
      )}
    </section>
  );
}

function Summary({ run, projection }: { run: Job; projection: Projection }) {
  const { elapsed_s, remaining_s, basis, slow } = projection;
  const estimate = run.estimate;
  const { models } = useModels();
  const model = modelOf(run);
  let headline: string;
  if (run.status === "SUCCESS") headline = elapsed_s !== null ? `Finished in ${duration(elapsed_s)}` : "Finished";
  else if (run.status === "FAILED") headline = elapsed_s !== null ? `Failed after ${duration(elapsed_s)}` : "Failed";
  else if (remaining_s === null) headline = "Working out how long this takes";
  else if (slow) headline = "Taking longer than usual";
  else if (remaining_s < 5) headline = "Almost done";
  else headline = `About ${duration(remaining_s < 60 ? Math.ceil(remaining_s) : remaining_s)} left`;

  const facts = [
    models?.find(({ id }) => id === model)?.name ?? (model === "mining-activity" ? "Mining activity" : model),
    run.aoi_area_ha !== null && run.aoi_area_ha !== undefined ? `${Math.round(run.aoi_area_ha).toLocaleString("en-GB")} ha` : null,
    run.baseline_date ? "2 dates" : "1 date",
    elapsed_s !== null && (run.status === "PENDING" || run.status === "RUNNING") ? `${duration(elapsed_s)} so far` : null,
  ].filter(Boolean);

  const basisText = !estimate ? (run.status === "SUCCESS" || run.status === "FAILED" ? null : "This is the first run of this model, so there's nothing to compare with.")
    : basis === "stages" ? `Each stage's time is the middle of ${estimate.timed_runs} earlier run${estimate.timed_runs === 1 ? "" : "s"}.`
      : basis === "total" && estimate.total_range_s
        ? `From ${estimate.runs} earlier run${estimate.runs === 1 ? "" : "s"}, which took ${duration(estimate.total_range_s[0])} to ${duration(estimate.total_range_s[1])}. Stage times will be shown once runs record them.`
        : null;

  return (
    <div className="grid gap-0.5" aria-live="polite">
      <p className="text-sm font-medium text-foreground tabular-nums" data-run-headline>{headline}</p>
      <p className="text-xs text-muted-foreground tabular-nums">{facts.join(" · ")}</p>
      {basisText && <p className="fineprint">{basisText}</p>}
    </div>
  );
}

/**
 * One segment per stage, as wide as that stage usually takes (equal widths when nothing is known), filled as it goes.
 * A running stage fills by its time against the usual time, and never looks finished until it is.
 */
function StageBar({ rows, projection, live }: { rows: Row[]; projection: Projection; live: boolean }) {
  const timed = rows.every((r) => r.kind === "queue" || r.expected_s !== undefined || r.elapsed_s !== undefined);
  const width = (r: Row) => {
    if (!timed) return 1;
    if (r.kind === "queue") return Math.max(r.elapsed_s ?? 0, 0.5);
    return Math.max(r.state === "running" ? Math.max(r.elapsed_s ?? 0, r.expected_s ?? 0) : r.elapsed_s ?? r.expected_s ?? 0, 0.5);
  };
  const pct = projection.fraction === null ? undefined : Math.round(projection.fraction * 100);
  return (
    <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      aria-valuetext={pct === undefined ? "Not known yet" : `${pct}%`} className="flex h-1.5 w-full gap-0.5">
      {rows.map((r) => {
        const fill = r.state === "done" ? 1 : r.state === "failed" ? 1
          : r.state === "running" ? (r.expected_s ? Math.min((r.elapsed_s ?? 0) / r.expected_s, 0.92) : 0) : 0;
        return (
          <div key={r.key} title={r.label} className="relative h-full min-w-1 overflow-hidden rounded-full bg-(--control)/60"
            style={{ flexGrow: width(r), flexBasis: 0 }}>
            <div className={r.state === "failed" ? "h-full bg-destructive" : "h-full bg-primary"}
              style={{ width: `${fill * 100}%`, transition: "width 1s linear" }} />
            {r.state === "running" && live && !r.expected_s && <div className="absolute inset-0 animate-pulse bg-primary/40" />}
          </div>
        );
      })}
    </div>
  );
}
