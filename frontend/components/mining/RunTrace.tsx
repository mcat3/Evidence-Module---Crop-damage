"use client";

import {
  ClipboardText, Pulse, CloudArrowDown, Diamond, Fingerprint, Gear, HardDrives, Hourglass, Swap, TreeStructure,
  UploadSimple, WarningCircle, Waveform, type Icon,
} from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle,
} from "@/components/ui/trace";
import type { Job, RunTelemetry, TelemetryLogLine, TelemetryStep } from "@/lib/mining/api";
import { Section } from "@/components/workspace/report";
import { bytes, fixed } from "@/lib/mining/format";
import { duration, rowsOf, type Row, type StageKind } from "@/lib/mining/telemetry";

const ICONS: Record<StageKind, Icon> = {
  queue: Hourglass, ingest: CloudArrowDown, spectral: Waveform, classify: TreeStructure, change: Swap, minerals: Diamond,
  validate: ClipboardText, package: Fingerprint, upload: UploadSimple, other: Gear,
};

/**
 * The server's clock in milliseconds, ticking every second while `live`. Running stages are timed by it, so a browser
 * whose clock is wrong still shows the right times.
 */
export function useServerNow(job: Job, live: boolean): number {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (job.server_time) setOffset(Date.parse(job.server_time) - Date.now());
  }, [job.server_time]);
  useEffect(() => {
    setNow(Date.now());
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  return now + offset;
}

/** Each stage of a run as one of shadcn's Trace lines. Stages that have started open to show what they found and logged. */
export default function RunTrace({ rows, telemetry }: { rows: Row[]; telemetry?: RunTelemetry | null }) {
  return (
    <Trace className="run-trace gap-1.5" aria-label="Stages">
      {rows.map((row) => <StepRow key={row.key} row={row} />)}
      {telemetry && <WorkerRow telemetry={telemetry} />}
    </Trace>
  );
}

/** A finished run's stages, times and findings, in its results. Runs from before telemetry was recorded have none. */
export function RunTelemetry({ run }: { run: Job }) {
  const telemetry = run.telemetry!;
  const rows = rowsOf(run, Date.parse(telemetry.finished_at ?? telemetry.started_at));
  return (
    <Section title="Run telemetry" icon={Pulse} aside={telemetry.duration_s !== undefined ? duration(telemetry.duration_s) : undefined}>
      <RunTrace rows={rows} telemetry={telemetry} />
    </Section>
  );
}

function timing(row: Row): string {
  if (row.state === "pending") return row.expected_s !== undefined ? `~${duration(row.expected_s)}` : "";
  if (row.state === "running") {
    if (row.elapsed_s === undefined) return "";
    return row.expected_s !== undefined ? `${duration(row.elapsed_s)} / ~${duration(row.expected_s)}` : duration(row.elapsed_s);
  }
  return row.elapsed_s !== undefined ? duration(row.elapsed_s) : "";
}

function StepRow({ row }: { row: Row }) {
  const StageIcon = ICONS[row.kind];
  const status = row.state === "done" ? undefined : row.state === "failed" ? "error" : row.state;
  const warnings = row.step?.warnings ?? 0;
  const line = (
    <TraceLine status={status} className="text-xs" data-run-step={row.label} data-state={row.state}>
      <TraceIcon><StageIcon /></TraceIcon>
      <TraceTitle>{row.label}</TraceTitle>
      {row.state === "failed" && <TraceIcon><WarningCircle weight="bold" /></TraceIcon>}
      <TraceDescription>
        {timing(row)}
        {warnings > 0 && ` · ${warnings} warning${warnings === 1 ? "" : "s"}`}
      </TraceDescription>
    </TraceLine>
  );
  const step = row.step;
  const hasMore = step && (Object.keys(step.details).length || step.log.length || step.error || step.cpu_s !== undefined);
  if (!step || !hasMore) return line;
  return <OpenWhileRunning running={row.state === "running" || row.state === "failed"} trigger={line}><StepDetails step={step} /></OpenWhileRunning>;
}

/** Opens by itself while the stage runs (or has failed), until the user opens or closes it. */
function OpenWhileRunning({ running, trigger, children }: { running: boolean; trigger: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState<boolean>();
  return (
    <TraceCollapsible open={open ?? running} onOpenChange={setOpen}>
      <TraceCollapsibleTrigger>{trigger}</TraceCollapsibleTrigger>
      <TraceCollapsibleContent className="grid gap-2 text-xs">{children}</TraceCollapsibleContent>
    </TraceCollapsible>
  );
}

function StepDetails({ step }: { step: TelemetryStep }) {
  const { stats, ...details } = step.details;
  const resources = [
    step.cpu_s !== undefined && `CPU ${duration(step.cpu_s)}`,
    (step.rss_mb ?? undefined) !== undefined && `memory ${fixed(step.rss_mb!, 0)} MB`,
    step.peak_rss_mb !== undefined && `peak ${fixed(step.peak_rss_mb, 0)} MB`,
  ].filter(Boolean);
  return (
    <>
      {step.error && <p role="alert" className="text-destructive wrap-anywhere">{step.error}</p>}
      {Object.keys(details).length > 0 && <Details value={details} />}
      {isIndexStats(stats) && <IndexMeans stats={stats} />}
      {step.log.length > 0 && <Log lines={step.log} dropped={step.log_dropped ?? 0} />}
      {resources.length > 0 && <p className="text-[11px] text-muted-foreground/80">{resources.join(" · ")}</p>}
    </>
  );
}

// ---------------------------------------------------------------- what a stage found

const LABELS: Record<string, string> = {
  aoi_area_ha: "AOI area", crs: "Projection", resolution_m: "Pixel size", grid: "Grid", pixels_in_aoi: "Pixels in AOI",
  scenes: "Images", scene_id: "Scene", catalog: "Catalog", acquired: "Acquired", platform: "Satellite", mgrs_tile: "Tile",
  processing_baseline: "Processing", scene_cloud_pct: "Scene cloud", aoi_cloud_pct: "AOI cloud",
  candidates_considered: "Candidates", meets_aoi_cloud_threshold: "Under cloud limit", requested_date: "Requested",
  reflectance_offset: "Offset applied", offset_decided_by: "Offset from", usable_pct: "Usable pixels",
  indices: "Indices", training_samples: "Training samples", holdout_samples: "Held-out samples",
  holdout_agreement: "Held-out agreement", params: "Forest", top_features: "Top features", area_ha: "Land cover",
  comparable_pixels: "Pixels compared", change_ha: "Change by class", vegetation_lost_to_mining_ha: "Vegetation lost to mining",
  risk_flags: "Risk flags", veg_loss_near_water_ha: "Vegetation lost near water", new_stockpile_count: "New stockpiles",
  new_stockpile_ha: "New stockpile area", source: "Spectra", pixels_analysed: "Pixels analysed", tagged_pct: "Tagged",
  mean_min_angle_rad: "Mean spectral angle", composition: "Composition", grade: "Reliability grade", grade_reasons: "Why",
  mean_confidence: "Mean confidence", low_confidence_pct: "Low-confidence pixels", cloud_free_aoi_pct: "Cloud-free AOI",
  coregistration_shift_m: "Co-registration shift", package_sha256: "SHA-256", files: "Files", files_uploaded: "Files uploaded",
  files_missing: "Files not written", bytes_uploaded: "Uploaded", n_estimators: "Trees", max_depth: "Max depth",
  min_samples_leaf: "Min leaf", random_state: "Seed", host: "Host", process: "Process ID", python: "Python", cpus: "CPUs",
  model: "Model", cpu_time_s: "CPU time", peak_memory: "Peak memory",
};

function label(key: string) {
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const FRACTIONS = new Set(["holdout_agreement", "mean_confidence"]);

function number(key: string, n: number, parent?: string): string {
  if (FRACTIONS.has(key)) return `${fixed(n * 100)}%`;
  if (key.endsWith("_pct")) return `${fixed(n, n < 1 && n > 0 ? 2 : 1)}%`;
  if (key.endsWith("_ha") || parent?.endsWith("_ha")) return `${fixed(n, Math.abs(n) < 10 ? 2 : 1)} ha`;
  if (key.startsWith("bytes") || parent === "files") return bytes(n);
  if (key.endsWith("_m")) return `${fixed(n, 2)} m`;
  if (key.endsWith("_rad")) return `${fixed(n, 3)} rad`;
  if (key.endsWith("_s")) return duration(n);
  if (key === "process" || key === "random_state") return String(n);
  return Number.isInteger(n) ? n.toLocaleString("en-GB") : fixed(n, 3);
}

function text(key: string, value: unknown, parent?: string): string | null {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return number(key, value, parent);
  if (typeof value === "string") {
    if (key === "package_sha256" && value.length > 20) return `${value.slice(0, 12)}…${value.slice(-6)}`;
    if (key === "acquired") return value.replace("T", " ").slice(0, 16) + " UTC";
    return value;
  }
  if (Array.isArray(value)) {
    if (key === "grid" && value.length === 2) return `${value[1]} × ${value[0]} pixels`; // [rows, columns], shown wide × high
    if (value.every((v) => Array.isArray(v) && v.length === 2)) return value.map(([k, v]) => `${k} ${typeof v === "number" ? fixed(v, 3) : v}`).join(" · ");
    if (value.every((v) => v && typeof v === "object" && "code" in v)) {
      return value.length ? value.map((v) => `${String(v.code).replace(/_/g, " ").toLowerCase()} (${v.severity})`).join(", ") : "None";
    }
    if (value.every((v) => typeof v !== "object")) return value.length ? value.join(", ") : "None";
  }
  return null;
}

/** Any JSON the model reported, as label and value rows. Groups (such as each image) nest one level in. */
function Details({ value, parent }: { value: Record<string, unknown>; parent?: string }) {
  return (
    <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[11px] leading-4">
      {Object.entries(value).map(([key, v]) => {
        const shown = text(key, v, parent);
        if (shown !== null) {
          return (
            <div key={key} className="contents">
              <dt className="text-muted-foreground">{label(key)}</dt>
              <dd className="min-w-0 text-foreground wrap-anywhere tabular-nums">{shown}</dd>
            </div>
          );
        }
        return (
          <div key={key} className="col-span-2 mt-1 grid gap-0.5">
            <dt className="font-medium text-foreground">{parent === "scenes" ? `${label(key)} image` : label(key)}</dt>
            <dd className="border-l pl-2"><Details value={v as Record<string, unknown>} parent={key} /></dd>
          </div>
        );
      })}
    </dl>
  );
}

type IndexStats = Record<string, Record<string, { mean: number }>>;

function isIndexStats(v: unknown): v is IndexStats {
  return !!v && typeof v === "object" && Object.values(v).every((d) => d && typeof d === "object");
}

/** Spectral index means, one column per date. */
function IndexMeans({ stats }: { stats: IndexStats }) {
  const dates = Object.keys(stats);
  const names = Object.keys(stats[dates[0]] ?? {});
  if (!names.length) return null;
  return (
    <table className="w-full text-[11px] leading-4 tabular-nums">
      <caption className="mb-0.5 text-left font-medium text-foreground">Index means</caption>
      <thead>
        <tr className="text-muted-foreground">
          <th className="text-left font-normal">Index</th>
          {dates.map((d) => <th key={d} className="text-right font-normal capitalize">{d}</th>)}
        </tr>
      </thead>
      <tbody>
        {names.map((n) => (
          <tr key={n}>
            <td className="text-muted-foreground">{n.replace(/_/g, " ")}</td>
            {dates.map((d) => <td key={d} className="text-right text-foreground">{stats[d][n] ? fixed(stats[d][n].mean, 3) : "—"}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Log({ lines, dropped }: { lines: TelemetryLogLine[]; dropped: number }) {
  return (
    <div className="grid gap-0.5">
      <p className="font-medium text-foreground">Log</p>
      <ol className="grid gap-0.5 font-mono text-[10.5px] leading-[14px]">
        {lines.map((line, i) => (
          <li key={i} className={line.level === "warning" || line.level === "error" ? "text-destructive" : undefined}>
            <span className="text-muted-foreground/70">+{line.t.toFixed(1)}s </span>
            {line.level !== "info" && <span className="uppercase">{line.level} </span>}
            <span className="wrap-anywhere">{line.msg}</span>
          </li>
        ))}
      </ol>
      {dropped > 0 && <p className="text-[11px] text-muted-foreground/80">{dropped} more lines not kept</p>}
    </div>
  );
}

function WorkerRow({ telemetry }: { telemetry: RunTelemetry }) {
  const { worker } = telemetry;
  const rows: Record<string, unknown> = {
    host: worker.host, process: worker.pid, python: worker.python, cpus: worker.cpus, model: worker.model,
    ...(telemetry.cpu_s !== undefined && { cpu_time_s: telemetry.cpu_s }),
    ...(telemetry.peak_rss_mb !== undefined && { peak_memory: `${fixed(telemetry.peak_rss_mb, 0)} MB` }),
  };
  return (
    <OpenWhileRunning running={false} trigger={
      <TraceLine className="text-xs" data-run-step="Worker">
        <TraceIcon><HardDrives /></TraceIcon>
        <TraceTitle>Worker</TraceTitle>
        <TraceDescription>{worker.host}</TraceDescription>
      </TraceLine>
    }>
      <Details value={rows} />
    </OpenWhileRunning>
  );
}
