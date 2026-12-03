"use client";

import { Badge, Button, Note, type Tone } from "@/components/common";
import type { Job, JobState } from "@/lib/mining/api";
import { modelOf, useModels } from "@/lib/mining/models";
import { project, rowsOf, traced } from "@/lib/mining/telemetry";
import { RunSummary, StageBar } from "@/components/workspace/RunTrace";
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
  const { models } = useModels();
  const model = modelOf(run);
  return (
    <section className="panel run" aria-label={`Analysis: ${run.site_name}`}>
      <header className="panel-head">
        <h3 className="min-w-0 truncate">{run.site_name}</h3>
        <Badge tone={STATE_BADGE[run.status]}>{STATE_WORD[run.status]}</Badge>
      </header>
      <RunSummary run={traced(run)} projection={projection} facts={[
        models?.find(({ id }) => id === model)?.name ?? (model === "mining-activity" ? "Mining activity" : model),
        run.aoi_area_ha !== null && run.aoi_area_ha !== undefined ? `${Math.round(run.aoi_area_ha).toLocaleString("en-GB")} ha` : null,
        run.baseline_date ? "2 dates" : "1 date",
      ]} />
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
