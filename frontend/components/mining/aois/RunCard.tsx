"use client";

import { Calendar, CircleX, Cloud, History, Satellite } from "lucide-react";
import { useState } from "react";

import { Spinner } from "@/components/common";
import { satelliteName, showDay, statusOf } from "@/lib/mining/aois";
import { artifactUrl, type JobSummary } from "@/lib/mining/api";
import Fact from "../Fact";

export const runDates = ({ baseline_date, target_date }: Pick<JobSummary, "baseline_date" | "target_date">) =>
  (baseline_date ? `${showDay(baseline_date)} – ${showDay(target_date)}` : showDay(target_date));

/** Text that only wraps between its parts, so dates aren't split. */
function Parts({ text, after }: { text: string; after: string }) {
  return text.split(after).map((part, i, all) => (
    <span key={part + i}><span className="whitespace-nowrap">{part}{i < all.length - 1 && after.trimEnd()}</span>{i < all.length - 1 && " "}</span>
  ));
}

/** When it was started, in UTC like every other date. The time tells apart runs from the same day. */
const started = (iso: string) => `${showDay(iso)}, ${new Date(iso).toISOString().slice(11, 16)} UTC`;

/** One analysis, like Explore's image cards. Its picture is its own land cover. */
export default function RunCard({ run, onMap, onOpen }: {
  run: JobSummary;
  /** Outlined, because it's on the map. */
  onMap: boolean;
  onOpen: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const status = statusOf(run.status);
  const satellite = satelliteName(run.target_scene_id);
  return (
    <li className="image-row run-row">
      <button type="button" className="image-item" data-run={run.id} aria-current={onMap || undefined} onClick={onOpen}>
        <span className="job-thumb">
          {status === "finished" && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element -- from the API
            <img src={artifactUrl(run.id, "target_landcover.png")} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
          ) : (
            <span className="image-failed">
              {status === "finished" ? "No preview" : status === "failed" ? <CircleX aria-hidden /> : <Spinner />}
            </span>
          )}
        </span>
        <span className="job-text">
          <strong title={run.site_name}>{run.site_name}</strong>
          <Fact Icon={Calendar} label="Dates"><Parts text={runDates(run)} after=" – " /></Fact>
          {status === "finished" ? (
            <>
              {satellite && <Fact Icon={Satellite} label="Satellite">{satellite}</Fact>}
              {run.target_cloud_pct != null && <Fact Icon={Cloud} label="Cloud cover">{run.target_cloud_pct.toFixed(2)}%</Fact>}
            </>
          ) : <span className="run-status" data-status={status}>{status === "failed" ? "Failed" : "In progress"}</span>}
          <Fact Icon={History} label="Run"><Parts text={started(run.created_at)} after=", " /></Fact>
        </span>
      </button>
    </li>
  );
}
