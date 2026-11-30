"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { ServiceStatusDot, useServiceStatus } from "@/components/AppStatus";
import { Badge, Button, Checkbox, Input, Note, Select, Spinner, type Tone } from "@/components/common";
import {
  api, errorMessage, type Aoi, type AssessRequest, type CropType, type DemoCase, type Envelope, type JobRow, type JobState,
  type PendingBody,
} from "@/lib/agri/api";
import { fmt, shiftEast, shortId } from "@/lib/agri/format";
import type { AgriMapProps } from "./AgriMap";
import EvidenceReport from "./EvidenceReport";
import ResponseCard, { type AssessResponse } from "./ResponseCard";
import { useUnsavedWork } from "@/lib/unsaved";

const AgriMap = dynamic(() => import("./AgriMap"), {
  ssr: false,
  loading: () => <div className="agri-map-frame map-loading">Loading map…</div>,
});

type DuplicateMode = "shift15" | "exact";
type DemoName = "beed" | "town";

const DEMOS: Record<DemoName, { caseId: string; label: string }> = {
  beed: { caseId: "beed_soybean_2023", label: "Demo · Beed Kharif soybean 2023 (cropland)" },
  town: { caseId: "beed_town_negative_control", label: "Negative control · Beed town centre (built-up)" },
};
const CROPS: [CropType, string][] = [
  ["soybean", "Soybean (Kharif)"], ["cotton", "Cotton (Kharif)"], ["sugarcane", "Sugarcane"], ["wheat", "Wheat (Rabi)"],
];
const STATE_BADGE: Record<JobState, Tone> = { PENDING: "primary", RUNNING: "primary", COMPLETED: "success", FAILED: "danger" };
const POLL_MS = 3000;
const MAX_FAILED_POLLS = 10;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const noAnswer = (status: number) => status === 0 || status === 502 || status === 503 || status === 504;

export default function AgriDashboard() {
  const service = useServiceStatus("agri");
  const [aoi, setAoi] = useState<Aoi | null>(null);
  const [loadedAoi, setLoadedAoi] = useState<AgriMapProps["loadedAoi"]>(null);
  const [duplicateAoi, setDuplicateAoi] = useState<Aoi | null>(null);
  const [damage, setDamage] = useState<AgriMapProps["damage"]>(null);

  const [crop, setCrop] = useState<CropType>("soybean");
  const [baseline, setBaseline] = useState("2023-07-15");
  const [target, setTarget] = useState("2023-09-15");
  const [force, setForce] = useState(false);
  const [duplicateMode, setDuplicateMode] = useState<DuplicateMode>("shift15");

  const [envelope, setEnvelope] = useState<Envelope | null>(null);
  /** The request behind the report on screen, for the duplicate test. Cleared when the area changes. */
  const [assessed, setAssessed] = useState<AssessRequest | null>(null);
  const [response, setResponse] = useState<AssessResponse | null>(null);
  const [progress, setProgress] = useState<{ text: string; busy: boolean } | null>(null);
  // Once it has been sent, the job is saved even if the page is refreshed.
  useUnsavedWork("your area in Agri", !!aoi && !assessed && !progress?.busy);
  const [jobs, setJobs] = useState<JobRow[]>([]);

  const results = useRef<HTMLElement>(null);
  const demoCases = useRef<DemoCase[] | null>(null);
  // Each action takes a new number; replies to older actions are ignored, so a slow job can't replace newer results.
  const action = useRef(0);
  const following = useRef(false);

  const begin = useCallback(() => {
    following.current = false;
    return ++action.current;
  }, []);

  const refreshJobs = useCallback(async () => {
    const { status, body } = await api.jobs();
    if (status === 200) setJobs(body);
  }, []);

  const showEvidence = useCallback((next: Envelope): AssessRequest => {
    const { canonical_aoi, evidence, job } = next.package;
    const request: AssessRequest = {
      aoi: canonical_aoi, baseline_date: job.baseline_date, target_date: job.target_date, crop_type: job.crop_type,
    };
    following.current = false;
    setEnvelope(next);
    setAssessed(request);
    setAoi(canonical_aoi);
    setLoadedAoi({ geometry: canonical_aoi });
    setDamage(evidence.pixel_level_damage);
    setCrop(job.crop_type);
    setBaseline(job.baseline_date);
    setTarget(job.target_date);
    setProgress(null);
    window.history.replaceState(null, "", `?job=${encodeURIComponent(job.job_id)}`);
    void refreshJobs();
    return request;
  }, [refreshJobs]);

  /** Waits for a job, then shows its report. Returns its request, or null if it failed or was superseded. */
  const follow = useCallback(async (jobId: string, token: number): Promise<AssessRequest | null> => {
    const started = Date.now();
    let failures = 0;
    following.current = true;
    void refreshJobs();
    for (;;) {
      const { status, body } = await api.evidence(jobId);
      if (token !== action.current) return null;
      if (status === 200) return showEvidence(body as Envelope);
      const pending = body as PendingBody;
      if (noAnswer(status) && ++failures < MAX_FAILED_POLLS) {
        setProgress({ busy: true, text: `Job ${shortId(jobId)}: no answer from the API, trying again…` });
      } else if (status === 202) {
        failures = 0;
        const seconds = Math.round((Date.now() - started) / 1000);
        setProgress({
          busy: true,
          text: `Job ${shortId(jobId)} ${pending.status} · ${seconds}s — fetching Sentinel-2, Sentinel-1, WorldCover and Open-Meteo, then running the model…`,
        });
      } else {
        following.current = false;
        setProgress({
          busy: false,
          text: `Job ${shortId(jobId)} could not be opened: ${[errorMessage(pending), pending.job?.error].filter(Boolean).join(" · ")}`,
        });
        void refreshJobs();
        return null;
      }
      await sleep(POLL_MS);
      if (token !== action.current) return null;
    }
  }, [refreshJobs, showEvidence]);

  const submit = useCallback(async (request: AssessRequest, context: string): Promise<AssessRequest | null> => {
    const token = begin();
    setDuplicateAoi(null);
    setResponse(null);
    setProgress({ busy: true, text: "Submitting — SHA-256 fingerprint + PostGIS overlap check…" });
    const result = await api.assess(request);
    if (token !== action.current) return null;
    setResponse({ ...result, context });
    const { status, body } = result;
    if (status === 200 && body.evidence_package) return showEvidence(body.evidence_package);
    if ((status === 200 || status === 202) && body.job_id) return follow(body.job_id, token);
    setProgress(null);
    return null;
  }, [begin, follow, showEvidence]);

  const openJob = useCallback((jobId: string) => {
    const token = begin();
    setDuplicateAoi(null);
    setResponse(null);
    setProgress({ busy: true, text: `Opening job ${shortId(jobId)}…` });
    return follow(jobId, token);
  }, [begin, follow]);

  const loadDemo = useCallback(async (name: DemoName): Promise<AssessRequest | null> => {
    const token = begin();
    setProgress({ busy: true, text: "Loading demo…" });
    if (!demoCases.current) {
      const { status, body } = await api.demoCases();
      if (token !== action.current) return null;
      if (status !== 200) {
        setProgress({ busy: false, text: `The demo could not be loaded: ${errorMessage(body as PendingBody)}` });
        return null;
      }
      demoCases.current = body;
    }
    const { caseId, label } = DEMOS[name];
    const found = demoCases.current.find((c) => c.case_id === caseId);
    if (!found) {
      setProgress({ busy: false, text: `Demo case ${caseId} was not found` });
      return null;
    }
    const geometry = found.request.aoi;
    const area = geometry.type === "Feature" ? geometry.geometry : geometry;
    setAoi(area);
    setAssessed(null);
    setDamage(null);
    setLoadedAoi({ geometry: area });
    return submit({ ...found.request, aoi: area }, label);
  }, [begin, submit]);

  const testDuplicate = useCallback(async (request: AssessRequest, mode: DuplicateMode) => {
    const token = begin();
    const area = mode === "shift15" ? shiftEast(request.aoi, 15) : request.aoi;
    setDuplicateAoi(area);
    setProgress({ busy: true, text: "Re-submitting the same request…" });
    const result = await api.assess({ ...request, aoi: area });
    if (token !== action.current) return;
    setResponse({
      ...result,
      context: mode === "shift15" ? "Duplicate test · AOI shifted 15 m east (cyan dashed)" : "Duplicate test · exact resubmission",
    });
    results.current?.scrollTo({ top: 0, behavior: "smooth" });
    setProgress(null);
    // A very small field can genuinely miss the overlap limit, which starts a new job.
    if (result.status === 202 && result.body.job_id) await follow(result.body.job_id, token);
    else void refreshJobs();
  }, [begin, follow, refreshJobs]);

  const changeAoi = useCallback((next: Aoi | null) => {
    const stillRunning = following.current;
    begin();
    setAoi(next);
    setAssessed(null);
    setDamage(null);
    setDuplicateAoi(null);
    setProgress(stillRunning
      ? { busy: false, text: "The earlier job is still running. You can open it from Job history." } : null);
  }, [begin]);

  // Links: ?demo=beed|town (add &dup=1 to run the duplicate test) and ?job=<id>.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const demo = params.get("demo");
    const job = params.get("job");
    void refreshJobs();
    if (demo === "beed" || demo === "town") {
      void loadDemo(demo).then((request) => {
        if (request && params.get("dup") === "1") void testDuplicate(request, "shift15");
      });
    } else if (job) {
      void openJob(job);
    }
    return () => {
      begin(); // stop following jobs when leaving the page
    };
  }, [begin, loadDemo, openJob, refreshJobs, testDuplicate]);

  const jobId = envelope?.package.job.job_id;

  return (
    <div className="agri-app">
      <div className="toolbar">
        <div className="brand">
          <h1 className="text-heading-16">AgriProof</h1>
          <span className="text-label-12 text-secondary-tone">Crop-loss evidence</span>
        </div>
        <div className="actions" role="group" aria-label="Demos">
          <Button size="sm" onClick={() => loadDemo("beed")}>Load Demo Parcel (Beed Kharif Soybean 2023)</Button>
          <Button size="sm" variant="outline" onClick={() => loadDemo("town")}>Urban Negative Control (Beed Town)</Button>
        </div>
        <div className="duplicate-test" role="group" aria-label="Duplicate test">
          <Button size="sm" variant="outline" disabled={!assessed}
            title={assessed ? "Submit this field again" : "Load or assess a field first"}
            onClick={() => assessed && testDuplicate(assessed, duplicateMode)}>
            Test Duplicate AOI Detection
          </Button>
          <Select label="Duplicate test mode" hideLabel value={duplicateMode}
            onChange={(e) => setDuplicateMode(e.target.value as DuplicateMode)}>
            <option value="shift15">shift 15 m east</option>
            <option value="exact">exact resubmit</option>
          </Select>
        </div>
        <ServiceStatusDot status={service} />
      </div>

      <main className="layout">
        <div className="left">
          <AgriMap aoi={aoi} loadedAoi={loadedAoi} duplicateAoi={duplicateAoi} damage={damage} onAoiChange={changeAoi} />

          <form className="panel" aria-label="New assessment" onSubmit={(e) => {
            e.preventDefault();
            if (!aoi) return;
            void submit({ aoi, crop_type: crop, baseline_date: baseline, target_date: target, force_recompute: force },
              "Assessment request");
          }}>
            <div className="form-grid">
              <Select label="Crop" value={crop} onChange={(e) => setCrop(e.target.value as CropType)}>
                {CROPS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </Select>
              <Input label="Baseline date" type="date" required value={baseline}
                onChange={(e) => setBaseline(e.target.value)} />
              <Input label="Target date" type="date" required value={target}
                onChange={(e) => setTarget(e.target.value)} />
            </div>
            <div className="form-actions">
              <Checkbox checked={force} onChange={setForce}>Force recompute (bypass dedup)</Checkbox>
              <Button type="submit" size="sm" disabled={!aoi}>Run assessment</Button>
            </div>
            <p className="text-label-12 text-secondary-tone" data-testid="aoi-hint">
              {aoi
                ? "Parcel ready. Set crop and dates, then run the assessment (duplicates are detected before any compute)."
                : "Draw a parcel with the polygon or rectangle tool (top-left of the map), or load a demo case."}
            </p>
          </form>

          <section className="panel history" aria-labelledby="history-title">
            <div className="panel-head">
              <h2 id="history-title" className="text-heading-14">Job history</h2>
              <Button size="sm" variant="ghost" onClick={refreshJobs}>Refresh</Button>
            </div>
            {jobs.length === 0 && <p className="text-label-13 text-secondary-tone">No jobs to show.</p>}
            <ol>
              {jobs.map((job) => (
                <li key={job.job_id}>
                  <button type="button" aria-current={job.job_id === jobId || undefined} onClick={() => openJob(job.job_id)}>
                    <Badge tone={STATE_BADGE[job.status]}>{job.status}</Badge>
                    <span>
                      {job.crop_type} · {fmt(job.lat, 4)}, {fmt(job.lon, 4)} · {fmt(job.aoi_area_ha, 1)} ha
                      <span className="text-secondary-tone"> · {job.baseline_date} → {job.target_date}</span>
                    </span>
                    <span className="text-secondary-tone">{job.source} · {shortId(job.job_id)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <section className="results" ref={results} aria-label="Results">
          {service.state === "offline" && (
            <Note tone="warning" role="status">
              <strong>The agri app is offline.</strong>
              <p>Start it from the project folder, then wait a moment:</p>
              <p><code>docker compose up -d agri-api agri-worker</code></p>
            </Note>
          )}
          {response && <ResponseCard response={response} />}
          <div role="status">
            {progress && (
              <Note tone="neutral" className="progress">{progress.busy && <Spinner />} <span>{progress.text}</span></Note>
            )}
          </div>
          {envelope ? <EvidenceReport key={jobId} envelope={envelope} /> : (
            <div className="intro">
              <h2 className="text-heading-24">Auditable crop-loss evidence from Sentinel-2, Sentinel-1 and Open-Meteo</h2>
              <p className="text-copy-16 text-secondary-tone">
                Load the Beed demo parcel to see a complete evidence package: the 17-feature vector, explicit{" "}
                <Badge strong tone="warning" icon="⚠">NOT MEASURED</Badge> flags, held-out model metrics, and a
                signed, printable dossier.
              </p>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
