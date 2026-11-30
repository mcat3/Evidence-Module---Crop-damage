"use client";

import { useCallback, useEffect, useState } from "react";

import { getIndices, type IndexList } from "@/lib/mining/visualize";

/** The list of indices. It's loaded the first time it's needed. */
export function useIndices(needed: boolean) {
  const [list, setList] = useState<IndexList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const wanted = needed && !list;
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    getIndices().then((next) => live && setList(next), (e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [wanted, attempt]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);
  return { list, error, retry };
}

export type ImageStatus = { state: "loading" | "ready" } | { state: "failed"; message: string };

const FAILED = "The image couldn't be loaded. Try again in a moment.";

/**
 * Whether every image has loaded. The map loads them too, but doesn't say why one failed. This uses the browser's saved
 * copy when there is one, and the API never downloads the same band twice at once.
 */
export function useImageStatus(urls: string[]): ImageStatus {
  const key = urls.join("\n");
  const [result, setResult] = useState<{ key: string; status: ImageStatus } | null>(null);
  useEffect(() => {
    if (!key) return;
    const control = new AbortController();
    const check = async (url: string) => {
      const reply = await fetch(url, { signal: control.signal });
      if (reply.ok) return void await reply.blob();
      const problem = await reply.json().catch(() => null) as { detail?: unknown } | null;
      throw new Error(typeof problem?.detail === "string" ? problem.detail : FAILED);
    };
    Promise.all(key.split("\n").map(check)).then(
      () => setResult({ key, status: { state: "ready" } }),
      (e: Error) => {
        if (control.signal.aborted) return;
        setResult({ key, status: { state: "failed", message: e instanceof TypeError ? FAILED : e.message } });
      },
    );
    return () => control.abort();
  }, [key]);
  return result?.key === key ? result.status : { state: "loading" };
}
