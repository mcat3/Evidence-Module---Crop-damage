"use client";

import type { Polygon } from "geojson";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Job } from "@/lib/mining/api";
import type { Model } from "@/lib/mining/models";
import AnalysisForm from "../AnalysisForm";
import { ModelSteps } from "./ModelsPanel";

/** What to analyse, and what the form starts with. */
export interface AnalysisStart {
  area: Polygon;
  name: string;
  target: string;
  baseline: string | null;
  /** The model that will run. */
  model: Model;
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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Run {start?.model.name ?? "analysis"}</DialogTitle>
        {/* Empty while it closes. */}
        {start && (
          <>
            <DialogDescription className="text-xs">
              {start.model.about} The result is saved as a new analysis, and this AOI won&apos;t change.
              {start.model.satellite && start.model.window_days && <>
                {" "}For each date, it picks a {start.model.satellite} image with little cloud from up to {start.model.window_days} days
                before or after, so it may not use the images in Scenes.
              </>}
              {" "}It usually takes a few minutes.
            </DialogDescription>
            <AnalysisForm model={start.model} aoi={start.area} name={start.name} target={start.target} baseline={start.baseline}
              onBusy={setBusy} onSubmitted={onSubmitted} />
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit rounded-sm font-medium text-foreground">What it does</summary>
              <div className="mt-2 grid gap-2"><ModelSteps model={start.model} /></div>
            </details>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
