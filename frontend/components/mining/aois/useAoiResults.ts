import { useEffect, useState } from "react";

import type { AoiKind } from "@/lib/mining/aois";
import { api, type Job, type JobSummary } from "@/lib/mining/api";
import { exploreApi } from "@/lib/mining/explore";

const POLL_MS = 5000;

/** Something from the API, and what it's about. Anything else's reply is never shown. */
interface Loaded<T> {
  key: string;
  value: T | null;
  error: string | null;
}

/** Loads something, and again when `key` or `change` does. If loading it again fails, it keeps what it has. */
function useLoad<T>(key: string | null, change: string, get: () => Promise<T>) {
  const [loaded, setLoaded] = useState<Loaded<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    let live = true;
    get().then(
      (value) => { if (live) setLoaded({ key, value, error: null }); },
      (e: Error) => { if (live) setLoaded((old) => (old?.key === key && old.value ? old : { key, value: null, error: e.message })); },
    );
    return () => { live = false; };
    // `key` says what `get` loads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, change, attempt]);
  const current = loaded?.key === key ? loaded : null;
  return {
    value: current?.value ?? null, error: current?.error ?? null,
    reload: () => setAttempt((n) => n + 1),
    retry: () => {
      setLoaded(null);
      setAttempt((n) => n + 1);
    },
  };
}

export interface Runs {
  /** Every analysis of exactly this area, newest first. Null until they've loaded. */
  runs: JobSummary[] | null;
  error: string | null;
  retry: () => void;
}

/** Finds the analyses of the open AOI. Loads them again when `change` does, and while any are still running. */
export function useRuns(kind: AoiKind | null, id: string | undefined, change: string): Runs {
  const { value: runs, error, reload, retry } = useLoad(kind && id ? `${kind}/${id}` : null, change,
    () => (kind === "analysis" ? api.sameArea(id!) : exploreApi.analyses(id!)));
  const running = !!runs?.some(({ status }) => status === "PENDING" || status === "RUNNING");
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(reload, POLL_MS);
    return () => clearInterval(timer);
    // `reload` only sets state, so any copy of it works
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);
  return { runs, error, retry };
}

/** One run with its results. Loads it again when its status changes. Null loads nothing. */
export function useRun(id: string | null, status: string): { run: Job | null; error: string | null; retry: () => void } {
  const { value: run, error, retry } = useLoad(id, status, () => api.job(id!));
  return { run, error, retry };
}
