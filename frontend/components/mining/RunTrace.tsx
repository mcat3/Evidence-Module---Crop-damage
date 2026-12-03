"use client";

import type { Job } from "@/lib/mining/api";
import { rowsOf } from "@/lib/mining/telemetry";
import { endOf, RunTelemetrySection, useServerNow as useClock } from "@/components/workspace/RunTrace";

/** Mining's use of the shared run telemetry (`components/workspace/RunTrace.tsx`). */
export { default } from "@/components/workspace/RunTrace";

export const useServerNow = (job: Job, live: boolean) => useClock(job.server_time, live);

/** A finished run's stages, times and findings, in its results. Runs from before telemetry was recorded have none. */
export function RunTelemetry({ run }: { run: Job }) {
  const telemetry = run.telemetry!;
  return <RunTelemetrySection rows={rowsOf(run, endOf(telemetry))} telemetry={telemetry} />;
}
