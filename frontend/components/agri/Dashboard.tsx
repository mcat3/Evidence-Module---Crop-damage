"use client";

import { Compass, FunnelSimple, MagnifyingGlass, MapTrifold } from "@phosphor-icons/react";
import type { Geometry, Polygon } from "geojson";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useOfflineToast, useServiceStatus } from "@/components/AppStatus";
import { Button, Spinner } from "@/components/common";
import type { DrawTool } from "@/components/map/useDrawing";
import ExploreDialogs from "@/components/mining/explore/ExploreDialogs";
import ExploreFiltersPanel from "@/components/mining/explore/ExploreFiltersPanel";
import ExplorePanel from "@/components/mining/explore/ExplorePanel";
import ImageTabs from "@/components/mining/explore/ImageTabs";
import { useExplore } from "@/components/mining/explore/useExplore";
import IconButton from "@/components/workspace/IconButton";
import Rail, { type RailSection } from "@/components/workspace/Rail";
import SortMenu from "@/components/workspace/SortMenu";
import {
  api, errorMessage, type Aoi, type AssessRequest, type DemoCase, type JobRow, type PendingBody,
} from "@/lib/agri/api";
import { AGRI_EXPLORE, agriExploreApi, cropIndexUrl, type CropIndex } from "@/lib/agri/explore";
import { shiftEast, shortId } from "@/lib/agri/format";
import {
  DEFAULT_SORT, newestFinished, parcelsOf, runToShow, searchParcels, submittable, type Parcel, type Sort,
} from "@/lib/agri/parcels";
import type { Basemap } from "@/lib/map/basemaps";
import { IMAGE_SORTS, type ExploreImage, type ImageSort, type SavedArea } from "@/lib/mining/explore";
import { MAX_UPLOAD_BYTES, parseAoi } from "@/lib/mining/upload";
import { notify } from "@/lib/notify";
import { useUnsavedWork } from "@/lib/unsaved";
import type { Overlay } from "./AgriMap";
import AssessDialog, { type AssessStart } from "./parcels/AssessDialog";
import LayerPanel from "./parcels/LayerPanel";
import ParcelImages, { useCropIndices, useParcelImages } from "./parcels/ParcelImages";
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

type View = "parcels" | "parcel" | "draw" | "explore";
type Section = "explore" | "parcels";
/** In the same order as Mining's. */
const SECTIONS: RailSection<Section>[] = [
  { id: "explore", label: "Explore", Icon: Compass },
  { id: "parcels", label: "Parcels", Icon: MapTrifold },
];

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

const ignore = () => undefined;

/** Where the page is, as an address. Old links (`?job=`, `?demo=`) still work. */
function addressOf(view: View, parcel: Parcel | null, jobId: string | null): string {
  if (view === "draw") return "?draw=1";
  if (view === "explore") return "?explore=1";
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
  useOfflineToast(service, "agriculture", "docker compose up -d agri-api agri-worker");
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
  const [fitTo, setFitTo] = useState<{ geometry: Geometry } | null>(null);
  const [duplicateAoi, setDuplicateAoi] = useState<Aoi | null>(null);
  const [response, setResponse] = useState<AssessResponse | null>(null);
  const [assess, setAssess] = useState<{ start: AssessStart; button: HTMLElement | null } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  /** Explore's drawing tool, whose buttons are in its sidebar. */
  const [drawTool, setDrawTool] = useState<DrawTool>("off");
  /** Null until changed: open at first, except on phones, where it would cover the map. */
  const [imageFilters, setImageFilters] = useState<boolean | null>(null);
  /** An open parcel's saved image on the map, and the index it's drawn as, if any. */
  const [parcelImage, setParcelImage] = useState<ExploreImage | null>(null);
  const [cropIndex, setCropIndex] = useState<CropIndex | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useUnsavedWork("your area in Agriculture", view === "draw" && !!draft);

  /** For the "Saved" toast's Open AOI, which can be clicked long after this render. */
  const openSavedRef = useRef<(id: string) => void>(ignore);
  // Saved parcels are always loaded, because the table lists them.
  const explore = useExplore(view === "explore", true, (id) => openSavedRef.current(id), AGRI_EXPLORE);
  const areas = useRef<SavedArea[]>([]);
  areas.current = explore.savedAreas;

  // Each visit takes a new number; replies to an older one are ignored, so a slow reply can't take the user back.
  const visit = useRef(0);
  const demoCases = useRef<DemoCase[] | null>(null);

  const parcels = useMemo(() => parcelsOf(jobs ?? [], explore.savedAreas), [jobs, explore.savedAreas]);
  const parcel = parcels.find((p) => p.key === openKey) ?? null;
  const shownRun = parcel?.runs.find((run) => run.job_id === shown?.id) ?? null;
  const { state: evidence, retry } = useEvidence(view === "parcel" && shownRun ? shownRun.job_id : null, shownRun?.status);
  const envelope = evidence.kind === "ready" ? evidence.envelope : null;
  /** The open parcel's images, if it was saved in Explore. */
  const savedArea = view === "parcel" ? parcel?.saved ?? null : null;
  const parcelImages = useParcelImages(savedArea);
  const cropIndices = useCropIndices(!!savedArea);

  // A new object moves the map, such as when Explore opens a saved area or an image's footprint.
  useEffect(() => {
    if (explore.focus) setFitTo(explore.focus);
  }, [explore.focus]);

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
    setDrawTool("off");
    setUrl("", push);
  }, []);

  /** Explore keeps its area, images and filters while the user is elsewhere. */
  const goExplore = useCallback((push = true) => {
    ++visit.current;
    setView("explore");
    setOpenKey(null);
    setShown(null);
    setLayersOpen(false);
    setDuplicateAoi(null);
    setResponse(null);
    setAssess(null);
    setSidebarOpen(true);
    setUrl("?explore=1", push);
  }, []);

  /** Opens a parcel. Without a job, its newest finished assessment is shown. */
  const openParcel = useCallback((next: Parcel, { jobId, push = true, keepResponse = false }: {
    jobId?: string; push?: boolean; keepResponse?: boolean;
  } = {}) => {
    ++visit.current;
    const run = runToShow(next, jobId);
    const width = window.innerWidth;
    setView("parcel");
    setOpenKey(next.key);
    setShown(run && { id: run.job_id, byUser: false });
    setParcelImage(null);
    setCropIndex(null);
    setDrawTool("off");
    setResultsOpen(true);
    setSidebarOpen(!(width > PHONE_WIDTH && width < RUNS_WIDTH));
    setDuplicateAoi(null);
    setDraft(null);
    if (!keepResponse) setResponse(null);
    if (next.aoi) setFitTo({ geometry: next.aoi });
    setUrl(addressOf("parcel", next, run?.job_id ?? null), push);
  }, []);

  /** Opens a parcel saved in Explore, such as from the "Saved" toast. */
  const openSaved = useCallback((id: string) => {
    const found = parcelsOf(latestJobs.current ?? [], areas.current).find((p) => p.saved?.id === id);
    if (found) openParcel(found);
  }, [openParcel]);
  useEffect(() => {
    openSavedRef.current = openSaved;
  });

  const startDraw = useCallback((copy: Aoi | null = null, push = true) => {
    ++visit.current;
    setView("draw");
    setOpenKey(null);
    setShown(null);
    setLayersOpen(false);
    setDuplicateAoi(null);
    setResponse(null);
    setSidebarOpen(true);
    setDrawTool("off");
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
    const find = (list: JobRow[] | null) => parcelsOf(list ?? [], areas.current).find((p) => p.runs.some((r) => r.job_id === jobId)) ?? null;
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
        notify({ tone: "danger", text: `The demo could not be loaded: ${errorMessage(body as PendingBody)}` });
        return;
      }
      demoCases.current = body;
    }
    const { caseId, label } = DEMOS[name];
    const found = demoCases.current.find((c) => c.case_id === caseId);
    if (!found) {
      setBusy(null);
      notify({ tone: "danger", text: `Demo case ${caseId} was not found.` });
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
        notify({ tone: "danger", text: `Assessment ${jobId} wasn't found.` });
      }
    } else if (key) {
      const list = latestJobs.current ?? await refreshJobs();
      // A parcel saved in Explore may not be assessed yet, so the saved parcels are needed too.
      const saved = areas.current.length ? areas.current : await agriExploreApi.areas().catch(() => []);
      const found = parcelsOf(list ?? [], saved).find((p) => p.key === key);
      if (found) openParcel(found, { jobId: newestFinished(found)?.job_id, push: false });
      else goTable(false);
    } else if (params.get("draw") === "1") {
      startDraw(null, false);
    } else if (params.get("explore") === "1") {
      goExplore(false);
    } else {
      goTable(false);
    }
  }, [goExplore, goTable, loadDemo, openParcel, parcelOf, refreshJobs, startDraw]);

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
        notify({ tone: "success", text: "Link copied." });
      } catch {
        notify({ tone: "danger", text: "The browser didn't allow copying." });
      }
    },
    onEditCopy: (next) => next.aoi && startDraw(submittable(next.aoi)),
    onDuplicate: (mode) => {
      const run = shownRun?.status === "COMPLETED" ? shownRun : null;
      if (!run || !parcel?.aoi) return;
      const aoi = envelope?.package.job.job_id === run.job_id ? envelope.package.canonical_aoi : submittable(parcel.aoi);
      void testDuplicate({
        aoi, baseline_date: run.baseline_date, target_date: run.target_date, crop_type: run.crop_type,
        ...(run.chosen_scenes && { chosen_scenes: run.chosen_scenes }),
      }, mode);
    },
    onExplore: (next) => {
      if (!next.saved) return;
      goExplore();
      void explore.open(next.saved);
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
        images: view === "parcel" && parcelImages.value?.state === "ready" ? parcelImages.value.images : [],
      },
    });
  };

  /** Reads the file here in the browser. Only its outline is used, and Explore searches it straight away. */
  const upload = async (file: File) => {
    try {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error("it is larger than 1 MB");
      const geometry = parseAoi(await file.text());
      setDrawTool("off");
      explore.createArea(geometry, true);
    } catch (e) {
      notify({ tone: "danger", text: `${file.name} can't be used because ${(e as Error).message}.` });
    }
  };

  const toggleOverlay = (overlay: Overlay) => {
    const next = new Set(hidden);
    if (!next.delete(overlay)) next.add(overlay);
    setHidden(next);
  };

  // ------------------------------------------------------------ the page

  const listing = view === "parcels";
  const exploring = view === "explore";
  const sidebarShown = !listing && sidebarOpen;
  const imageFiltersOpen = exploring
    && (imageFilters ?? (typeof window !== "undefined" && !window.matchMedia("(max-width: 860px)").matches));
  const exploreMap = exploring ? {
    map: { area: explore.area, image: explore.mapImage, onArea: explore.createArea, onView: explore.onView, nearby: null, onShown: ignore },
    tool: drawTool, onTool: setDrawTool,
  } : null;
  // Only ever a crop to the parcel, or an index drawn over it: never the full image.
  const parcelOverlay = view === "parcel" && parcel?.saved && parcelImage && (cropIndex ? cropIndices : parcelImage.cropUrl) ? {
    image: cropIndex && cropIndices
      ? { ...parcelImage, cropUrl: cropIndexUrl(parcel.saved, parcelImage, cropIndex.id, cropIndices.version) } : parcelImage,
    area: parcel.saved.geometry as Polygon,
  } : null;
  const resultsShown = view === "parcel" && resultsOpen && !!shownRun;
  const layersShown = view === "parcel" && layersOpen;
  const damage = view === "parcel" && envelope?.package.job.job_id === shownRun?.job_id
    ? envelope?.package.evidence.pixel_level_damage ?? null : null;
  const responseCard = response && <ResponseCard response={response} onClose={() => setResponse(null)} />;

  return (
    <main className="agri-app" data-sidebar={sidebarShown ? "open" : "closed"} data-results={resultsShown ? "open" : "closed"}
      data-layers={layersShown ? "open" : undefined} data-view={listing ? "aois" : exploring ? "explore" : "aoi"} data-mode={view}>
      {/* Like Mining's, Explore only shows as selected while its sidebar is open. */}
      <Rail app="agri" label="Agriculture tools" sections={SECTIONS} current={exploring ? "explore" : "parcels"}
        selected={exploring ? (sidebarShown ? "explore" : null) : "parcels"} open={sidebarShown}
        sidebarId="agri-sidebar" onSelect={(section) => (section === "explore" ? goExplore() : goTable())}
        onToggle={listing ? null : () => { setDrawTool("off"); setSidebarOpen(!sidebarOpen); }} />
      <h1 className="sr-only">Agriculture Reports</h1>
      <input ref={fileInput} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden
        data-testid="aoi-file" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // lets the same file be chosen again
          if (file) void upload(file);
        }} />

      <div id="agri-sidebar" className="sidebar" hidden={!sidebarShown}>
        {exploring && (
          <div className="sidebar-head">
            {explore.area && <ImageTabs explore={explore} />}
            <div className="sidebar-tools">
              <SortMenu<ImageSort> value={explore.sort} options={IMAGE_SORTS} onChange={explore.setSort} />
              <IconButton className="tool-button" label="Filters" aria-expanded={imageFiltersOpen}
                aria-controls="explore-filters" onClick={() => setImageFilters(!imageFiltersOpen)}>
                <FunnelSimple className="size-(--icon-lg)" aria-hidden />
              </IconButton>
            </div>
          </div>
        )}
        <div className="sidebar-body">
          <div id="section-explore" role="tabpanel" aria-labelledby="tab-explore" hidden={!exploring} className="section">
            <ExplorePanel explore={explore} tool={drawTool} onTool={setDrawTool} onUpload={() => fileInput.current?.click()} />
          </div>
          {view === "parcel" && parcel && (
            <RunsPanel parcel={parcel} response={responseCard} onMap={shownRun?.job_id ?? null}
              chosen={resultsShown ? shownRun!.job_id : null} onChoose={chooseRun} onAssess={openAssess}
              images={parcel.saved && parcelImages.value && (
                <ParcelImages saved={parcel.saved} images={parcelImages.value} shown={parcelImage}
                  onShow={(image) => {
                    setParcelImage(image);
                    if (image?.satellite !== parcelImage?.satellite) setCropIndex(null);
                  }}
                  indices={cropIndices} index={cropIndex} onIndex={setCropIndex} onRetry={parcelImages.retry} />
              )}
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
          <AgriMap aoi={view === "draw" ? draft : exploring ? null : parcel?.aoi ?? null} fitTo={fitTo} duplicateAoi={duplicateAoi}
            damage={damage} drawing={view === "draw"} editKey={editKey} onAoiChange={setDraft} basemap={basemap} onBasemap={setBasemap}
            hidden={hidden} resultsShown={resultsShown} explore={exploreMap} image={parcelOverlay} />
          {exploring && explore.moved && drawTool === "off" && (
            <div className="map-search">
              <Button variant="outline" className="text-xs tracking-normal" icon={<MagnifyingGlass className="size-(--icon-lg)" aria-hidden />}
                onClick={explore.searchView}>Search this area</Button>
            </div>
          )}
          {imageFiltersOpen && sidebarOpen && (
            <ExploreFiltersPanel explore={explore} onClose={() => setImageFilters(false)} />
          )}
          {layersShown && (
            <LayerPanel basemap={basemap} onBasemap={setBasemap} hidden={hidden} onToggle={toggleOverlay}
              onReset={() => { setHidden(NO_OVERLAYS); setBasemap("satellite"); }} onClose={() => setLayersOpen(false)} />
          )}
        </div>

        <div id="section-parcels" role="tabpanel" aria-labelledby="tab-parcels" className={listing ? "aoi-page" : "aoi-view"}>
          {listing && (
            <>
              <ParcelToolbar search={search} onSearch={setSearch} onDraw={() => startDraw()} />
              <ParcelTable parcels={searchParcels(parcels, search)} total={parcels.length} loading={jobs === null}
                sort={sort} onSort={setSort} actions={actions} />
            </>
          )}
        </div>
        {busy && <div className="map-toast" role="status"><Spinner /> {busy}</div>}
      </div>

      <ExploreDialogs explore={explore} />
      <AssessDialog start={assess?.start ?? null} button={assess?.button ?? null} onClose={() => setAssess(null)}
        onSubmit={async (request) => {
          const context = view === "draw" ? "Assessment request · new parcel" : "Assessment request";
          await submit(request, context);
          setAssess(null);
        }} />
    </main>
  );
}
