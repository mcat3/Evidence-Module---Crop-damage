"use client";

import { FilePdf, Stack, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";

import { Button, Note, Spinner } from "@/components/common";
import ExportSheet from "@/components/workspace/ExportSheet";
import IconButton from "@/components/workspace/IconButton";
import { showDay, showStarted } from "@/lib/dates";
import type { JobRow } from "@/lib/agri/api";
import { CROP_LABELS } from "@/lib/agri/parcels";
import EvidenceReport from "../EvidenceReport";
import RunProgress, { RunTelemetry } from "./RunProgress";
import type { EvidenceState } from "./useEvidence";

const dates = (run: Pick<JobRow, "baseline_date" | "target_date">) => `${showDay(run.baseline_date)} – ${showDay(run.target_date)}`;

/** The second sidebar of an open parcel: one assessment's whole evidence report, beside the cards. */
export default function ResultsSidebar({ name, run, evidence, takeFocus, layers, onRetry, onClose }: {
  name: string;
  run: JobRow;
  evidence: EvidenceState;
  /** True if the user chose this run, so focus should move here. */
  takeFocus: boolean;
  /** Opens or closes the layer settings. */
  layers: { open: boolean; onToggle: () => void };
  onRetry: () => void;
  onClose: () => void;
}) {
  // When the user chose Export, which opens its preview. Pages are built ahead of time, so dates only come from clicks.
  const [exportAt, setExportAt] = useState<Date | null>(null);
  const envelope = evidence.kind === "ready" ? evidence.envelope : null;
  // Not the close button, because focusing that would show its tooltip.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocus) heading.current?.focus(); // on phones, this also scrolls to the results
  }, [takeFocus, run.job_id]);

  return (
    <section id="results-sidebar" className="sidebar results-sidebar" aria-label="Results">
      <header className="sidebar-head">
        <h3 ref={heading} tabIndex={-1} className="outline-none">Results</h3>
        <div className="sidebar-tools">
          {envelope && (
            <IconButton className="tool-button" label="Export A4 (PDF)" aria-haspopup="dialog" onClick={() => setExportAt(new Date())}>
              <FilePdf className="size-(--icon-lg)" aria-hidden />
            </IconButton>
          )}
          <IconButton className="tool-button" label="Layers" aria-expanded={layers.open} aria-controls="layer-settings" onClick={layers.onToggle}>
            <Stack className="size-(--icon-lg)" aria-hidden />
          </IconButton>
          <IconButton label="Close results" onClick={onClose}><X aria-hidden /></IconButton>
        </div>
      </header>
      <div className="sidebar-body">
        <div className="results-head">
          <div>
            <h3>{name}</h3>
            <p className="muted">{CROP_LABELS[run.crop_type] ?? run.crop_type} · {dates(run)}</p>
          </div>
        </div>
        {envelope ? <EvidenceReport key={run.job_id} envelope={envelope} />
          : evidence.kind === "waiting" ? (
            <>
              <RunProgress key={run.job_id} run={run} />
              <p className="fineprint">
                {run.status === "PENDING" ? "Queued" : "Running"} since {run.created_at ? `${showStarted(run.created_at)} UTC` : "just now"}.
                The evidence will appear here when it finishes.
              </p>
            </>
          ) : evidence.kind === "error" ? (
            <Note tone="danger" role="alert"
              action={evidence.failed ? undefined : <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}>
              {evidence.failed ? "This assessment failed, so it has no evidence." : "This evidence couldn't be loaded."} {evidence.message}
            </Note>
          ) : <p className="muted index-busy" role="status"><Spinner /> Loading evidence…</p>}
        {(run.status === "COMPLETED" || run.status === "FAILED") && <RunTelemetry key={run.job_id} run={run} />}
      </div>
      {envelope && exportAt && (
        <ExportSheet scope="agri-app" stamp="Crop-loss evidence" reference={`Job ${run.job_id}`} title={name}
          subtitle={`${CROP_LABELS[run.crop_type] ?? run.crop_type} · ${dates(run)}`} at={exportAt} onClose={() => setExportAt(null)}>
          <EvidenceReport envelope={envelope} printed />
        </ExportSheet>
      )}
    </section>
  );
}
