"use client";

import { useState } from "react";

import DatePicker from "@/components/DatePicker";
import { Button, Checkbox, Select } from "@/components/common";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { Aoi, AssessRequest, CropType } from "@/lib/agri/api";
import type { ChosenScenes } from "@/lib/agri/explore";
import { CROPS } from "@/lib/agri/parcels";
import { showDay } from "@/lib/dates";
import { imageKey, type ExploreImage } from "@/lib/mining/explore";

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
  /** The images saved with the parcel in Explore, which the assessment can read instead of searching. */
  images: ExploreImage[];
}

/** How far a chosen radar image may be from its date: the pipeline's own search window (`sentinel1.py`). */
const SAR_WINDOW_DAYS = 12;
/** A Select can't have an empty value, so this means "search near the date". */
const SEARCH = "search";
type Role = "baseline" | "target";

const day = (image: ExploreImage) => image.date?.slice(0, 10) ?? "";
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

function imageOptions(images: ExploreImage[], search: string) {
  return [[SEARCH, search] as const, ...images.map((image) => [imageKey(image), [
    showDay(day(image)), image.platform,
    ...(image.satellite === "sentinel-2" && image.cloud !== null ? [`${Math.round(image.cloud)}% tile cloud`] : []),
  ].join(" · ")] as const)];
}

/** Sentinel-2 starts as the oldest and newest saved images, if there are two. Radar starts searching by date. */
function startingChoice(images: ExploreImage[]): Record<Role, string> {
  const optical = images.filter((image) => image.satellite === "sentinel-2" && image.date).sort((a, b) => day(a).localeCompare(day(b)));
  if (optical.length < 2) return { baseline: SEARCH, target: optical[0] ? imageKey(optical[0]) : SEARCH };
  return { baseline: imageKey(optical[0]), target: imageKey(optical.at(-1)!) };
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
  const [baselineDate, setBaseline] = useState(start.baseline);
  const [targetDate, setTarget] = useState(start.target);
  const [optical, setOptical] = useState<Record<Role, string>>(() => startingChoice(start.images));
  const [radar, setRadar] = useState<Record<Role, string>>({ baseline: SEARCH, target: SEARCH });
  const [force, setForce] = useState(false);
  const [busy, setBusy] = useState(false);

  const opticalImages = start.images.filter((image) => image.satellite === "sentinel-2" && image.date);
  const radarImages = start.images.filter((image) => image.satellite === "sentinel-1" && image.date);
  const find = (images: ExploreImage[], key: string) => images.find((image) => imageKey(image) === key) ?? null;
  const chosenOptical = { baseline: find(opticalImages, optical.baseline), target: find(opticalImages, optical.target) };
  const chosenRadar = { baseline: find(radarImages, radar.baseline), target: find(radarImages, radar.target) };
  // A chosen Sentinel-2 image sets its date, so the weather window and the image agree (the API checks this too).
  const baseline = chosenOptical.baseline ? day(chosenOptical.baseline) : baselineDate;
  const target = chosenOptical.target ? day(chosenOptical.target) : targetDate;

  const order = baseline && target && baseline >= target ? "The baseline must be before the target date." : null;
  const far = (["baseline", "target"] as const).find((role) => {
    const image = chosenRadar[role];
    return image && daysApart(day(image), role === "baseline" ? baseline : target) > SAR_WINDOW_DAYS;
  });
  const radarProblem = far ? `The ${far} radar image must be within ${SAR_WINDOW_DAYS} days of the ${far} date.` : null;
  const problem = order ?? radarProblem;

  const chosenScenes = (): ChosenScenes | undefined => {
    const ids = (images: Record<Role, ExploreImage | null>) => Object.fromEntries(
      (["baseline", "target"] as const).flatMap((role) => (images[role] ? [[role, images[role]!.id]] : [])));
    const scenes: ChosenScenes = {};
    const s2 = ids(chosenOptical);
    const s1 = ids(chosenRadar);
    if (Object.keys(s2).length) scenes["sentinel-2"] = s2;
    if (Object.keys(s1).length) scenes["sentinel-1"] = s1;
    return Object.keys(scenes).length ? scenes : undefined;
  };

  return (
    <>
      <DialogDescription className="text-xs">
        Assesses <strong className="font-medium text-foreground">{start.name}</strong> for crop damage between the two
        dates. Duplicates are found first: if an assessment of the same crop and chosen images covers at least 85% of this
        parcel within 5 days of both dates, it&apos;s returned instead of a new run, even while it&apos;s still running.
        A new run usually takes a few minutes.
      </DialogDescription>
      <form className="grid gap-4" aria-label="New assessment" onSubmit={async (e) => {
        e.preventDefault();
        if (problem || busy) return;
        setBusy(true);
        try {
          const scenes = chosenScenes();
          await onSubmit({
            aoi: start.aoi, crop_type: crop, baseline_date: baseline, target_date: target, force_recompute: force,
            ...(scenes && { chosen_scenes: scenes }),
          });
        } finally {
          setBusy(false);
        }
      }}>
        <Select label="Crop" value={crop} options={CROPS} onChange={setCrop} />
        {opticalImages.length > 0 && (
          <fieldset className="grid gap-3" aria-describedby="chosen-note">
            <legend className="mb-1 text-xs font-medium">Sentinel-2 images saved with this parcel</legend>
            {/* One per row, so an image's date, satellite and cloud are never cut off. */}
            <div className="grid gap-3">
              <Select label="Baseline image" value={optical.baseline} options={imageOptions(opticalImages, "Search near the date")}
                onChange={(baseline) => setOptical({ ...optical, baseline })} />
              <Select label="Target image" value={optical.target} options={imageOptions(opticalImages, "Search near the date")}
                onChange={(target) => setOptical({ ...optical, target })} />
            </div>
          </fieldset>
        )}
        {radarImages.length > 0 && (
          <fieldset className="grid gap-3" aria-describedby="chosen-note">
            <legend className="mb-1 text-xs font-medium">Sentinel-1 radar images saved with this parcel</legend>
            {/* One per row, so an image's date, satellite and cloud are never cut off. */}
            <div className="grid gap-3">
              <Select label="Baseline radar" value={radar.baseline} options={imageOptions(radarImages, "Search near the date")}
                onChange={(baseline) => setRadar({ ...radar, baseline })} />
              <Select label="Target radar" value={radar.target} options={imageOptions(radarImages, "Search near the date")}
                onChange={(target) => setRadar({ ...radar, target })} />
            </div>
          </fieldset>
        )}
        <div className="grid grid-cols-2 gap-3">
          {chosenOptical.baseline
            ? <p className="grid gap-1 text-xs"><span className="font-medium">Baseline date</span>{showDay(baseline)} · the image&apos;s date</p>
            : <DatePicker label="Baseline date" value={baselineDate} min={S2_START} onChange={setBaseline} />}
          {chosenOptical.target
            ? <p className="grid gap-1 text-xs"><span className="font-medium">Target date</span>{showDay(target)} · the image&apos;s date</p>
            : <DatePicker label="Target date" value={targetDate} min={S2_START} onChange={setTarget} />}
        </div>
        {start.images.length > 0 && (
          <p id="chosen-note" className="text-xs text-muted-foreground">
            A chosen image is the only one read for its date. If the parcel is cloudy in it, its features are NOT MEASURED,
            and no other image is used instead. Tile cloud is for the whole satellite tile, not the parcel: check the
            image&apos;s crop under Images first.
          </p>
        )}
        {problem && <p className="text-xs text-destructive-ink" role="alert">{problem}</p>}
        <Checkbox checked={force} onChange={setForce}>Force recompute (bypass dedup)</Checkbox>
        <Button type="submit" loading={busy} disabled={!!problem}>Run assessment</Button>
      </form>
      <details className="text-xs text-muted-foreground">
        <summary className="w-fit rounded-sm font-medium text-foreground">What it does</summary>
        <ol className="mt-2 grid list-decimal gap-1 pl-4">
          <li>Fingerprints the request with SHA-256 and checks PostGIS for an exact or overlapping job.</li>
          <li>Checks ESA WorldCover, and withholds the estimate if the parcel isn&apos;t cropland.</li>
          <li>
            Reads the images chosen above. For a date without one, it searches near the date for the closest Sentinel-2
            image with at least 60% of the parcel clear (within 16 days), and the closest Sentinel-1 image (within 12 days).
          </li>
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
