"use client";

import { useState } from "react";

import DatePicker from "@/components/DatePicker";
import { Button, Checkbox, Select } from "@/components/common";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Aoi, AssessRequest, CropType } from "@/lib/agri/api";
import { CROPS } from "@/lib/agri/parcels";

/** The API doesn't accept a baseline before this. */
export const S2_START = "2017-04-01";

/** What to assess, and what the form starts with. */
export interface AssessStart {
  aoi: Aoi;
  /** The parcel's name, for the title. */
  name: string;
  crop: CropType;
  baseline: string;
  target: string;
}

/**
 * Run assessment: crop and dates for the open parcel, or for the one being drawn. The outline can't be changed here.
 * It stays open until the API replies, so any problem is seen with the form.
 */
export default function AssessDialog({ start, button, onClose, onSubmit }: {
  /** Null when closed. */
  start: AssessStart | null;
  /** The button that opened it. Focus goes back there when it closes. */
  button: HTMLElement | null;
  onClose: () => void;
  /** Sends the request. Resolves when the API has replied. */
  onSubmit: (request: AssessRequest) => Promise<void>;
}) {
  return (
    <Dialog open={!!start} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent onCloseAutoFocus={(e) => { e.preventDefault(); button?.focus(); }}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md [&_[data-slot=dialog-close]_svg]:size-(--icon-lg)!">
        <DialogTitle className="text-sm font-medium tracking-[-0.084px]">Run assessment</DialogTitle>
        {/* Empty while it closes. A new key starts the form again for each parcel. */}
        {start && <Form key={JSON.stringify(start)} start={start} onSubmit={onSubmit} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ start, onSubmit }: { start: AssessStart; onSubmit: (request: AssessRequest) => Promise<void> }) {
  const [crop, setCrop] = useState(start.crop);
  const [baseline, setBaseline] = useState(start.baseline);
  const [target, setTarget] = useState(start.target);
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);
  const order = baseline && target && baseline >= target ? "The baseline must be before the target date." : null;

  return (
    <>
      <DialogDescription className="text-xs">
        Assesses <strong className="font-medium text-foreground">{start.name}</strong> for crop damage between the two
        dates. Duplicates are found first: if an assessment of the same crop covers at least 85% of this parcel within
        5 days of both dates, it&apos;s returned instead of a new run, even while it&apos;s still running. A new run
        usually takes a few minutes.
      </DialogDescription>
      <form className="grid gap-4" aria-label="New assessment" onSubmit={async (e) => {
        e.preventDefault();
        if (order || busy) return;
        setBusy(true);
        try {
          await onSubmit({ aoi: start.aoi, crop_type: crop, baseline_date: baseline, target_date: target, force_recompute: force });
        } finally {
          setBusy(false);
        }
      }}>
        <Select label="Crop" value={crop} options={CROPS} onChange={setCrop} />
        <div className="grid grid-cols-2 gap-3">
          <DatePicker label="Baseline date" value={baseline} min={S2_START} onChange={setBaseline} />
          <DatePicker label="Target date" value={target} min={S2_START} onChange={setTarget} />
        </div>
        {order && <p className="text-xs text-destructive-ink" role="alert">{order}</p>}
        <Checkbox checked={force} onChange={setForce}>Force recompute (bypass dedup)</Checkbox>
        <Button type="submit" loading={busy} disabled={!!order}>Run assessment</Button>
      </form>
      <details className="text-xs text-muted-foreground">
        <summary className="w-fit rounded-sm font-medium text-foreground">What it does</summary>
        <ol className="mt-2 grid list-decimal gap-1 pl-4">
          <li>Fingerprints the request with SHA-256 and checks PostGIS for an exact or overlapping job.</li>
          <li>Checks ESA WorldCover, and withholds the estimate if the parcel isn&apos;t cropland.</li>
          <li>
            Builds 17 features: 7 optical indices from Sentinel-2, 4 radar features from Sentinel-1, and 6 weather and soil
            features from Open-Meteo. Anything missing is NOT MEASURED, with a reason.
          </li>
          <li>
            Predicts parcel and pixel damage with a Random Forest. Its calibration labels are simulated, so its held-out
            metrics are not real-world field accuracy.
          </li>
          <li>Seals the evidence in a SHA-256 package, signed with HMAC.</li>
        </ol>
      </details>
    </>
  );
}
