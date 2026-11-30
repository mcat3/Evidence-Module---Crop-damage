"use client";

import { Calendar, Clock, Cloud, Satellite, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Badge, type Tone } from "@/components/common";
import { artifactUrl, type JobState, type JobSummary } from "@/lib/mining/api";
import { satelliteName } from "@/lib/mining/jobs";

const STATE_BADGE: Record<JobState, Tone> = { PENDING: "primary", RUNNING: "primary", SUCCESS: "success", FAILED: "danger" };

/** Every finished job publishes this image, so the list can show it without loading each full report. */
const THUMBNAIL = "target_rgb.png";

const day = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Thumbnail({ job }: { job: JobSummary }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="job-thumb">
      {job.status === "SUCCESS" && !failed && (
        // eslint-disable-next-line @next/next/no-img-element -- served by the mining API, not a static asset
        <img src={artifactUrl(job.id, THUMBNAIL)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} />
      )}
      {job.is_demo && <Badge strong tone="primary" className="job-demo">DEMO</Badge>}
    </span>
  );
}

export function Fact({ Icon, label, children }: { Icon: LucideIcon; label: string; children: ReactNode }) {
  return (
    <span className="job-fact">
      <Icon aria-hidden />
      <span className="sr-only">{label}: </span>
      <span>{children}</span>
    </span>
  );
}

function JobItem({ job, current, onOpen }: { job: JobSummary; current: boolean; onOpen: (id: string) => void }) {
  const added = new Date(job.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const satellite = satelliteName(job.target_scene_id);
  return (
    <li>
      <button type="button" className="job-item" aria-current={current || undefined} onClick={() => onOpen(job.id)}
        title={`${job.site_name}\n${job.baseline_date ?? "No baseline"} → ${job.target_date}\nAdded ${added}`}>
        <Thumbnail job={job} />
        <span className="job-text">
          <strong>{job.site_name}</strong>
          <Fact Icon={Calendar} label="Target date">{day(job.target_date)}</Fact>
          {satellite && <Fact Icon={Satellite} label="Satellite">{satellite}</Fact>}
          {job.target_cloud_pct != null && <Fact Icon={Cloud} label="Cloud cover">{job.target_cloud_pct.toFixed(2)}%</Fact>}
          {job.status !== "SUCCESS" && (
            <>
              <Fact Icon={Clock} label="Added">{added}</Fact>
              <Badge tone={STATE_BADGE[job.status]}>{job.status}</Badge>
            </>
          )}
        </span>
      </button>
    </li>
  );
}

/** Saved analyses, grouped as demo, completed, and in progress or failed. `jobs` is already filtered and sorted. */
export default function JobList({ jobs, total, currentId, onOpen }: {
  jobs: JobSummary[]; total: number; currentId?: string; onOpen: (id: string) => void;
}) {
  const groups: [string, JobSummary[]][] = [
    ["Pre-computed demo", jobs.filter((j) => j.is_demo)],
    ["Completed live analyses", jobs.filter((j) => !j.is_demo && j.status === "SUCCESS")],
    ["In progress / failed", jobs.filter((j) => !j.is_demo && j.status !== "SUCCESS")],
  ];
  return (
    <>
      <p className="job-count" role="status">
        {total === 0 ? "No saved analyses to show."
          : jobs.length < total ? `Showing ${jobs.length} of ${total} analyses. Change the filters to see more.` : ""}
      </p>
      {groups.filter(([, list]) => list.length > 0).map(([title, list]) => (
        <section key={title} className="job-group" aria-label={title}>
          <h3 className="group-title">{title}</h3>
          <ul>
            {list.map((job) => <JobItem key={job.id} job={job} current={job.id === currentId} onOpen={onOpen} />)}
          </ul>
        </section>
      ))}
    </>
  );
}
