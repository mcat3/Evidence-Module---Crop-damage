

import { CalendarBlank, CircleNotch, ClockCounterClockwise, Columns, MapPin, Planet, XCircle } from "@phosphor-icons/react";
import { Spinner } from "@/components/common";
import { satelliteName, showDay, statusOf } from "@/lib/mining/aois";
import { artifactUrl, type JobSummary } from "@/lib/mining/api";
import Fact from "@/components/workspace/Fact";
import ImageCard from "@/components/workspace/ImageCard";

export const runDates = ({ baseline_date, target_date }: Pick<JobSummary, "baseline_date" | "target_date">) =>
  (baseline_date ? `${showDay(baseline_date)} – ${showDay(target_date)}` : showDay(target_date));

/** When it was started, in UTC like every other date. The time tells apart runs from the same day. */
const started = (iso: string) => `${showDay(iso)}, ${new Date(iso).toISOString().slice(11, 16)}`;

/** One analysis, on the same card as Explore's images. Its picture is its own land cover. Each row must fit on one line. */
export default function RunCard({ run, onMap, chosen, onOpen }: {
  run: JobSummary;
  /** Marked with a pin. Screen readers hear "On map". */
  onMap: boolean;
  /** Its results are open, so it's shaded grey. */
  chosen: boolean;
  onOpen: () => void;
}) {
  const status = statusOf(run.status);
  const satellite = satelliteName(run.target_scene_id);
  return (
    <li className="image-row run-row">
      <ImageCard picture={status === "finished" ? artifactUrl(run.id, "target_landcover.png") : null}
        placeholder={status === "failed" ? <XCircle aria-hidden /> : <Spinner />} badge={onMap && <span className="run-badge" title="On map"><MapPin weight="fill" aria-hidden /><span className="sr-only">On map</span></span>}
        data-run={run.id} title={`Started ${started(run.created_at)} UTC`} aria-current={onMap || undefined} aria-pressed={chosen} onClick={onOpen}>
        <Fact Icon={CalendarBlank} label="Target date">{showDay(run.target_date)}</Fact>
        <Fact Icon={Columns} label="Baseline">{run.baseline_date ? `vs ${showDay(run.baseline_date)}` : "No baseline"}</Fact>
        {status === "finished" ? satellite && <Fact Icon={Planet} label="Satellite">{satellite}</Fact> : (
          <span className="run-status" data-status={status}>
            <Fact Icon={status === "failed" ? XCircle : CircleNotch} label="Status">{status === "failed" ? "Failed" : "In progress"}</Fact>
          </span>
        )}
        <Fact Icon={ClockCounterClockwise} label="Started (UTC)">{started(run.created_at)}</Fact>
      </ImageCard>
    </li>
  );
}
