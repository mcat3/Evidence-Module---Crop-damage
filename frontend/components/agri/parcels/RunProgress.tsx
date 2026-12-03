"use client";

import type { JobRow } from "@/lib/agri/api";
import { AGRI_STAGES, traced } from "@/lib/agri/telemetry";
import { project, rowsOf } from "@/lib/telemetry";
import RunTrace, { endOf, RunSummary, RunTelemetrySection, StageBar, useServerNow } from "@/components/workspace/RunTrace";
import { useRunDetail } from "./useRunDetail";

/**
 * A waiting or running assessment in its results sidebar: how long is left, and each stage as a shadcn Trace line
 * with what it found (the same view as Mining's runs, `components/workspace/RunTrace.tsx`).
 */
export default function RunProgress({ run }: { run: JobRow }) {
  const detail = useRunDetail(run.job_id, run.status);
  // Until the first reply, the jobs list's row is all there is.
  const job = traced(detail ?? { ...run, status: run.status });
  const live = job.state === "waiting" || job.state === "running";
  const now = useServerNow(detail?.server_time, live);
  const rows = rowsOf(job, AGRI_STAGES, now);
  const projection = project(job, rows, now);
  return (
    <div className="grid gap-3" role="group" aria-label="Assessment progress">
      <RunSummary run={job} projection={projection} facts={[ // the crop and dates are in the heading above
        run.aoi_area_ha !== undefined ? `${run.aoi_area_ha < 10 ? run.aoi_area_ha.toFixed(2) : Math.round(run.aoi_area_ha)} ha` : null,
        "Sentinel-2, Sentinel-1, WorldCover and Open-Meteo",
      ]} />
      <StageBar rows={rows} projection={projection} live={live} />
      <RunTrace rows={rows} telemetry={detail?.telemetry} />
    </div>
  );
}

/** A finished assessment's stages, times and findings, after its evidence. Runs from before 2026-12-03 have none. */
export function RunTelemetry({ run }: { run: JobRow }) {
  const detail = useRunDetail(run.job_id, run.status);
  const telemetry = detail?.telemetry;
  if (!telemetry) return null;
  return <RunTelemetrySection rows={rowsOf(traced(detail), AGRI_STAGES, endOf(telemetry))} telemetry={telemetry} />;
}
