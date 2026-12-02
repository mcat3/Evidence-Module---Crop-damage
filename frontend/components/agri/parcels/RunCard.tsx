import { CalendarBlank, CircleNotch, ClockCounterClockwise, Columns, MapPin, Plant, XCircle } from "@phosphor-icons/react";

import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";
import { showDay, showStarted } from "@/lib/dates";
import type { Aoi, JobRow } from "@/lib/agri/api";
import BasemapCrop from "../BasemapCrop";
import { CROP_LABELS, STATUS_LABELS, statusOf } from "@/lib/agri/parcels";

/** One assessment, on the same card as Mining's runs. Each row must fit on one line. */
export default function RunCard({ run, aoi, onMap, chosen, onOpen }: {
  run: JobRow;
  aoi: Aoi | null;
  /** Marked with a pin. Screen readers hear "On map". */
  onMap: boolean;
  /** Its results are open, so it's shaded grey. */
  chosen: boolean;
  onOpen: () => void;
}) {
  const status = statusOf(run.status);
  return (
    <li className="image-row run-row">
      {/* The parcel on the Satellite basemap, drawn live and never saved (the user's choice, 2026-12-03). */}
      <ImageCard picture={null} placeholder={aoi && <BasemapCrop aoi={aoi} width={112} height={86} padding={6} />}
        badge={onMap && <span className="run-badge" title="On map"><MapPin weight="fill" aria-hidden /><span className="sr-only">On map</span></span>}
        data-run={run.job_id} title={run.created_at ? `Started ${showStarted(run.created_at)} UTC` : undefined}
        aria-current={onMap || undefined} aria-pressed={chosen} onClick={onOpen}>
        <Fact Icon={CalendarBlank} label="Target date">{showDay(run.target_date)}</Fact>
        <Fact Icon={Columns} label="Baseline">vs {showDay(run.baseline_date)}</Fact>
        {status === "finished" ? <Fact Icon={Plant} label="Crop">{CROP_LABELS[run.crop_type] ?? run.crop_type}</Fact> : (
          <span className="run-status" data-status={status}>
            <Fact Icon={status === "failed" ? XCircle : CircleNotch} label="Status">{STATUS_LABELS[status]}</Fact>
          </span>
        )}
        <Fact Icon={ClockCounterClockwise} label="Started (UTC)">{run.created_at ? showStarted(run.created_at) : "—"}</Fact>
      </ImageCard>
    </li>
  );
}
