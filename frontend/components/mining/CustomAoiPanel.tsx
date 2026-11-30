"use client";

import type { Polygon } from "geojson";
import { Pentagon, RectangleHorizontal, Upload } from "lucide-react";
import { useState } from "react";

import { Badge, Button, Checkbox, Input, Note, type Tone } from "@/components/common";
import DatePicker from "@/components/DatePicker";
import { api, type Job, type JobState } from "@/lib/mining/api";
import { fixed, isoDate, polygonAreaKm2, shiftYears } from "@/lib/mining/format";
import { useInBrowser } from "@/lib/useInBrowser";
import type { DrawTool } from "./map/MapView";

const MAX_KM2 = 150;
const S2_START = "2017-03-28";

const STAGES = [
  { match: "Queued", label: "Queued for worker" },
  { match: "Stage 1", label: "STAC search & ingestion" },
  { match: "Stage 2", label: "Spectral indices & composites" },
  { match: "Stage 3: Random Forest", label: "Random Forest classification" },
  { match: "Stage 3: change", label: "Change detection & risk patterns" },
  { match: "Stage 3: SAM", label: "SAM hyperspectral tagging" },
  { match: "Stage 4", label: "Validation & uncertainty audit" },
  { match: "Stage 5", label: "Evidence packaging (SHA-256 + PDF)" },
  { match: "Uploading", label: "Publishing to object storage" },
];

const STATE_BADGE: Record<JobState, Tone> = {
  PENDING: "primary", RUNNING: "primary", SUCCESS: "success", FAILED: "danger",
};

export function stageIndex(job: Job): number {
  if (job.status === "SUCCESS") return STAGES.length;
  if (!job.stage || job.status === "PENDING") return 0;
  const i = STAGES.findIndex((s) => job.stage!.startsWith(s.match));
  return i < 0 ? 0 : i;
}

export function RunProgress({ run, onOpen, onDismiss }: { run: Job; onOpen: () => void; onDismiss: () => void }) {
  const idx = stageIndex(run);
  const failed = run.status === "FAILED";
  return (
    <section className="panel run">
      <header className="panel-head">
        <h3>{run.site_name}</h3>
        <Badge tone={STATE_BADGE[run.status]}>{run.status}</Badge>
      </header>
      <ol className="stages">
        {STAGES.map((s, i) => {
          const state = failed && i === idx ? "failed" : i < idx ? "done" : i === idx && !failed ? "active" : "todo";
          return (
            <li key={s.label} className={state}>
              <span className="stage-dot" aria-hidden>{state === "done" ? "✓" : state === "failed" ? "✕" : ""}</span>
              {s.label}
            </li>
          );
        })}
      </ol>
      {failed && <Note tone="danger" role="alert">{run.error}</Note>}
      <div className="run-actions">
        {run.status === "SUCCESS" && <Button size="sm" onClick={onOpen}>Open results</Button>}
        {(failed || run.status === "SUCCESS") && <Button variant="outline" size="sm" onClick={onDismiss}>Dismiss</Button>}
      </div>
    </section>
  );
}

interface Props {
  aoi: Polygon | null;
  tool: DrawTool;
  onTool: (t: DrawTool) => void;
  onClear: () => void;
  onUpload: () => void;
  onSubmitted: (job: Job) => void;
  onClose: () => void;
}

export default function CustomAoiPanel({ aoi, tool, onTool, onClear, onUpload, onSubmitted, onClose }: Props) {
  const inBrowser = useInBrowser();
  const today = isoDate(new Date());
  const [name, setName] = useState("Custom AOI");
  const [target, setTarget] = useState(shiftYears(today, 0));
  const [baseline, setBaseline] = useState(shiftYears(today, -2));
  const [useBaseline, setUseBaseline] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const km2 = aoi ? polygonAreaKm2(aoi) : 0;
  const problems: string[] = [];
  if (aoi && km2 > MAX_KM2) problems.push(`AOI is ${fixed(km2)} km²; the limit is ${MAX_KM2} km²`);
  if (target > today) problems.push("Target date cannot be in the future");
  if (target < S2_START) problems.push(`Sentinel-2 L2A starts ${S2_START}`);
  if (useBaseline && baseline >= target) problems.push("Baseline must be before the target date");
  if (useBaseline && baseline < S2_START) problems.push(`Baseline predates Sentinel-2 L2A (${S2_START})`);

  const submit = async () => {
    if (!aoi) return;
    setBusy(true);
    setError(null);
    try {
      const job = await api.createJob({ aoi_geojson: aoi, target_date: target, baseline_date: useBaseline ? baseline : null, site_name: name.trim() || "Custom AOI" });
      onSubmitted(job);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel custom">
      <header className="panel-head">
        <h3>Live custom AOI analysis</h3>
        <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
      </header>
      <p className="muted">
        Draw an area on the map, or upload a GeoJSON file with one polygon. The worker searches Sentinel-2 L2A (&lt; 20% cloud, ±15 days of each date), runs the full
        5-stage pipeline and seals the evidence package. A typical 60 km² run takes about 2 minutes.
      </p>

      <div className="draw-tools">
        <Button variant="outline" size="sm" aria-pressed={tool === "rectangle"} onClick={() => onTool(tool === "rectangle" ? "off" : "rectangle")}
          icon={<RectangleHorizontal aria-hidden />}>
          Rectangle
        </Button>
        <Button variant="outline" size="sm" aria-pressed={tool === "polygon"} onClick={() => onTool(tool === "polygon" ? "off" : "polygon")}
          icon={<Pentagon aria-hidden />}>
          Polygon
        </Button>
        <Button variant="outline" size="sm" icon={<Upload aria-hidden />} onClick={onUpload}>Upload</Button>
        {aoi && <Button variant="ghost" size="sm" onClick={onClear}>Clear</Button>}
      </div>
      {tool !== "off" && (
        <p className="hint">
          {tool === "rectangle" ? "Click one corner on the map, then click the opposite corner." : "Click to add vertices; click the first vertex to close."}
        </p>
      )}

      {aoi ? (
        <div className={`aoi-area ${km2 > MAX_KM2 ? "bad" : ""}`}>
          AOI area <strong className="mono">{fixed(km2)} km²</strong> <span className="muted">/ {MAX_KM2} km² limit · drag vertices to edit</span>
        </div>
      ) : (
        <div className="aoi-area muted">No AOI drawn yet.</div>
      )}

      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Input label="Site name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
        <Checkbox checked={useBaseline} onChange={setUseBaseline}>Compare with a baseline date</Checkbox>
        {/* These start from today's date, which can't be in the page's ready-made HTML. */}
        {inBrowser && (
          <div className="form-row">
            <DatePicker label="Baseline date" value={baseline} min={S2_START} disabled={!useBaseline} onChange={setBaseline} />
            <DatePicker label="Target date" value={target} min={S2_START} onChange={setTarget} />
          </div>
        )}
        {problems.map((p) => <p key={p} className="error-text">{p}</p>)}
        {error && <Note tone="danger" role="alert">{error}</Note>}
        <Button type="submit" block loading={busy} disabled={!aoi || problems.length > 0}>Run live analysis</Button>
      </form>
    </section>
  );
}
