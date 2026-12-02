"use client";

import { MapTrifold } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useServiceStatus } from "@/components/AppStatus";
import { Button, Note, Spinner, type Tone } from "@/components/common";
import Rail, { type RailSection } from "@/components/workspace/Rail";
import {
  api, errorMessage, type Aoi, type AssessRequest, type DemoCase, type JobRow, type PendingBody,
} from "@/lib/agri/api";
import { shiftEast, shortId } from "@/lib/agri/format";
import {
  DEFAULT_SORT, newestFinished, parcelsOf, searchParcels, submittable, type Parcel, type Sort,
} from "@/lib/agri/parcels";
import type { Basemap } from "@/lib/map/basemaps";
import { useUnsavedWork } from "@/lib/unsaved";
import type { Overlay } from "./AgriMap";
import AssessDialog, { type AssessStart } from "./parcels/AssessDialog";
import LayerPanel from "./parcels/LayerPanel";
import ParcelMenu, { type DuplicateMode, type ParcelActions } from "./parcels/ParcelMenu";
import ParcelTable from "./parcels/ParcelTable";
import ParcelToolbar from "./parcels/ParcelToolbar";
import ResultsSidebar from "./parcels/ResultsSidebar";
import RunsPanel from "./parcels/RunsPanel";
import { useEvidence } from "./parcels/useEvidence";
import ResponseCard, { type AssessResponse } from "./ResponseCard";

const AgriMap = dynamic(() => import("./AgriMap"), {
  ssr: false,
  loading: () => <div className="agri-map map-loading">Loading map…</div>,
});

type View = "parcels" | "parcel" | "draw";
type Section = "parcels";
const SECTIONS: RailSection<Section>[] = [{ id: "parcels", label: "Parcels", Icon: MapTrifold }];

type DemoName = "beed" | "town";
const DEMOS: Record<DemoName, { caseId: string; label: string }> = {
  beed: { caseId: "beed_soybean_2023", label: "Demo · Beed Kharif soybean 2023 (cropland)" },
  town: { caseId: "beed_town_negative_control", label: "Negative control · Beed town centre (built-up)" },
};
const DUPLICATE_CONTEXT: Record<DuplicateMode, string> = {
  shift15: "Duplicate test · AOI shifted 15 m east (cyan dashed)",
  exact: "Duplicate test · exact resubmission",
};
/** What a new assessment starts with when there's none to copy. */
const DEFAULTS = { crop: "soybean", baseline: "2023-07-15", target: "2023-09-15" } as const;

/** The same widths as Mining's (see its Dashboard). */
const PHONE_WIDTH = 860;
const RUNS_WIDTH = 1240;
const POLL_MS = 3000;

const NO_OVERLAYS = new Set<Overlay>();

/** Where the page is, as an address. Old links (`?job=`, `?demo=`) still work. */
function addressOf(view: View, parcel: Parcel | null, jobId: string | null): string {
  if (view === "draw") return "?draw=1";
  if (view === "parcel" && jobId) return `?job=${encodeURIComponent(jobId)}`;
  if (view === "parcel" && parcel) return `?parcel=${encodeURIComponent(parcel.key)}`;
  return "";
}

/**
 * Agriculture Reports, laid out like Mining (the user's request, 2026-12-02): an icon strip, a table of parcels, and an open
 * parcel with its assessments in one sidebar and the chosen one's evidence in a second, over a full-size map.
 */
export default function Dashboard() {
  const service = useServiceStatus("agri");
  const [jobs, setJobs] = useState<JobRow[] | null>(null);
  const [view, setView] = useState<View>("parcels");
  const [openKey, setOpenKey] = useState<string | null>(null);
  /** The assessment on the map, whose results open in the second sidebar. */
  const [shown, setShown] = useState<{ id: string; byUser: boolean } | null>(null);
  const [resultsOpen, setResultsOpen] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("satellite");
  const [hidden, setHidden] = useState<Set<Overlay>>(NO_OVERLAYS);
  const [draft, setDraft] = useState<Aoi | null>(null);
  const [editKey, setEditKey] = useState(0);
  const [fitTo, setFitTo] = useState<{ geometry: Aoi } | null>(null);
  const [duplicateAoi, setDuplicateAoi] = useState<Aoi | null>(null);
  const [response, setResponse] = useState<AssessResponse | null>(null);
  const [assess, setAssess] = useState<{ start: AssessStart; button: HTMLElement | null } | null>(null);
  const [notice, setNotice] = useState<{ tone: Tone; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);

  useUnsavedWork("your area in Agriculture", view === "draw" && !!draft);

  // Each visit takes a new number; replies to an older one are ignored, so a slow reply can't take the user back.
  const visit = useRef(0);
  const demoCases = useRef<DemoCase[] | null>(null);

  const parcels = useMemo(() => parcelsOf(jobs ?? []), [jobs]);
  const parcel = parcels.find((p) => p.key === openKey) ?? null;
  const shownRun = parcel?.runs.find((run) => run.job_id === shown?.id) ?? null;
  const { state: evidence, retry } = useEvidence(view === "parcel" && shownRun ? shownRun.job_id : null, shownRun?.status);
  const envelope = evidence.kind === "ready" ? evidence.envelope : null;

  /** The newest list, for code that runs before the page has re-rendered with it. */
  const latestJobs = useRef<JobRow[] | null>(null);
  const refreshJobs = useCallback(async (): Promise<JobRow[] | null> => {
    const { status, body } = await api.jobs();
    if (status !== 200) return null;
    latestJobs.current = body;
    setJobs(body);
    return body;
  }, []);

  // Pending and running jobs are followed by polling the list, so their cards and results update by themselves.
  const active = jobs?.some((job) => job.status === "PENDING" || job.status === "RUNNING");
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => void refreshJobs(), POLL_MS);
    return () => clearTimeout(timer);
  }, [active, jobs, refreshJobs]);

  const setUrl = (search: string, push: boolean) => {
    if (window.location.search === search) return;
    const url = `${window.location.pathname}${search}`;
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  };

  // ------------------------------------------------------------ moving around

  const goTable = useCallback((push = true) => {
    ++visit.current;
    setView("parcels");
    setOpenKey(null);
    setShown(null);
    setLayersOpen(false);
    setDuplicateAoi(null);
    setResponse(null);
    setAssess(null);
    setUrl("", push);
  }, []);

  /** Opens a parcel. Without a job, its newest finished assessment is shown. */
  const openParcel = useCallback((next: Parcel, { jobId, push = true, keepResponse = false }: {
    jobId?: string; push?: boolean; keepResponse?: boolean;
  } = {}) => {
    ++visit.current;
    const run = (jobId && next.runs.find((r) => r.job_id === jobId)) || newestFinished(next) || next.latest;
    const width = window.innerWidth;
    setView("parcel");
    setOpenKey(next.key);
    setShown({ id: run.job_id, byUser: false });
    setResultsOpen(true);
    setSidebarOpen(!(width > PHONE_WIDTH && width < RUNS_WIDTH));
    setDuplicateAoi(null);
    setDraft(null);
    if (!keepResponse) setResponse(null);
    if (next.aoi) setFitTo({ geometry: next.aoi });
    setUrl(addressOf("parcel", next, run.job_id), push);
  }, []);

  const startDraw = useCallback((copy: Aoi | null = null, push = true) => {
    ++visit.current;
    setView("draw");
    setOpenKey(null);
    setShown(null);
    setLayersOpen(false);
    setDuplicateAoi(null);
    setResponse(null);
    setSidebarOpen(true);
    setDraft(copy);
    if (copy) {
      setEditKey((n) => n + 1);
      setFitTo({ geometry: copy });
    }
    setUrl("?draw=1", push);
  }, []);

  const chooseRun = (jobId: string) => {
    setShown({ id: jobId, byUser: true });
    setResultsOpen(true);
    setDuplicateAoi(null);
    setUrl(addressOf("parcel", parcel, jobId), false);
  };

  const closeResults = () => {
    setResultsOpen(false);
    setLayersOpen(false);
    setUrl(addressOf("parcel", parcel, null), false);
  };

  /** Finds a job's parcel, reloading the list once if it isn't there yet (such as a job that was just started). */
  const parcelOf = useCallback(async (jobId: string): Promise<Parcel | null> => {
    const find = (list: JobRow[] | null) => parcelsOf(list ?? []).find((p) => p.runs.some((r) => r.job_id === jobId)) ?? null;
    return find(latestJobs.current) ?? find(await refreshJobs());
  }, [refreshJobs]);

  // ------------------------------------------------------------ requests

  /** Sends a request, shows how the API answered, and opens the job's parcel. */
  const submit = useCallback(async (request: AssessRequest, context: string, push = true): Promise<string | null> => {
    const token = ++visit.current;
    const result = await api.assess(request);
    if (token !== visit.current) return null;
    const reply = { ...result, context };
    const jobId = result.status < 300 ? result.body.overlapping_job_id ?? result.body.job_id : undefined;
    if (!jobId) {
      setResponse(reply);
      return null;
    }
    const found = await parcelOf(jobId);
    if (token !== visit.current) return null;
    if (found) openParcel(found, { jobId, push, keepResponse: true });
    setResponse(reply);
    return jobId;
  }, [openParcel, parcelOf]);

  /** Submits the same request again, moved 15 m east or exactly the same, to show duplicate detection. */
  const testDuplicate = useCallback(async (request: AssessRequest, mode: DuplicateMode) => {
    const token = ++visit.current;
    const area = mode === "shift15" ? shiftEast(request.aoi, 15) : request.aoi;
    setDuplicateAoi(area);
    setBusy("Re-submitting the same request…");
    const result = await api.assess({ ...request, aoi: area });
    setBusy(null);
    if (token !== visit.current) return;
    setResponse({ ...result, context: DUPLICATE_CONTEXT[mode] });
    const matched = result.body.overlapping_job_id;
    if (matched && parcel?.runs.some((run) => run.job_id === matched)) {
      setShown({ id: matched, byUser: false });
      setResultsOpen(true);
    }
    // A very small field can genuinely miss the overlap limit, which starts a new job on a new parcel.
    void refreshJobs();
  }, [parcel, refreshJobs]);

  const loadDemo = useCallback(async (name: DemoName, duplicate: boolean, push: boolean) => {
    const token = ++visit.current;
    setBusy("Loading demo…");
    if (!demoCases.current) {
      const { status, body } = await api.demoCases();
      if (token !== visit.current) return;
      if (status !== 200) {
        setBusy(null);
        setNotice({ tone: "danger", text: `The demo could not be loaded: ${errorMessage(body as PendingBody)}` });
        return;
      }
      demoCases.current = body;
    }
    const { caseId, label } = DEMOS[name];
    const found = demoCases.current.find((c) => c.case_id === caseId);
    if (!found) {
      setBusy(null);
      setNotice({ tone: "danger", text: `Demo case ${caseId} was not found.` });
      return;
    }
    const geometry = found.request.aoi;
    const request = { ...found.request, aoi: geometry.type === "Feature" ? geometry.geometry : geometry };
    const jobId = await submit(request, label, push);
    setBusy(null);
    if (!jobId) {
      // The request was refused, so show where it was and how the API answered.
      setView((current) => (current === "parcels" ? "draw" : current));
      setDraft(request.aoi);
      setFitTo({ geometry: request.aoi });
      return;
    }
    if (duplicate) await testDuplicate(request, "shift15");
  }, [submit, testDuplicate]);

  // ------------------------------------------------------------ links, Back and Forward

  const followUrl = useCallback(async (push: boolean) => {
    const params = new URLSearchParams(window.location.search);
    const demo = params.get("demo");
    const jobId = params.get("job");
    const key = params.get("parcel");
    setNotice(null);
    if (demo === "beed" || demo === "town") {
      await loadDemo(demo, params.get("dup") === "1", false);
    } else if (jobId) {
      const token = ++visit.current;
      setBusy(`Opening assessment ${shortId(jobId)}…`);
      const found = await parcelOf(jobId);
      setBusy(null);
      if (token !== visit.current) return;
      if (found) openParcel(found, { jobId, push });
      else {
        goTable(false);
        setNotice({ tone: "danger", text: `Assessment ${jobId} wasn't found.` });
      }
    } else if (key) {
      const list = latestJobs.current ?? await refreshJobs();
      const found = parcelsOf(list ?? []).find((p) => p.key === key);
      if (found) openParcel(found, { jobId: newestFinished(found)?.job_id, push: false });
      else goTable(false);
    } else if (params.get("draw") === "1") {
      startDraw(null, false);
    } else {
      goTable(false);
    }
  }, [goTable, loadDemo, openParcel, parcelOf, refreshJobs, startDraw]);

  const follow = useRef(followUrl);
  useEffect(() => {
    follow.current = followUrl;
  });
  useEffect(() => {
    void refreshJobs().then(() => follow.current(false));
    const onPop = () => void follow.current(false);
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      ++visit.current; // stop following replies when leaving the page
    };
  }, [refreshJobs]);

  // ------------------------------------------------------------ menus and dialogs

  const actions: ParcelActions = {
    onOpen: (next) => openParcel(next),
    onCopyLink: async (next) => {
      try {
        await navigator.clipboard.writeText(new URL(`/agriculture${addressOf("parcel", next, null)}`, window.location.href).href);
        setNotice({ tone: "success", text: "Link copied." });
      } catch {
        setNotice({ tone: "danger", text: "The browser didn't allow copying." });
      }
    },
    onEditCopy: (next) => next.aoi && startDraw(submittable(next.aoi)),
    onDuplicate: (mode) => {
      const run = shownRun?.status === "COMPLETED" ? shownRun : null;
      if (!run || !parcel?.aoi) return;
      const aoi = envelope?.package.job.job_id === run.job_id ? envelope.package.canonical_aoi : submittable(parcel.aoi);
      void testDuplicate({ aoi, baseline_date: run.baseline_date, target_date: run.target_date, crop_type: run.crop_type }, mode);
    },
  };

  const openAssess = (button: HTMLElement) => {
    const aoi = view === "draw" ? draft : parcel?.aoi && submittable(parcel.aoi);
    if (!aoi) return;
    const from = shownRun ?? parcel?.latest;
    setAssess({
      button,
      start: {
        aoi, name: view === "draw" ? "the new parcel" : parcel!.name,
        crop: from?.crop_type ?? DEFAULTS.crop, baseline: from?.baseline_date ?? DEFAULTS.baseline,
        target: from?.target_date ?? DEFAULTS.target,
      },
    });
  };

  const toggleOverlay = (overlay: Overlay) => {
    const next = new Set(hidden);
    if (!next.delete(overlay)) next.add(overlay);
    setHidden(next);
  };

  // ------------------------------------------------------------ the page

  const listing = view === "parcels";
  const sidebarShown = !listing && sidebarOpen;
  const resultsShown = view === "parcel" && resultsOpen && !!shownRun;
  const layersShown = view === "parcel" && layersOpen;
  const damage = view === "parcel" && envelope?.package.job.job_id === shownRun?.job_id
    ? envelope?.package.evidence.pixel_level_damage ?? null : null;
  const responseCard = response && <ResponseCard response={response} onClose={() => setResponse(null)} />;

  const messages = (
    <>
      {service.state === "offline" && (
        <Note tone="warning" role="status">
          <strong>The agriculture app is offline.</strong>
          <p>Start it from the project folder, then wait a moment:</p>
          <p><code>docker compose up -d agri-api agri-worker</code></p>
        </Note>
      )}
      {notice && (
        <Note tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}
          action={<Button variant="ghost" size="sm" onClick={() => setNotice(null)}>Dismiss</Button>}>
          {notice.text}
        </Note>
      )}
    </>
  );

  return (
    <main className="agri-app" data-sidebar={sidebarShown ? "open" : "closed"} data-results={resultsShown ? "open" : "closed"}
      data-layers={layersShown ? "open" : undefined} data-view={listing ? "aois" : "aoi"} data-mode={view}>
      <Rail app="agri" label="Agriculture tools" sections={SECTIONS} current="parcels" selected="parcels" open={sidebarShown}
        sidebarId="agri-sidebar" onSelect={() => goTable()} onToggle={listing ? null : () => setSidebarOpen(!sidebarOpen)} />
      <h1 className="sr-only">Agriculture Reports</h1>

      <div id="agri-sidebar" className="sidebar" hidden={!sidebarShown}>
        <div className="sidebar-body">
          {view === "parcel" && parcel && (
            <RunsPanel parcel={parcel} response={responseCard} onMap={shownRun?.job_id ?? null}
              chosen={resultsShown ? shownRun!.job_id : null} onChoose={chooseRun} onAssess={openAssess}
              menu={<ParcelMenu parcel={parcel} canDuplicate={shownRun?.status === "COMPLETED"} actions={actions} />} />
          )}
          {view === "draw" && (
            <section className="section" aria-label="New parcel">
              <div className="explore-area runs-head">
                <span>
                  <span className="runs-name"><h2>New parcel</h2></span>
                  <span>{draft ? "Outline ready" : "No outline yet"}</span>
                </span>
                <Button variant="secondary" size="sm" aria-haspopup="dialog" disabled={!draft} onClick={(e) => openAssess(e.currentTarget)}>
                  Run assessment
                </Button>
              </div>
              {responseCard}
              <p className="muted" data-testid="aoi-hint">
                {draft
                  ? "Parcel ready. Choose Run assessment to set the crop and dates. Duplicates are found before anything is computed."
                  : "Draw a parcel with the rectangle or polygon tool at the top left of the map. Edit moves its corners."}
              </p>
            </section>
          )}
        </div>
      </div>

      {resultsShown && parcel && shownRun && (
        <ResultsSidebar key={shownRun.job_id} name={parcel.name} run={shownRun} evidence={evidence} takeFocus={shown!.byUser}
          layers={{ open: layersOpen, onToggle: () => setLayersOpen(!layersOpen) }} onRetry={retry} onClose={closeResults} />
      )}

      <div className="map-area">
        {/* The map stays loaded behind the table, but can't be used. */}
        <div className="map-stage" inert={listing}>
          <AgriMap aoi={view === "draw" ? draft : parcel?.aoi ?? null} fitTo={fitTo} duplicateAoi={duplicateAoi} damage={damage}
            drawing={view === "draw"} editKey={editKey} onAoiChange={setDraft} basemap={basemap} onBasemap={setBasemap}
            hidden={hidden} resultsShown={resultsShown} />
          {layersShown && (
            <LayerPanel basemap={basemap} onBasemap={setBasemap} hidden={hidden} onToggle={toggleOverlay}
              onReset={() => { setHidden(NO_OVERLAYS); setBasemap("satellite"); }} onClose={() => setLayersOpen(false)} />
          )}
        </div>

        <div id="section-parcels" role="tabpanel" aria-labelledby="tab-parcels" className={listing ? "aoi-page" : "aoi-view"}>
          {listing ? (
            <>
              <ParcelToolbar search={search} onSearch={setSearch} onDraw={() => startDraw()} />
              <div className="aoi-messages">{messages}</div>
              <ParcelTable parcels={searchParcels(parcels, search)} total={parcels.length} loading={jobs === null}
                sort={sort} onSort={setSort} actions={actions} />
            </>
          ) : <div className="aoi-messages">{messages}</div>}
        </div>
        {busy && <div className="map-toast" role="status"><Spinner /> {busy}</div>}
      </div>

      <AssessDialog start={assess?.start ?? null} button={assess?.button ?? null} onClose={() => setAssess(null)}
        onSubmit={async (request) => {
          const context = view === "draw" ? "Assessment request · new parcel" : "Assessment request";
          await submit(request, context);
          setAssess(null);
        }} />
    </main>
  );
}
