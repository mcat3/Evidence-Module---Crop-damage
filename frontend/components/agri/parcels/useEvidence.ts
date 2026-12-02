"use client";

import { useCallback, useEffect, useState } from "react";

import { api, errorMessage, type Envelope, type JobState, type PendingBody } from "@/lib/agri/api";

export type EvidenceState =
  | { kind: "none" }
  | { kind: "loading" }
  /** Pending or running. The jobs list is polled, so this becomes "ready" when it finishes. */
  | { kind: "waiting" }
  | { kind: "ready"; envelope: Envelope }
  | { kind: "error"; message: string; failed: boolean };

/** Signed packages never change, so each is fetched once. */
const loaded = new Map<string, Envelope>();

/**
 * The evidence of one assessment. It loads when the job is finished, so give it the status from the jobs list.
 * A reply for another job is ignored, so a slow one can never replace newer results.
 */
export function useEvidence(jobId: string | null, status: JobState | undefined) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; value: EvidenceState } | null>(null);
  const key = `${jobId}/${status}/${attempt}`;

  useEffect(() => {
    if (!jobId || !status || status === "PENDING" || status === "RUNNING" || loaded.has(jobId)) return;
    let current = true;
    void api.evidence(jobId).then(({ status: http, body }) => {
      if (!current) return;
      if (http === 200) {
        loaded.set(jobId, body as Envelope);
        setState({ key, value: { kind: "ready", envelope: body as Envelope } });
      } else {
        const pending = body as PendingBody;
        const message = [errorMessage(pending), pending.job?.error].filter(Boolean).join(" · ");
        setState({ key, value: { kind: "error", message: `HTTP ${http || "no response"}: ${message}`, failed: status === "FAILED" } });
      }
    });
    return () => {
      current = false;
    };
  }, [jobId, status, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const value: EvidenceState = !jobId || !status ? { kind: "none" }
    : loaded.has(jobId) ? { kind: "ready", envelope: loaded.get(jobId)! }
      : status === "PENDING" || status === "RUNNING" ? { kind: "waiting" }
        : state?.key === key ? state.value : { kind: "loading" };
  return { state: value, retry };
}
