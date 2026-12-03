"use client";

import {
  Broadcast, ClipboardText, CloudArrowDown, CloudSun, Diamond, Fingerprint, Gear, HardDrives, Hourglass, ListNumbers, Plant,
  Pulse, Swap, TreeStructure, UploadSimple, WarningCircle, Waveform, type Icon,
} from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle,
} from "@/components/ui/trace";
import { Section } from "@/components/workspace/report";
import { bytes, fixed } from "@/lib/mining/format";
import {
  duration, type Projection, type Row, type RunTelemetry, type StageKind, type TelemetryLogLine, type TelemetryStep, type TracedRun,
} from "@/lib/telemetry";

const ICONS: Record<StageKind, Icon> = {
  queue: Hourglass, ingest: CloudArrowDown, spectral: Waveform, classify: TreeStructure, change: Swap, minerals: Diamond,
  validate: ClipboardText, package: Fingerprint, upload: UploadSimple, landcover: Plant, optical: CloudArrowDown,
  radar: Broadcast, weather: CloudSun, features: ListNumbers, predict: TreeStructure, other: Gear,
};

/**
 * The server's clock in milliseconds, ticking every second while `live`. Running stages are timed by it, so a browser
 * whose clock is wrong still shows the right times.
 */
export function useServerNow(serverTime: string | undefined, live: boolean): number {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (serverTime) setOffset(Date.parse(serverTime) - Date.now());
  }, [serverTime]);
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

/** The moment a finished run's telemetry ends, to build its rows with. */
export const endOf = (telemetry: RunTelemetry) => Date.parse(telemetry.finished_at ?? telemetry.started_at);

/** A finished run's stages, times and findings, in its results. Runs from before telemetry was recorded have none. */
export function RunTelemetrySection({ rows, telemetry }: { rows: Row[]; telemetry: RunTelemetry }) {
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
  // Agriculture (core/models/agri, backend/worker/tasks.py)
  status: "Status", reason: "Reason", detail: "Detail", cropland_fraction: "Cropland share", is_cropland_aoi: "Cropland AOI",
  min_cropland_fraction_required: "Cropland needed", class_pixel_counts: "Classes (pixels)", window_days: "Search window",
  offset_days: "Days from date", source_api: "Source", clear_fraction: "Clear", tile_cloud_cover_pct: "Tile cloud",
  valid_pixels: "Valid pixels", cloud_or_invalid_pixels: "Cloudy or invalid", candidates_evaluated: "Candidates",
  relative_orbit: "Relative orbit", orbit_state: "Pass", orbit_matched_to_target: "Same orbit as target",
  api_attempts: "Catalogues tried", grid_lat: "Weather cell latitude", grid_lon: "Weather cell longitude",
  elevation_m: "Elevation", days: "Days of weather", features: "Features", measured: "Measured",
  not_measured: "Not measured", crop: "Crop", damage_pct: "Parcel damage", estimated_yield_loss_t_ha: "Yield loss",
  reference_yield_t_ha: "Reference yield", meets_33pct_loss_threshold: "33% loss threshold met",
  imputed_features: "Imputed features", pixels_predicted: "Pixels predicted", damage_pct_mean: "Pixel damage, mean",
  damage_pct_p10: "Pixel damage, 10th percentile", damage_pct_median: "Pixel damage, median",
  damage_pct_p90: "Pixel damage, 90th percentile", bytes_package: "Package size", schema_validated: "Schema checked",
  integrity_check: "Integrity check", best_clear_fraction: "Clearest found",
};

function label(key: string, parent?: string) {
  if (parent === "features") return key; // feature names are shown as the report writes them
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const FRACTIONS = new Set(["holdout_agreement", "mean_confidence", "cropland_fraction", "clear_fraction", "best_clear_fraction",
  "min_cropland_fraction_required"]);
const UNITS: [suffix: string, unit: string][] = [["_t_ha", "t/ha"], ["_mm", "mm"], ["_kpa", "kPa"], ["_db", "dB"], ["_m3", "m³/m³"]];

function number(key: string, n: number, parent?: string): string {
  if (FRACTIONS.has(key)) return `${fixed(n * 100)}%`;
  if (key.endsWith("_pct") || key.startsWith("damage_pct")) return `${fixed(n, n < 1 && n > 0 ? 2 : 1)}%`;
  const unit = UNITS.find(([suffix]) => key.endsWith(suffix));
  if (unit) return `${fixed(n, 2)} ${unit[1]}`;
  if (key === "offset_days" || key === "window_days") return `${n} day${Math.abs(n) === 1 ? "" : "s"}`;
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
    if (/^[A-Z][A-Z_]+$/.test(value)) return value.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()); // codes
    return value;
  }
  if (Array.isArray(value)) {
    if (key === "grid" && value.length === 2) return `${value[1]} × ${value[0]} pixels`; // [rows, columns], shown wide × high
    if (value.every((v) => Array.isArray(v) && v.length === 2)) return value.map(([k, v]) => `${k} ${typeof v === "number" ? fixed(v, 3) : v}`).join(" · ");
    if (value.every((v) => v && typeof v === "object" && "code" in v)) {
      return value.length ? value.map((v) => `${String(v.code).replace(/_/g, " ").toLowerCase()} (${v.severity})`).join(", ") : "None";
    }
    if (value.every((v) => typeof v !== "object")) return value.length ? value.join(", ") : "None";
    return `${value.length} item${value.length === 1 ? "" : "s"}`; // other lists of records are too long for a card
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
              <dt className="text-muted-foreground">{label(key, parent)}</dt>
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

const HEADLINE_DONE = { done: "Finished", failed: "Failed" } as const;

/**
 * The run's state in a line ("About 40 s left"), with `facts` under it and how the time left was worked out.
 */
export function RunSummary({ run, projection, facts }: { run: TracedRun; projection: Projection; facts: (string | null | false | undefined)[] }) {
  const { elapsed_s, remaining_s, basis, slow } = projection;
  const estimate = run.estimate;
  const live = run.state === "waiting" || run.state === "running";
  let headline: string;
  if (!live) {
    const word = HEADLINE_DONE[run.state as "done" | "failed"];
    headline = elapsed_s !== null ? `${word} ${run.state === "done" ? "in" : "after"} ${duration(elapsed_s)}` : word;
  } else if (remaining_s === null) headline = "Working out how long this takes";
  else if (slow) headline = "Taking longer than usual";
  else if (remaining_s < 5) headline = "Almost done";
  else headline = `About ${duration(remaining_s < 60 ? Math.ceil(remaining_s) : remaining_s)} left`;

  const shown = [...facts, live && elapsed_s !== null ? `${duration(elapsed_s)} so far` : null].filter(Boolean);
  const basisText = !estimate ? (live ? "There's no earlier run to compare with yet." : null)
    : basis === "stages" ? `Each stage's time is the middle of ${estimate.timed_runs} earlier run${estimate.timed_runs === 1 ? "" : "s"}.`
      : basis === "total" && estimate.total_range_s
        ? `From ${estimate.runs} earlier run${estimate.runs === 1 ? "" : "s"}, which took ${duration(estimate.total_range_s[0])} to ${duration(estimate.total_range_s[1])}. Stage times will be shown once runs record them.`
        : null;

  return (
    <div className="grid gap-0.5" aria-live="polite">
      <p className="text-sm font-medium text-foreground tabular-nums" data-run-headline>{headline}</p>
      {shown.length > 0 && <p className="text-xs text-muted-foreground tabular-nums">{shown.join(" · ")}</p>}
      {basisText && <p className="fineprint">{basisText}</p>}
    </div>
  );
}

/**
 * One segment per stage, as wide as that stage usually takes (equal widths when nothing is known), filled as it goes.
 * A running stage fills by its time against the usual time, and never looks finished until it is.
 */
export function StageBar({ rows, projection, live }: { rows: Row[]; projection: Projection; live: boolean }) {
  const timed = rows.every((r) => r.kind === "queue" || r.expected_s !== undefined || r.elapsed_s !== undefined);
  const width = (r: Row) => {
    if (!timed) return 1;
    if (r.kind === "queue") return Math.max(r.elapsed_s ?? 0, 0.5);
    return Math.max(r.state === "running" ? Math.max(r.elapsed_s ?? 0, r.expected_s ?? 0) : r.elapsed_s ?? r.expected_s ?? 0, 0.5);
  };
  const pct = projection.fraction === null ? undefined : Math.round(projection.fraction * 100);
  return (
    <div role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}
      aria-valuetext={pct === undefined ? "Not known yet" : `${pct}%`} className="flex h-1.5 w-full gap-0.5">
      {rows.map((r) => {
        const fill = r.state === "done" ? 1 : r.state === "failed" ? 1
          : r.state === "running" ? (r.expected_s ? Math.min((r.elapsed_s ?? 0) / r.expected_s, 0.92) : 0) : 0;
        return (
          <div key={r.key} title={r.label} className="relative h-full min-w-1 overflow-hidden rounded-full bg-(--control)/60"
            style={{ flexGrow: width(r), flexBasis: 0 }}>
            <div className={r.state === "failed" ? "h-full bg-destructive" : "h-full bg-primary"}
              style={{ width: `${fill * 100}%`, transition: "width 1s linear" }} />
            {r.state === "running" && live && !r.expected_s && <div className="absolute inset-0 animate-pulse bg-primary/40" />}
          </div>
        );
      })}
    </div>
  );
}
