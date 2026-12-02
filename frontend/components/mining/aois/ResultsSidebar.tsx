"use client";

import { FilePdf, Stack, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { Button, Note, Spinner } from "@/components/common";
import type { Job, JobState } from "@/lib/mining/api";
import { hasFullView, modelOf, useModels } from "@/lib/mining/models";
import IconButton from "../IconButton";
import JobReport from "../report/JobReport";
import ModelResults from "../report/ModelResults";
import { runDates } from "./RunCard";
import { useRun } from "./useAoiResults";

/**
 * Prints only the results, on A4 pages, so the browser's "Save as PDF" makes an A4 file (the user's request,
 * 2026-12-02). The print styles are in mining.css under `html[data-print="results"]`. The page's title names the file.
 */
function exportA4(run: Job, stamp: (at: Date) => void) {
  const root = document.documentElement;
  const title = document.title;
  const done = () => {
    delete root.dataset.print;
    document.title = title;
    window.removeEventListener("afterprint", done);
  };
  flushSync(() => stamp(new Date()));
  root.dataset.print = "results";
  document.title = `${run.site_name} results, ${runDates(run)}`;
  window.addEventListener("afterprint", done);
  window.print();
}

/** One run's name, dates and full report. */
function Results({ run, onMap, onOpen, exportedAt }: { run: Job; onMap: boolean; onOpen: () => void; exportedAt: Date | null }) {
  const result = run.status === "SUCCESS" ? run.result : null;
  const model = modelOf(run);
  const { models } = useModels();
  return (
    <>
      {exportedAt && (
        <p className="print-only print-stamp">
          <span>Solaris · Mining results</span>
          <span>Exported {exportedAt.toISOString().slice(0, 16).replace("T", " ")} UTC · Analysis {run.id}</span>
        </p>
      )}
      <div className="results-head">
        <div>
          <h3>{run.site_name}</h3>
          <p className="muted">{runDates(run)}</p>
        </div>
        {!onMap && <Button variant="outline" size="sm" onClick={onOpen}>Show on map</Button>}
      </div>
      {result ? hasFullView(model) ? <JobReport job={run} result={result} />
        : <ModelResults job={run} model={models?.find(({ id }) => id === model) ?? null} />
        : run.status === "FAILED" ? (
        <>
          <p className="muted">This analysis failed, so it has no results.</p>
          {run.error && !onMap && <Note tone="danger">{run.error}</Note>}
        </>
      ) : <p className="muted">The results will appear here when the analysis finishes.</p>}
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
  // Set when the user exports, because pages are built ahead of time and mustn't show today's date before a click.
  const [exportedAt, setExportedAt] = useState<Date | null>(null);
  const finished = run?.status === "SUCCESS" && !!run.result;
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
          {finished && (
            <IconButton className="tool-button" label="Export A4 (PDF)" onClick={() => exportA4(run, setExportedAt)}>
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
        {run ? <Results run={run} onMap={onMap} onOpen={onOpen} exportedAt={exportedAt} />
          : found.error ? (
            <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={found.retry}>Try again</Button>}>
              These results couldn&apos;t be loaded. {found.error}
            </Note>
          ) : <p className="muted index-busy" role="status"><Spinner /> Loading results…</p>}
      </div>
    </section>
  );
}
