"use client";

import { FilePdf, Stack, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

import { Button, Note, Spinner } from "@/components/common";
import type { Job, JobState } from "@/lib/mining/api";
import IconButton from "@/components/workspace/IconButton";
import RunReport from "../report/RunReport";
import { RunTelemetry } from "../RunTrace";
import ExportSheet from "./ExportSheet";
import { runDates } from "./RunCard";
import { useRun } from "./useAoiResults";

/** One run's name, dates and full report. */
function Results({ run, onMap, onOpen }: { run: Job; onMap: boolean; onOpen: () => void }) {
  const result = run.status === "SUCCESS" ? run.result : null;
  return (
    <>
      <div className="results-head">
        <div>
          <h3>{run.site_name}</h3>
          <p className="muted">{runDates(run)}</p>
        </div>
        {!onMap && <Button variant="outline" size="sm" onClick={onOpen}>Show on map</Button>}
      </div>
      {result ? <RunReport run={run} result={result} />
        : run.status === "FAILED" ? (
        <>
          <p className="muted">This analysis failed, so it has no results.</p>
          {run.error && !onMap && <Note tone="danger">{run.error}</Note>}
        </>
      ) : <p className="muted">The results will appear here when the analysis finishes.</p>}
      {run.telemetry && (run.status === "SUCCESS" || run.status === "FAILED") && <RunTelemetry run={run} />}
    </>
  );
}

/** The second sidebar of an open AOI: one run's results, beside the cards. Use the run's ID as the key. */
export default function ResultsSidebar({ id, status, job, takeFocus, layers, onOpen, onClose }: {
  id: string;
  /** From the list of runs, so the results load when it finishes. */
  status: JobState | undefined;
  /** The analysis on the map. Null for a saved AOI. */
  job: Job | null;
  /** True if the user chose this run, so focus should move here. */
  takeFocus: boolean;
  /** Opens or closes the layer settings. Null when there are none, because the run isn't on the map or isn't finished. */
  layers: { open: boolean; onToggle: () => void } | null;
  /** Shows the run on the map. */
  onOpen: () => void;
  onClose: () => void;
}) {
  const onMap = job?.id === id;
  const found = useRun(onMap ? null : id, status ?? "");
  const run = onMap ? job : found.run;
  // When the user chose Export, which opens its preview. Pages are built ahead of time, so dates only come from clicks.
  const [exportAt, setExportAt] = useState<Date | null>(null);
  const result = run?.status === "SUCCESS" ? run.result : null;
  // Not the close button, because focusing that would show its tooltip.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocus) heading.current?.focus(); // on phones, this also scrolls to the results
  }, [takeFocus, onMap]);

  return (
    <section id="results-sidebar" className="sidebar results-sidebar" aria-label="Results">
      <header className="sidebar-head">
        <h3 ref={heading} tabIndex={-1} className="outline-none">Results</h3>
        <div className="sidebar-tools">
          {result && (
            <IconButton className="tool-button" label="Export A4 (PDF)" aria-haspopup="dialog" onClick={() => setExportAt(new Date())}>
              <FilePdf className="size-(--icon-lg)" aria-hidden />
            </IconButton>
          )}
          {layers && (
            <IconButton className="tool-button" label="Layers" aria-expanded={layers.open} aria-controls="layer-settings" onClick={layers.onToggle}>
              <Stack className="size-(--icon-lg)" aria-hidden />
            </IconButton>
          )}
          <IconButton label="Close results" onClick={onClose}><X aria-hidden /></IconButton>
        </div>
      </header>
      <div className="sidebar-body">
        {run ? <Results run={run} onMap={onMap} onOpen={onOpen} />
          : found.error ? (
            <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={found.retry}>Try again</Button>}>
              These results couldn&apos;t be loaded. {found.error}
            </Note>
          ) : <p className="muted index-busy" role="status"><Spinner /> Loading results…</p>}
      </div>
      {run && result && exportAt && <ExportSheet run={run} result={result} at={exportAt} onClose={() => setExportAt(null)} />}
    </section>
  );
}
