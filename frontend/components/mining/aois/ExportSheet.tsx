"use client";

import ExportSheetFrame from "@/components/workspace/ExportSheet";
import type { Job, JobResult } from "@/lib/mining/api";
import RunReport from "../report/RunReport";
import { runDates } from "./RunCard";

/** Mining's Export A4: an analysis's results on A4 pages (see `components/workspace/ExportSheet.tsx`). */
export default function ExportSheet({ run, result, at, onClose }: {
  run: Job; result: JobResult;
  /** When the user chose Export. Pages are built ahead of time, so the date is only shown after a click. */
  at: Date;
  onClose: () => void;
}) {
  return (
    <ExportSheetFrame scope="mining-app" stamp="Mining results" reference={`Analysis ${run.id}`} title={run.site_name}
      subtitle={runDates(run)} at={at} onClose={onClose}>
      <RunReport run={run} result={result} />
    </ExportSheetFrame>
  );
}
