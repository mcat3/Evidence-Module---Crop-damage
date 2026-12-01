import { Info, ScanSearch } from "lucide-react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { MAX_KM2, WINDOW_DAYS } from "@/lib/mining/analysis";

/** What the pipeline does. It always does all of it, so there's only one card. Keep this the same as `core/models/mining/`. */
const STEPS = [
  ["Land cover", "labels each 10 m pixel as vegetation, pit, overburden or stockpile, water, or roads and buildings."],
  ["Change", "measures how much each type grew or shrank, and finds new stockpiles."],
  ["Risks", "flags pit growth, new stockpiles, and vegetation loss, including near water."],
  ["Minerals", "estimates what pits and stockpiles are made of. It uses simulated hyperspectral data, so it isn't a measurement."],
  ["Evidence", "checks the images and the model's confidence, then seals everything in a PDF and a data file."],
] as const;

/** The analyses that can be run on the open AOI, as cards like Visualization's. Choosing one opens its form. */
export default function Analysis({ picture, unavailable, onChoose }: {
  /** This AOI's land cover from a finished analysis. Without one, the card shows an icon. */
  picture: string | null;
  /** Why this AOI can't be analysed. */
  unavailable: string | null;
  /** Gets the card's button, so focus can go back to it. */
  onChoose: (button: HTMLElement) => void;
}) {
  if (unavailable) return <p className="muted">{unavailable}</p>;
  return (
    <>
      <p className="muted">Choose an analysis to set its dates and run it. The result is saved as a new analysis.</p>
      <ul className="index-list" aria-label="Analyses">
        <li className="index-row">
          <button type="button" className="index-open" aria-haspopup="dialog" aria-label="Mining activity, Land cover, change and minerals"
            onClick={(e) => onChoose(e.currentTarget)}>
            <span className="index-preview analysis-preview" style={picture ? { backgroundImage: `url("${picture}")` } : undefined}>
              {!picture && <ScanSearch aria-hidden />}
            </span>
            <span className="index-text">
              <strong>Mining activity</strong>
              <span>Land cover, change and minerals</span>
              <small className="analysis-about">
                Maps pits, stockpiles, vegetation, water and roads, measures what changed between two dates, and flags risks.
              </small>
            </span>
          </button>
          <Popover>
            <PopoverTrigger className="index-info tool-button" aria-label="About Mining activity" title="About Mining activity">
              <Info aria-hidden />
            </PopoverTrigger>
            <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label="About Mining activity">
              <strong className="font-medium">What it does</strong>
              <ul className="grid gap-1.5 text-muted-foreground">
                {STEPS.map(([name, about]) => (
                  <li key={name}><span className="font-medium text-foreground">{name}</span> {about}</li>
                ))}
              </ul>
              <p className="text-muted-foreground">
                Change and Risks need a baseline date. It uses Sentinel-2 images from up to {WINDOW_DAYS} days before or after each
                date, for areas up to {MAX_KM2} km².
              </p>
              <p className="text-muted-foreground">
                The model learns from rules, not surveyed sites, so its confidence isn&apos;t a measure of accuracy.
              </p>
            </PopoverContent>
          </Popover>
        </li>
      </ul>
    </>
  );
}
