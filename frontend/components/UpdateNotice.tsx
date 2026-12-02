"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/common";
import { useUnsavedList } from "@/lib/unsaved";

/** Built into this tab's code. */
const THIS_BUILD = process.env.NEXT_PUBLIC_BUILD_ID;
const CHECK_MS = 60_000;
const LATER_MS = 15 * 60_000;

const listText = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** The build being served, or null if that can't be found out, such as while the site restarts. */
async function servedBuild(): Promise<string | null> {
  try {
    const reply = await fetch("/api/version", { cache: "no-store" });
    const { version } = await reply.json() as { version?: unknown };
    return reply.ok && typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/**
 * Says when the site has been updated since this tab was opened. Old code keeps running until the page is refreshed.
 * It never refreshes by itself, and asks first if that would clear unsaved work.
 */
export default function UpdateNotice() {
  const [outdated, setOutdated] = useState(false);
  const [later, setLater] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const unsaved = useUnsavedList();

  useEffect(() => {
    let latest = 0; // a slow reply to an earlier check must not replace a newer one
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      latest += 1;
      const current = latest;
      const served = await servedBuild();
      if (current === latest && served) setOutdated(served !== THIS_BUILD);
    };
    void check();
    const timer = setInterval(check, CHECK_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      latest = -1;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  useEffect(() => {
    if (!later) return;
    const timer = setTimeout(() => setLater(false), LATER_MS);
    return () => clearTimeout(timer);
  }, [later]);

  if (!outdated || later) return null;
  const asking = confirming && unsaved.length > 0;
  const refresh = () => {
    if (unsaved.length && !asking) setConfirming(true);
    else window.location.reload();
  };
  const dismiss = () => {
    if (!asking) setLater(true);
    setConfirming(false);
  };
  return (
    <div role="status" aria-label="Site update"
      className="fixed top-2 left-1/2 z-40 flex w-max max-w-[calc(100vw-16px)] -translate-x-1/2 items-center gap-3 rounded-md bg-popover py-1.5 pr-1.5 pl-3 text-xs shadow-[var(--shadow-panel)] max-sm:flex-wrap">
      <span>{asking ? `Refreshing will clear ${listText.format(unsaved)}.` : "A new version of PSR Labs is available."}</span>
      <span className="flex gap-1.5">
        <Button size="sm" onClick={refresh}>{asking ? "Refresh anyway" : "Refresh"}</Button>
        <Button size="sm" variant="ghost" onClick={dismiss}>{asking ? "Keep working" : "Later"}</Button>
      </span>
    </div>
  );
}
