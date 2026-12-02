import { CalendarBlank, CircleNotch, ClockCounterClockwise, Columns, MapPin, Plant, XCircle } from "@phosphor-icons/react";
import type { Position } from "geojson";

import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";
import { showDay, showStarted } from "@/lib/dates";
import type { Aoi, JobRow } from "@/lib/agri/api";
import { CROP_LABELS, STATUS_LABELS, statusOf } from "@/lib/agri/parcels";

const W = 112;
const H = 86;

/** The parcel's outline, drawn to fit the card's picture. Agri has no images of its own, so this stands in for one. */
export function Outline({ aoi }: { aoi: Aoi | null }) {
  if (!aoi) return null;
  const polygons = aoi.type === "Polygon" ? [aoi.coordinates] : aoi.coordinates;
  const points = polygons.flat(2);
  const lat = points.reduce((sum, [, y]) => sum + y, 0) / points.length;
  const squeeze = Math.cos((lat * Math.PI) / 180); // a degree of longitude is shorter than one of latitude
  const xs = points.map(([x]) => x * squeeze);
  const ys = points.map(([, y]) => y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const scale = Math.min((W - 24) / (maxX - minX || 1), (H - 24) / (maxY - minY || 1));
  const [dx, dy] = [(W - (maxX - minX) * scale) / 2, (H - (maxY - minY) * scale) / 2];
  const ring = (r: Position[]) => r.map(([x, y], i) =>
    `${i ? "L" : "M"}${(dx + (x * squeeze - minX) * scale).toFixed(1)},${(dy + (maxY - y) * scale).toFixed(1)}`).join("") + "Z";
  return (
    <svg className="parcel-outline" viewBox={`0 0 ${W} ${H}`} aria-hidden>
      <path d={polygons.map((p) => p.map(ring).join("")).join("")} fillRule="evenodd" />
    </svg>
  );
}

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
      <ImageCard picture={null} placeholder={<Outline aoi={aoi} />}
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
