import { MagnifyingGlassPlus } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { Button } from "@/components/common";
import { fmt } from "@/lib/agri/format";
import type { Parcel } from "@/lib/agri/parcels";
import RunCard from "./RunCard";

/** The first sidebar of an open parcel: a card for every assessment of exactly the same outline. Results open in the second. */
export default function RunsPanel({ parcel, menu, response, images, onMap, chosen, onChoose, onAssess }: {
  parcel: Parcel;
  /** More actions for this parcel. */
  menu: ReactNode;
  /** How the API answered the last request, if it's still shown. */
  response: ReactNode;
  /** The images saved with the parcel in Explore, if it was saved there. */
  images?: ReactNode;
  /** The assessment on the map. */
  onMap: string | null;
  /** The assessment whose results are open. */
  chosen: string | null;
  onChoose: (jobId: string) => void;
  /** Opens the form. Gets the button, so focus can go back to it. */
  onAssess: (button: HTMLElement) => void;
}) {
  const { runs } = parcel;
  return (
    <section className="section" aria-label="Assessments">
      <p className="runs-model"><span className="sr-only">Model: </span>Crop-loss evidence</p>
      <div className="explore-area runs-head">
        <span>
          <span className="runs-name"><h2 title={parcel.name}>{parcel.name}</h2>{menu}</span>
          <span className="tabular-nums">{fmt(parcel.area_ha, 2)} ha</span>
        </span>
        {/* Labelled and grey, like Mining's Run analysis. */}
        <Button variant="secondary" size="sm" icon={<MagnifyingGlassPlus aria-hidden />} aria-haspopup="dialog"
          disabled={!parcel.aoi} onClick={(e) => onAssess(e.currentTarget)}>
          Run assessment
        </Button>
      </div>
      {response}
      {runs.length === 0 ? (
        <p className="job-count">No assessments of this parcel yet. Choose Run assessment to start one.</p>
      ) : (
        <>
          <p className="job-count">
            {runs.length} {runs.length === 1 ? "assessment" : "assessments"} of this parcel. Choose one to see its evidence.
            Start times are in UTC.
          </p>
          {parcel.aoi && <p className="fineprint">Pictures: the Satellite basemap (Esri, date unknown), not the images assessed.</p>}
          <ul className="image-list" aria-label="Assessments of this parcel">
            {runs.map((run) => (
              <RunCard key={run.job_id} run={run} aoi={parcel.aoi} onMap={run.job_id === onMap} chosen={run.job_id === chosen}
                onOpen={() => onChoose(run.job_id)} />
            ))}
          </ul>
        </>
      )}
      {images && <h3 className="runs-subhead">Images</h3>}
      {images}
    </section>
  );
}
