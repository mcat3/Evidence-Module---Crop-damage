"use client";

import { useEffect, useState } from "react";

import { StatusDot, type Tone } from "@/components/common";
import { notify, useToast } from "@/lib/notify";

export interface ServiceStatus {
  /** checking: no answer yet · degraded: the API answered but a dependency is down · offline: no API */
  state: "checking" | "online" | "degraded" | "offline";
  /** One line per dependency, for the tooltip. */
  detail: string;
}

const LOOK: Record<ServiceStatus["state"], { tone: Tone; label: string }> = {
  checking: { tone: "neutral", label: "Checking…" },
  online: { tone: "success", label: "Online" },
  degraded: { tone: "danger", label: "Degraded" }, // the home page shows only green or red (the user's choice)
  offline: { tone: "danger", label: "Offline" },
};

const CHECKING: ServiceStatus = { state: "checking", detail: "" };

async function check(app: "agri" | "mining"): Promise<ServiceStatus> {
  try {
    const res = await fetch(`/api/${app}/health`, { cache: "no-store" });
    const body = await res.json();
    if (body.offline) return { state: "offline", detail: String(body.detail) };
    // Agriculture answers { status: "UP", dependencies: { name: { status } } }; mining { status: "ok", services: { name: text } }.
    const parts: [string, string][] = body.dependencies
      ? Object.entries(body.dependencies as Record<string, { status: string }>).map(([k, v]) => [k, v.status])
      : Object.entries((body.services ?? {}) as Record<string, string>);
    const healthy = res.ok && (body.status === "UP" || body.status === "ok");
    return { state: healthy ? "online" : "degraded", detail: parts.map(([k, v]) => `${k}: ${v}`).join("\n") };
  } catch {
    return { state: "offline", detail: "The dashboard server did not answer" };
  }
}

/** Checks the app's API now and every 30 seconds. */
export function useServiceStatus(app: "agri" | "mining"): ServiceStatus {
  const [status, setStatus] = useState<ServiceStatus>(CHECKING);
  useEffect(() => {
    let live = true;
    const run = () => check(app).then((next) => { if (live) setStatus(next); });
    void run();
    const timer = setInterval(run, 30000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [app]);
  return status;
}

/**
 * While the app's API is offline: a warning toast that stays until it's closed or the API is back, with the command
 * that starts it. It isn't kept in the notifications log.
 */
export function useOfflineToast(status: ServiceStatus, app: string, command: string) {
  useToast(status.state === "offline" && `The ${app} app is offline.`, {
    tone: "warning", sticky: true, detail: "Start it from the project folder, then wait a moment:", code: command,
    action: {
      label: "Copy command",
      run: () => navigator.clipboard.writeText(command).then(
        () => notify({ tone: "success", text: "Command copied.", log: false }),
        () => notify({ tone: "danger", text: "The browser didn't allow copying.", log: false }),
      ),
    },
  });
}

export function ServiceStatusDot({ status }: { status: ServiceStatus }) {
  const { tone, label } = LOOK[status.state];
  // Only the light is shown; its name is read out and appears on hover, with any details.
  return <StatusDot tone={tone} label={label} title={[label, status.detail].filter(Boolean).join("\n")} hideLabel />;
}
