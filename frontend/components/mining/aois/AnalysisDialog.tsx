"use client";

import type { Polygon } from "geojson";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { WINDOW_DAYS } from "@/lib/mining/analysis";
import type { Job } from "@/lib/mining/api";
import AnalysisForm from "../AnalysisForm";

/** What to analyse, and what the form starts with. */
export interface AnalysisStart {
  area: Polygon;
  name: string;
  target: string;
  baseline: string | null;
}

/** Starts an analysis of the open AOI. It always makes a new analysis, so the open AOI never changes. */
export default function AnalysisDialog({ start, button, onClose, onSubmitted }: {
  /** Null when closed. */
  start: AnalysisStart | null;
  /** The button that opened it. Focus goes back there when it closes. */
  button: HTMLElement | null;
  onClose: () => void;
  onSubmitted: (job: Job) => void;
}) {
  /** The dialog stays open until the server replies, so any problem is seen. */
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={!!start} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent onCloseAutoFocus={(e) => { e.preventDefault(); button?.focus(); }}
        className="sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Run analysis</DialogTitle>
        {/* Empty while it closes. */}
        {start && (
          <>
            <DialogDescription className="text-xs">
              Runs Mining activity on this AOI and saves the result as a new analysis. This AOI won&apos;t change. For each date,
              it picks a Sentinel-2 image with little cloud from up to {WINDOW_DAYS} days before or after, so it may not use the images in Scenes.
              It usually takes a few minutes.
            </DialogDescription>
            <AnalysisForm aoi={start.area} name={start.name} target={start.target} baseline={start.baseline}
              onBusy={setBusy} onSubmitted={onSubmitted} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
