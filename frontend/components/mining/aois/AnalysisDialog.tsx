"use client";

import type { Polygon } from "geojson";
import { useState } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { MAX_KM2, WINDOW_DAYS } from "@/lib/mining/analysis";
import type { Job } from "@/lib/mining/api";
import AnalysisForm from "../AnalysisForm";

/** What the pipeline does. It always does all of it. Keep this the same as `core/models/mining/`. */
const STEPS = [
  ["Land cover", "labels each 10 m pixel as vegetation, pit, overburden or stockpile, water, or roads and buildings."],
  ["Change", "measures how much each type grew or shrank, and finds new stockpiles."],
  ["Risks", "flags pit growth, new stockpiles, and vegetation loss, including near water."],
  ["Minerals", "estimates what pits and stockpiles are made of. It uses simulated hyperspectral data, so it isn't a measurement."],
  ["Evidence", "checks the images and the model's confidence, then seals everything in a PDF and a data file."],
] as const;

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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Run analysis</DialogTitle>
        {/* Empty while it closes. */}
        {start && (
          <>
            <DialogDescription className="text-xs">
              Maps pits, stockpiles, vegetation, water and roads, measures what changed between two dates, and flags risks. The result
              is saved as a new analysis, and this AOI won&apos;t change. For each date,
              it picks a Sentinel-2 image with little cloud from up to {WINDOW_DAYS} days before or after, so it may not use the images in Scenes.
              It usually takes a few minutes.
            </DialogDescription>
            <AnalysisForm aoi={start.area} name={start.name} target={start.target} baseline={start.baseline}
              onBusy={setBusy} onSubmitted={onSubmitted} />
            <details className="text-xs text-muted-foreground">
              <summary className="w-fit rounded-sm font-medium text-foreground">What it does</summary>
              <ul className="mt-2 grid gap-1.5">
                {STEPS.map(([name, about]) => <li key={name}><span className="font-medium text-foreground">{name}</span> {about}</li>)}
              </ul>
              <p className="mt-2">Change and Risks need a baseline date. Areas can be up to {MAX_KM2} km².</p>
              <p className="mt-2">The model learns from rules, not surveyed sites, so its confidence isn&apos;t a measure of accuracy.</p>
            </details>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
