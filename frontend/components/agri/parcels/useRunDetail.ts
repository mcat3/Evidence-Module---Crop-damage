"use client";

import { useEffect, useState } from "react";

import { api, type JobDetail, type JobState } from "@/lib/agri/api";

const POLL_MS = 2000;
/** Finished runs never change, so each is fetched once. */
const settled = new Map<string, JobDetail>();

/**
 * One job with its run telemetry. While it waits or runs, it's fetched every 2 s, so its stages move by themselves; once
 * the jobs list says it has finished, it's fetched once more for the last stages. A reply for another job is ignored.
 */
export function useRunDetail(jobId: string, status: JobState): JobDetail | null {
  const [found, setFound] = useState<JobDetail | null>(null);
  const live = status === "PENDING" || status === "RUNNING";

  useEffect(() => {
    if (settled.has(jobId)) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const { status: http, body } = await api.job(jobId);
      if (!current) return;
      if (http === 200) {
        setFound(body);
        if (body.status === "COMPLETED" || body.status === "FAILED") settled.set(jobId, body);
      }
      if (live && !(http === 200 && settled.has(jobId))) timer = setTimeout(load, POLL_MS); // a failed reply is tried again
    };
    void load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [jobId, live]);

  const shown = settled.get(jobId) ?? (found?.job_id === jobId ? found : null);
  return shown;
}
