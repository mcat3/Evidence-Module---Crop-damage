"use client";

import { ArrowsDownUp, FunnelSimple, MagnifyingGlass } from "@phosphor-icons/react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { useServiceStatus } from "@/components/AppStatus";
import { Button, Note, Spinner } from "@/components/common";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Basemap } from "@/lib/map/basemaps";
import {
  DEFAULT_SORT, NO_FILTERS, aoiRows, filterAois, isTool, satelliteName, satelliteNames, showDay,
  type AoiKind, type CompareMode, type Frame, type Tool,
} from "@/lib/mining/aois";
import { suggestDates } from "@/lib/mining/analysis";
import { DEFAULT_MODEL_ID, hasFullView, modelOf, useModels, type Model } from "@/lib/mining/models";
import { api, artifactUrl, type Job, type JobSummary, type Scene } from "@/lib/mining/api";
import {
  IMAGE_SORTS, areaSize, exploreApi, exportImage, imageKey, saveFile, type ExploreImage, type ImageSort, type SavedArea,
} from "@/lib/mining/explore";
import { fixed } from "@/lib/mining/format";
import { duration } from "@/lib/mining/telemetry";
import { notify } from "@/lib/notify";
import type { RasterLayer, Role, VectorLayer } from "@/lib/mining/layers";
import { MAX_UPLOAD_BYTES, parseAoi } from "@/lib/mining/upload";
import { areaSource, indexUrl, jobSource, type SpectralIndex } from "@/lib/mining/visualize";
import AnalysisDialog, { type AnalysisStart } from "./aois/AnalysisDialog";
import AoiDetail from "./aois/AoiDetail";
import AoiMenu, { type AoiActions } from "./aois/AoiMenu";
import DeleteAoiDialog, { type DeleteTarget } from "./aois/DeleteAoiDialog";
import RenameAoiDialog, { type RenameTarget } from "./aois/RenameAoiDialog";
import AoiTable from "./aois/AoiTable";
import AoiToolbar from "./aois/AoiToolbar";
import IndexLegend from "./aois/IndexLegend";
import Overview from "./aois/Overview";
import SceneDialog from "./aois/SceneDialog";
import Scenes from "./aois/Scenes";
import Timeline from "./aois/Timeline";
import ResultsSidebar from "./aois/ResultsSidebar";
import ModelsPanel from "./aois/ModelsPanel";
import RunsPanel from "./aois/RunsPanel";
import { useRuns } from "./aois/useAoiResults";
import { useImageStatus, useIndices } from "./aois/useIndices";
import Visualization from "./aois/Visualization";
import ExploreDialogs from "./explore/ExploreDialogs";
import ExploreFiltersPanel from "./explore/ExploreFiltersPanel";
import ExplorePanel from "./explore/ExplorePanel";
import ImageTabs from "./explore/ImageTabs";
import { useExplore } from "./explore/useExplore";
import IconButton from "@/components/workspace/IconButton";
import LayerPanel, { DEFAULT_VECTORS } from "./LayerPanel";
import type { DrawTool } from "./map/MapView";
import Rail, { SECTIONS, type Section } from "./Rail";
import SwipeHandle from "./map/SwipeHandle";
import RunProgress from "./RunProgress";

const MapView = dynamic(() => import("./map/MapView"), {
  ssr: false,
  loading: () => <div className="tp-map map-loading">Loading map…</div>,
});

const RASTER_NAMES: Record<RasterLayer, string> = {
  rgb: "True-color RGB", false_color: "False-color SWIR", ndvi: "NDVI", landcover: "ML classification", none: "",
};

function SortMenu<T extends string>({ value, options, onChange }: {
  value: T; options: Record<T, string>; onChange: (value: T) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="tool-button" aria-label={`Sort: ${options[value]}`} title="Sort">
          <ArrowsDownUp aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs">Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {Object.entries<string>(options).map(([id, label]) => (
            <DropdownMenuRadioItem key={id} value={id} className="text-xs">{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const ANALYSIS_TOOLS: Tool[] = ["overview", "scenes", "visualization", "models"];
const SAVED_TOOLS: Tool[] = ["overview", "scenes", "visualization", "models"];
/** Space the panel takes up on the right of the map, unless the screen is too narrow to keep the AOI beside it. */
const PANEL_WIDTH = 500;
const MIN_WIDTH_BESIDE_PANEL = 1100;
/** Space the timeline takes up at the bottom of the map. On phones, it's below the map instead. */
const TIMELINE_HEIGHT = 215;
const PHONE_WIDTH = 860;
/** An open AOI's runs start hidden on screens narrower than this, where they'd leave little room for the map. Phones show them below it. */
const RUNS_WIDTH = 1240;
/** Below this, opening the results closes the tool panel, and the other way round. Phones have room, because they're below each other. */
const BOTH_WIDTH = 1700;
const roomForBoth = () => window.innerWidth >= BOTH_WIDTH || window.innerWidth <= PHONE_WIDTH;

const ignore = () => {};

const satelliteOf = (scene: Scene) => satelliteName(scene.scene_id) ?? scene.platform;

/** A saved AOI, with the images that are still in the catalogue. */
interface OpenArea {
  area: SavedArea;
  images: ExploreImage[];
  /** Why its images couldn't be loaded. */
  error: string | null;
  missing: string[];
}

interface Visit {
  tool?: Tool | null;
  /** False when the address is already right, such as after Back. */
  push?: boolean;
  /** Opens an analysis's results too, because the user chose it from the runs. */
  results?: boolean;
  /** Opens its layer settings too, for older links to the Layers tool. */
  layers?: boolean;
}

function aoiUrl(kind: AoiKind | null, id?: string, tool?: Tool | null) {
  const url = new URL(window.location.href);
  for (const name of ["job", "aoi", "tool", "demo"]) url.searchParams.delete(name);
  if (kind && id) url.searchParams.set(kind === "analysis" ? "job" : "aoi", id);
  if (kind && tool) url.searchParams.set("tool", tool);
  return url;
}

function setUrl(url: URL, mode: "pushState" | "replaceState") {
  if (url.href !== window.location.href) window.history[mode](null, "", url);
}

export default function Dashboard() {
  const [job, setJob] = useState<Job | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const status = useServiceStatus("mining");
  const [loading, setLoading] = useState<string | null>(null);

  const [section, setSection] = useState<Section>("aois");
  /** The kind of AOI that is open. Null on the AOIs page. */
  const [opened, setOpened] = useState<AoiKind | null>(null);
  const [tool, setTool] = useState<Tool | null>("scenes");
  const [openArea, setOpenArea] = useState<OpenArea | null>(null);
  const [areaImage, setAreaImage] = useState<ExploreImage | null>(null);
  /** Which of the analysis's images has its details open. */
  const [sceneInfo, setSceneInfo] = useState<Role | null>(null);
  /** The form for analysing the open AOI, and the visit it was opened on. Null when closed. */
  const [analysing, setAnalysing] = useState<{ start: AnalysisStart; visit: number } | null>(null);
  const [analyseButton, setAnalyseButton] = useState<HTMLElement | null>(null);
  /** Changes whenever the user goes somewhere, so slow replies about an earlier AOI are ignored. */
  const visit = useRef(0);
  /** The AOI that was opened last. Opening another one goes back to a single image. */
  const openedId = useRef<string | null>(null);
  const listing = section === "aois" && !opened;
  const showing = section === "aois" ? opened : null;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  /** The sidebars of an open AOI. Null until they're shown or hidden, so it depends on the screen at first. */
  const [runsChoice, setRunsChoice] = useState<boolean | null>(null);
  const runsOpen = !!showing && (runsChoice ?? (window.innerWidth >= RUNS_WIDTH || window.innerWidth <= PHONE_WIDTH));
  /** The run in the second sidebar. `byUser` is false if it opened with its page. */
  /** The layer settings, which open from the results of the analysis on the map. */
  const [layersOpen, setLayersOpen] = useState(false);
  /** The model chosen in the ML models window. The runs sidebar only lists its runs. */
  const [modelId, setModelId] = useState(DEFAULT_MODEL_ID);
  const installed = useModels();
  /** Null while the models load, or if they couldn't be. */
  const model = installed.models?.find(({ id }) => id === modelId) ?? null;
  const [chosenRun, setChosenRun] = useState<{ id: string; byUser: boolean } | null>(null);
  const resultsShown = runsOpen && !!chosenRun;
  /** Layers only applies to a finished analysis on the map, with its results open, from a model this site can draw. */
  const layersShown = resultsShown && layersOpen && showing === "analysis" && chosenRun?.id === job?.id && job?.status === "SUCCESS"
    && hasFullView(modelOf(job));
  const exploring = section === "explore";
  const sidebarShown = exploring ? sidebarOpen : runsOpen;
  const explore = useExplore(exploring, listing, (id) => void openSaved(id));
  const { setFocus } = explore;
  /** Null until changed: open at first, except on phones, where it would cover the map. */
  const [imageFilters, setImageFilters] = useState<boolean | null>(null);
  const imageFiltersOpen = exploring && (imageFilters ?? !window.matchMedia("(max-width: 860px)").matches);
  const sidebarBody = useRef<HTMLDivElement>(null);
  const mapArea = useRef<HTMLDivElement>(null);

  const [drawTool, setDrawTool] = useState<DrawTool>("off");
  const fileInput = useRef<HTMLInputElement>(null);

  const [filters, setFilters] = useState(NO_FILTERS);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState(DEFAULT_SORT);
  const [run, setRun] = useState<Job | null>(null);

  const [basemap, setBasemap] = useState<Basemap>("streets");
  const [raster, setRaster] = useState<RasterLayer>("rgb");
  const [vectors, setVectors] = useState<Set<VectorLayer>>(new Set(DEFAULT_VECTORS));
  const [opacity, setOpacity] = useState(1);
  /** The spectral index on the map. It replaces the usual image until it's removed, or another AOI is opened. */
  const [index, setIndex] = useState<SpectralIndex | null>(null);
  const indexList = useIndices(section === "aois" && !!opened && tool === "visualization");
  const [mode, setMode] = useState<CompareMode>("single");
  /** On the timeline, the image on the map. It can be behind the chosen one, which may still be loading. */
  const [frameShown, setFrameShown] = useState<string | null>(null);
  const [singleRole, setSingleRole] = useState<Role>("target");
  const [ratio, setRatio] = useState(0.5);

  const refreshJobs = useCallback(() => api.jobs().then(setJobs).catch(() => undefined), []);

  /** Goes to a section, or back to the AOIs page. Drawing stops, but Explore keeps its AOI. */
  const goTo = useCallback((next: Section, push = true) => {
    visit.current += 1;
    setLoading(null);
    setAnalysing(null);
    setSection(next);
    setSidebarOpen(true);
    setDrawTool("off");
    if (next === "aois") {
      setOpened(null);
      void refreshJobs();
    }
    if (push) setUrl(aoiUrl(null), "pushState");
  }, [refreshJobs]);

  const enter = useCallback((kind: AoiKind, id: string, { tool: wanted = "scenes", push = true }: Visit) => {
    visit.current += 1;
    const next = kind === "saved" && wanted && !SAVED_TOOLS.includes(wanted) ? "scenes" : wanted;
    setLoading(null);
    setAnalysing(null);
    setSection("aois");
    setOpened(kind);
    setTool(next);
    if (next && !roomForBoth()) setChosenRun(null);
    setDrawTool("off");
    setUrl(aoiUrl(kind, id, next), push ? "pushState" : "replaceState");
  }, []);

  const show = useCallback((next: Job, options: Visit = {}) => {
    if (openedId.current !== next.id) {
      setMode("single");
      setSingleRole("target");
      setIndex(null);
      setChosenRun({ id: next.id, byUser: !!options.results });
      setModelId(modelOf(next)); // so its run is in the sidebar
    } else if (options.results) setChosenRun({ id: next.id, byUser: true });
    openedId.current = next.id;
    setJob(next);
    enter("analysis", next.id, options);
    if (options.layers) setLayersOpen(true);
    if (options.results) setRunsChoice((open) => (open === false || window.innerWidth < RUNS_WIDTH ? true : open)); // they're in its sidebars
    if (next.status !== "SUCCESS") setRun(next);
  }, [enter]);

  /** Errors are toasts, and are kept in the notifications log. */
  const fail = useCallback((message: string) => { notify({ tone: "danger", text: message }); }, []);

  /** Loads something to open. If the user goes somewhere else first, the reply is ignored. */
  const load = useCallback(async <T,>(message: string, get: () => Promise<T>, done: (value: T) => void, failed = "") => {
    visit.current += 1;
    const started = visit.current;
    setLoading(message);
    try {
      const value = await get();
      if (visit.current === started) done(value);
    } catch (e) {
      if (visit.current !== started) return;
      setLoading(null);
      fail(`${failed}${(e as Error).message}`);
    }
  }, [fail]);

  /** Only for links with `?demo`. There's no button for it. */
  const loadDemo = useCallback((options?: Visit) => load("Loading Gevra case study…", api.demo, (demo) => {
    setRaster("rgb");
    setIndex(null);
    setVectors(new Set(DEFAULT_VECTORS));
    setRatio(0.5);
    setOpacity(1);
    show(demo, options);
    void refreshJobs();
  }, "Demo could not be loaded: "), [load, show, refreshJobs]);

  const openSaved = useCallback((id: string, options: Visit = {}) => load("Loading AOI…", async () => {
    const area = (await exploreApi.areas()).find((other) => other.id === id);
    if (!area) throw new Error("This saved AOI doesn't exist.");
    const found = await exploreApi.images(area.images, area.geometry).catch((e: Error) => ({ images: [], missing: [], error: e.message }));
    return { area, error: null, ...found };
  }, (next: OpenArea) => {
    if (openedId.current !== id) {
      setMode("single");
      setIndex(null);
      setChosenRun(null);
    }
    openedId.current = id;
    setOpenArea(next);
    setAreaImage(next.images[0] ?? null);
    setFocus({ geometry: next.area.geometry });
    enter("saved", id, options);
  }), [load, enter, setFocus]);

  const openAoi = useCallback((kind: AoiKind, id: string, options: Visit = {}) => (kind === "saved" ? openSaved(id, options)
    : load("Loading analysis…", () => api.job(id), (next) => show(next, options))), [load, show, openSaved]);

  /** Opens whatever the address says: an analysis, a saved AOI, the demo or the AOIs page. */
  const followUrl = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    const [id, areaId, wanted] = [params.get("job"), params.get("aoi"), params.get("tool")];
    // Older links can open an analysis's Report, which is now in the results. Saved AOIs never had one.
    const options: Visit = (wanted === "report" || wanted === "layers") && (id || !areaId)
      ? { results: true, layers: wanted === "layers", tool: roomForBoth() ? "scenes" : null, push: false }
      : { tool: isTool(wanted) ? wanted : "scenes", push: false };
    if (id) void openAoi("analysis", id, options);
    else if (areaId) void openAoi("saved", areaId, options);
    else if (params.has("demo")) void loadDemo(options);
    else goTo("aois", false);
  }, [openAoi, loadDemo, goTo]);

  const booted = useRef(false);
  useEffect(() => {
    if (!booted.current) {
      booted.current = true;
      void refreshJobs();
      if (aoiUrl(null).href !== window.location.href) followUrl();
    }
    window.addEventListener("popstate", followUrl); // Back and Forward
    return () => window.removeEventListener("popstate", followUrl);
  }, [refreshJobs, followUrl]);

  // Poll a live run until it settles; the finished job then replaces the pending view.
  const runId = run?.id;
  const runActive = run && (run.status === "PENDING" || run.status === "RUNNING");
  useEffect(() => {
    if (!runId || !runActive) return;
    const t = setInterval(async () => {
      try {
        const next = await api.job(runId);
        setRun(next);
        if (next.status === "SUCCESS" || next.status === "FAILED") {
          void refreshJobs();
          setSidebarOpen(true);
          setJob((cur) => (cur?.id === next.id ? next : cur));
          // A settled run is only a notification: in the bell's log, with its count, and no toast or card.
          const took = next.telemetry?.duration_s;
          const ok = next.status === "SUCCESS";
          notify({
            tone: ok ? "success" : "danger",
            toast: false,
            text: `“${next.site_name}” ${ok ? "finished" : "failed"}${took != null ? ` ${ok ? "in" : "after"} ${duration(took)}` : ""}.`
              + (ok ? "" : next.error ? ` ${next.error}` : ""),
            action: { label: ok ? "Open results" : "Open", run: () => show(next, ok ? { results: true } : {}) },
          });
        }
      } catch {
        /* transient: keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [runId, runActive, refreshJobs, show]);

  useEffect(() => {
    sidebarBody.current?.scrollTo({ top: 0 });
  }, [section, opened]);

  const toggleVector = (v: VectorLayer) =>
    setVectors((cur) => {
      const next = new Set(cur);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });

  const chooseTool = (next: Tool | null) => {
    setTool(next);
    if (next && !roomForBoth()) setChosenRun(null);
    const id = opened === "saved" ? openArea?.area.id : job?.id;
    if (opened && id) setUrl(aoiUrl(opened, id, next), "replaceState");
  };

  const copyLink = async (kind: AoiKind, id: string) => {
    try {
      await navigator.clipboard.writeText(aoiUrl(kind, id, "scenes").href);
      notify({ tone: "success", text: "Link copied." });
    } catch {
      notify({ tone: "danger", text: "The browser didn't allow copying." });
    }
  };

  const editSaved = (id: string) => {
    const area = explore.savedAreas.find((other) => other.id === id) ?? openArea?.area;
    if (area?.id !== id) return;
    goTo("explore");
    void explore.open(area);
  };

  const [deleting, setDeleting] = useState<DeleteTarget | null>(null);
  /** Throws if it wasn't deleted, so the dialog can say why. If the AOI is open, it goes back to the AOIs page. */
  const deleteAoi = async ({ kind, id, name }: DeleteTarget) => {
    if (kind === "saved") await exploreApi.deleteArea(id);
    else await api.deleteJob(id);
    setDeleting(null);
    if (kind === "saved") explore.forget(id);
    else {
      setJobs((all) => all.filter((other) => other.id !== id));
      setRun((current) => (current?.id === id ? null : current));
    }
    if (showing === kind && openId === id) goTo("aois");
    notify({ tone: "success", text: `Deleted “${name}”.` });
  };

  const [renaming, setRenaming] = useState<RenameTarget | null>(null);
  /** Throws if it wasn't renamed, so the dialog can say why. */
  const renameAoi = async ({ id }: RenameTarget, name: string) => {
    const area = await exploreApi.renameArea(id, name);
    setRenaming(null);
    explore.renamed(area);
    setOpenArea((current) => (current?.area.id === id ? { ...current, area: { ...current.area, name: area.name } } : current));
    notify({ tone: "success", text: `Renamed to “${area.name}”.` });
  };

  const actions: AoiActions = {
    onOpen: openAoi, onCopyLink: copyLink, onEdit: editSaved, onRename: (id, name) => setRenaming({ id, name }),
    onDelete: (kind, id, name) => setDeleting({ kind, id, name }),
  };

  const chooseFile = () => fileInput.current?.click();

  /** The AOIs page's Draw and Upload buttons use Explore. They never replace an AOI that isn't saved there. */
  const drawAoi = () => {
    goTo("explore");
    setDrawTool(explore.makeRoom() ? "rectangle" : "off");
  };
  const uploadAoi = () => {
    if (!explore.unsaved) return chooseFile();
    goTo("explore");
    explore.makeRoom();
  };

  /** Reads the file here in the browser. Only its outline is used, and Explore searches it straight away. */
  const upload = async (file: File) => {
    try {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error("it is larger than 1 MB");
      const geometry = parseAoi(await file.text());
      setDrawTool("off");
      if (!exploring) goTo("explore");
      explore.createArea(geometry, true);
    } catch (e) {
      fail(`${file.name} can't be used because ${(e as Error).message}.`);
    }
  };

  const toggleSidebar = () => {
    if (showing) return setRunsChoice(!runsOpen);
    setDrawTool("off");
    setSidebarOpen(!sidebarOpen);
  };

  /** False for a model whose results this site can't draw. Its run is shown like one without results: just its outline. */
  const fullView = !job || hasFullView(modelOf(job));
  const result = job?.status === "SUCCESS" && fullView ? job.result : null;
  const scenes = result?.scenes;
  const viewJob = useMemo(() => (job && !fullView ? { ...job, result: null } : job), [job, fullView]);
  /** The open analysis isn't on the map in Explore, or when a saved AOI is open. */
  const mapJob = exploring || showing === "saved" ? null : viewJob;
  const mapResult = mapJob ? result : null;
  const comparing = mode === "swipe" && !!scenes?.baseline;
  /** A saved AOI's images with a date, oldest first. */
  const datedImages = useMemo(
    () => (openArea?.images ?? []).filter(({ date }) => date).sort((a, b) => a.date!.localeCompare(b.date!)), [openArea],
  );

  const version = indexList.list?.version ?? "";
  const areaOf = openArea?.area;
  /** Where to draw a saved image's index. Null if it can't have one. */
  const sourceOf = useCallback((image: ExploreImage | null) => (
    image?.satellite === "sentinel-2" && areaOf?.geometry.type === "Polygon"
      ? areaSource(areaOf.id, image.id, areaOf.updated_at) : null), [areaOf]);
  /** A saved AOI's images as the map should draw them. These must stay the same objects, or the map would reload them. */
  const drawnImages = useMemo(() => new Map((openArea?.images ?? []).map((image) => {
    const source = index && sourceOf(image);
    return [imageKey(image), source ? { ...image, cropUrl: indexUrl(source, index.id, version) } : image];
  })), [openArea, index, sourceOf, version]);
  const drawn = (image: ExploreImage) => drawnImages.get(imageKey(image)) ?? image;
  /** The open analysis's images, if an index is chosen. */
  const jobIndex = useMemo(() => {
    if (!index || showing !== "analysis" || !job || !scenes) return null;
    const url = (role: Role) => (scenes[role] ? indexUrl(jobSource(job.id, role), index.id, version) : undefined);
    return { baseline: url("baseline"), target: url("target") };
  }, [index, showing, job, scenes, version]);

  const rows = useMemo(
    () => aoiRows(jobs, explore.savedAreas, explore.satellites), [jobs, explore.savedAreas, explore.satellites],
  );

  const messages = (
    <>
      {status.state === "offline" && (
        <Note tone="warning" role="status">
          <strong>The mining app is offline.</strong>
          <p>Start it from the project folder, then wait a moment:</p>
          <p><code>docker compose --profile mining up -d mining-api mining-worker</code></p>
        </Note>
      )}
      {/* Live progress is inline. Once settled it's a notification, except a failed run that's open shows why here. */}
      {run && (run.status === "PENDING" || run.status === "RUNNING"
        || (run.status === "FAILED" && showing === "analysis" && run.id === job?.id)) && (
        <RunProgress run={run} onOpen={() => show(run)} onDismiss={() => setRun(null)} />
      )}
    </>
  );

  // ---------------------------------------------------------------- an open analysis

  const showScene = (role: Role) => {
    if (mode === "swipe") setMode("single");
    setSingleRole(role);
    if (raster === "none" && !index) setRaster("rgb");
  };
  const chooseMode = (next: CompareMode) => {
    if (next === mode) return; // the menu also reports choosing the current mode again
    setFrameShown(null);
    setMode(next);
    if (next === "swipe" && mapArea.current) { // starts in the middle of what can be seen
      const width = mapArea.current.clientWidth;
      setRatio((width - covered) / 2 / width);
    }
    if (next === "timeline" && raster === "none" && !index) setRaster("rgb");
    if (next === "timeline" && showing === "saved" && !datedImages.includes(areaImage!)) setAreaImage(datedImages.at(-1)!);
  };
  const jobSize = job?.aoi_area_ha ? `${fixed(job.aoi_area_ha / 100, 2)} km²` : "—";
  const roles = (["target", "baseline"] as Role[]).filter((role) => scenes?.[role]);
  const unfinished = (what: string) => (
    <p className="muted">
      {job?.status === "FAILED" ? `This analysis failed, so it has no ${what}.`
        : job?.status === "SUCCESS" ? `This model's results have no ${what}.`
        : `The ${what} will appear here when the analysis finishes.`}
    </p>
  );

  const cloud = (value: number | null) => (value === null ? [] : [`${value.toFixed(2)}% cloud`]);
  const frames: Frame[] = showing === "analysis" && scenes?.baseline
    ? (["baseline", "target"] as const).map((role) => ({
      key: role, date: scenes[role]!.acquired,
      detail: [role === "target" ? "Target" : "Baseline", satelliteOf(scenes[role]!), ...cloud(scenes[role]!.aoi_cloud_pct)].join(" · "),
    }))
    : showing === "saved"
      ? datedImages.map((image) => ({
        key: imageKey(image), date: image.date!, detail: [image.platform, ...cloud(image.cloud)].join(" · "),
      })) : [];
  const timeline = mode === "timeline" && frames.length > 1;
  const frameIndex = Math.max(0, frames.findIndex(({ key }) => key === (showing === "saved" ? areaImage && imageKey(areaImage) : singleRole)));
  const chooseFrame = (next: number) => {
    if (showing === "saved") setAreaImage(datedImages[next]);
    else setSingleRole(next === 0 ? "baseline" : "target");
  };
  const roleShown = timeline && showing === "analysis" && frameShown ? frameShown as Role : singleRole;
  const imageShown = timeline && showing === "saved"
    ? datedImages.find((image) => imageKey(image) === frameShown) ?? null : areaImage;
  const savedSource = showing === "saved" ? sourceOf(imageShown ?? areaImage) : null;
  /** The index images on the map: both dates when comparing, otherwise one. */
  const indexShown = !index ? [] : jobIndex
    ? (comparing ? [jobIndex.baseline, jobIndex.target] : [jobIndex[roleShown]]).filter((url) => url !== undefined)
    : savedSource ? [indexUrl(savedSource, index.id, version)] : [];
  const indexStatus = useImageStatus(indexShown);
  const chooseIndex = (next: SpectralIndex | null) => {
    setIndex(next);
    if (!next && raster === "none") setRaster("rgb");
  };
  const visualization = (source: ReturnType<typeof sourceOf>, unavailable: string | null) => (
    <Visualization list={indexList.list} error={indexList.error} onRetry={indexList.retry} source={source} unavailable={unavailable}
      active={tool === "visualization" && !!showing} shown={index} onChoose={chooseIndex} />
  );
  const shownFile = result && !index && !comparing && raster !== "none" ? result.layers[raster]?.[roleShown] : undefined;

  const analyse = (button: HTMLElement, start: AnalysisStart) => {
    setAnalyseButton(button);
    setAnalysing({ start, visit: visit.current });
  };
  // `chooseModel` is defined further down, so it's only called later, from a click.
  const modelsPanel = (picture: string | null) => (
    <ModelsPanel models={installed.models} error={installed.error} onRetry={installed.retry}
      picture={picture} chosen={modelId} onChoose={(next) => chooseModel(next)} />
  );

  const analysisPanels = job && {
    overview: (
      <Overview id={job.id} name={job.site_name} area={job.aoi_geojson} rows={[
        ["Area", jobSize],
        ["Satellite", roles.length ? [...new Set(roles.map((role) => satelliteOf(scenes![role]!)))].join(", ") : "—"],
        ["Date range", job.baseline_date ? `${showDay(job.baseline_date)} – ${showDay(job.target_date)}` : showDay(job.target_date)],
        ["Scenes", result ? roles.length : "—"],
        ["Tiles", result ? new Set(roles.map((role) => scenes![role]!.mgrs_tile)).size : "—"],
      ]} />
    ),
    scenes: result ? (
      <Scenes shownKey={comparing || (raster === "none" && !index) ? null : roleShown} scenes={roles.map((role) => {
        const scene = scenes![role]!;
        const file = result.layers.rgb?.[role];
        return {
          key: role, role: role === "target" ? "Target" : "Baseline", thumbnail: file ? artifactUrl(job.id, file) : null,
          date: scene.acquired, satellite: satelliteOf(scene), size: jobSize, cloud: scene.aoi_cloud_pct,
          onShow: () => showScene(role), onInfo: () => setSceneInfo(role),
        };
      })} />
    ) : unfinished("images"),
    visualization: result ? visualization(jobSource(job.id, roleShown), null) : unfinished("indices"),
    models: modelsPanel(result?.layers.landcover?.target ? artifactUrl(job.id, result.layers.landcover.target) : null),
  };

  // ---------------------------------------------------------------- an open saved AOI

  const savedPanels = openArea && {
    overview: (
      <Overview id={openArea.area.id} name={openArea.area.name} area={openArea.area.geometry} rows={[
        ["Area", openArea.area.geometry.type === "Point" ? "—" : areaSize(openArea.area.geometry)],
        ["Satellite", satelliteNames(openArea.area, explore.satellites) || "—"],
        ["Date range", `${showDay(openArea.area.start_date)} – ${showDay(openArea.area.end_date)}`],
        ["Scenes", openArea.area.images.length],
      ]} />
    ),
    scenes: (
      <>
        {openArea.error && (
          <Note tone="danger" role="alert" action={(
            <Button variant="outline" size="sm" onClick={() => void openSaved(openArea.area.id, { push: false })}>Try again</Button>
          )}>
            {openArea.error}
          </Note>
        )}
        {openArea.missing.length > 0 && (
          <Note tone="warning">No longer in the catalogue: {openArea.missing.join(", ")}.</Note>
        )}
        <Scenes shownKey={imageShown && imageKey(imageShown)} scenes={openArea.images.map((image) => ({
          key: imageKey(image), thumbnail: image.cropUrl ?? image.thumbnail, date: image.date, satellite: image.platform,
          size: areaSize(openArea.area.geometry), cloud: image.cloud,
          onShow: () => setAreaImage(image), onInfo: () => explore.setDialog({ kind: "image", image }),
        }))} />
      </>
    ),
    visualization: visualization(savedSource, savedSource ? null
      : openArea.area.geometry.type === "Point" ? "Indices need an area. This AOI is a point."
        : areaImage ? "Indices only work with Sentinel-2 images. Choose one in Scenes." : "This AOI has no images to show."),
    models: modelsPanel(null),
  };

  /** Opens the new analysis. If the user has gone somewhere else, it only shows its progress there. */
  const analysisStarted = (started: Job) => {
    if (analysing?.visit === visit.current) show(started);
    else setRun(started);
    void refreshJobs();
  };

  const title = showing === "analysis" ? job?.site_name : showing === "saved" ? openArea?.area.name : null;
  const openId = showing === "saved" ? openArea?.area.id : job?.id;
  const allRuns = useRuns(showing, openId, `${run?.id} ${run?.status}`);
  const runs = useMemo(() => ({ ...allRuns, runs: allRuns.runs?.filter((each) => modelOf(each) === modelId) ?? null }), [allRuns, modelId]);
  /** Shows a model's runs in the sidebar, opening it if it's hidden. Results from another model close. */
  const chooseModel = (next: Model) => {
    setModelId(next.id);
    setRunsChoice(true);
    const kept = allRuns.runs?.find(({ id }) => id === chosenRun?.id);
    if (chosenRun && (!kept || modelOf(kept) !== next.id)) setChosenRun(null);
  };
  /** Puts a run and its results on the page. On narrower screens, there's no room for a tool panel too. */
  const openRun = (id: string) => void openAoi("analysis", id, { results: true, tool: roomForBoth() ? tool : null });
  /** Opens a run's results, or closes them if they're open. */
  const chooseRun = (id: string) => {
    if (chosenRun?.id === id) return setChosenRun(null);
    // With a run on the map, another one's results would be beside the wrong map. So this opens both.
    if (showing === "analysis" && id !== job?.id) return openRun(id);
    if (!roomForBoth()) chooseTool(null);
    setChosenRun({ id, byUser: true });
  };
  /** Closes the results, and goes back to their card. Some screens only show it once they've closed. */
  const closeResults = () => {
    flushSync(() => setChosenRun(null));
    if (chosenRun) document.querySelector<HTMLElement>(`[data-run="${CSS.escape(chosenRun.id)}"]`)?.focus();
  };
  /** What Run analysis uses, and what its form starts with. */
  const analysable = showing === "saved" ? openArea && {
    area: openArea.area.geometry, name: openArea.area.name, ...suggestDates(openArea.area.start_date, openArea.area.end_date),
  } : job && { area: job.aoi_geojson, name: job.site_name, target: job.target_date, baseline: job.baseline_date };
  const saveIndex = async () => {
    const reply = await fetch(indexShown[0]);
    if (!reply.ok) throw new Error("The image couldn't be downloaded. Try again in a moment.");
    const image = showing === "saved" ? (imageShown ?? areaImage)!.id : scenes![roleShown]!.scene_id;
    saveFile(await reply.blob(), `${image}_${index!.id}.png`);
  };
  const download = indexShown.length
    ? indexShown.length === 1 && indexStatus.state === "ready" ? () => void saveIndex().catch((e: Error) => fail(e.message)) : null
    : showing === "saved"
    ? imageShown && (() => void exportImage(imageShown, openArea!.area.geometry).catch((e: Error) => fail(e.message)))
    : job && shownFile ? () => window.location.assign(artifactUrl(job.id, shownFile, true)) : null;

  const exploreMap = exploring
    ? { area: explore.area, image: explore.mapImage, onArea: explore.createArea, onView: explore.onView, nearby: null, onShown: ignore }
    : showing === "saved" && openArea
      ? {
        area: openArea.area.geometry, image: areaImage && drawn(areaImage), onArea: ignore, onView: ignore, onShown: setFrameShown,
        nearby: timeline ? datedImages.slice(Math.max(0, frameIndex - 1), frameIndex + 2).map(drawn) : null,
      } : null;
  const covered = showing && tool && window.innerWidth >= (resultsShown ? BOTH_WIDTH : runsOpen ? RUNS_WIDTH : MIN_WIDTH_BESIDE_PANEL) ? PANEL_WIDTH : 0;
  const coveredBelow = timeline && window.innerWidth > PHONE_WIDTH ? TIMELINE_HEIGHT : 0;

  return (
    <main className="mining-app" data-sidebar={sidebarShown ? "open" : "closed"} data-results={resultsShown ? "open" : "closed"} data-layers={layersShown ? "open" : undefined}
      data-view={listing ? "aois" : showing ? "aoi" : section}>
      <Rail section={section} open={sidebarShown} onSelect={goTo}
        onToggle={exploring || showing ? toggleSidebar : null} />
      <h1 className="sr-only">Mining Reports</h1>
      <input ref={fileInput} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden
        data-testid="aoi-file" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // lets the same file be chosen again
          if (file) void upload(file);
        }} />

      <div id="mining-sidebar" className="sidebar" hidden={!sidebarShown}>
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

        <div className="sidebar-body" ref={sidebarBody}>
          {exploring && messages}

          <div id="section-explore" role="tabpanel" aria-labelledby="tab-explore" hidden={!exploring} className="section">
            <ExplorePanel explore={explore} tool={drawTool} onTool={setDrawTool} onUpload={chooseFile} />
          </div>
          {showing && title && (
            <RunsPanel name={title} model={model} list={runs}
              menu={openId && <AoiMenu kind={showing} id={openId} name={title}
                isDemo={showing === "analysis" && !!job?.is_demo} actions={actions} />}
              modelName={model?.name ?? (installed.models ? `${modelId} (not installed)` : installed.error ? modelId : "Loading the model…")} onMap={showing === "analysis" ? job!.id : null} chosen={chosenRun?.id ?? null}
              size={showing === "analysis" ? jobSize : openArea!.area.geometry.type === "Point" ? "Point" : areaSize(openArea!.area.geometry)}
              onChoose={chooseRun}
              unavailable={!analysable?.area ? "This AOI has no outline, so it can't be analysed."
                : analysable.area.type === "Point" ? "This AOI is a point, so it can't be analysed. Draw an area around it in Explore." : null}
              onAnalyse={(button) => {
                if (model && analysable?.area?.type === "Polygon") analyse(button, { ...analysable, area: analysable.area, model });
              }} />
          )}
        </div>
      </div>

      {resultsShown && chosenRun && (
        <ResultsSidebar key={chosenRun.id} id={chosenRun.id} status={allRuns.runs?.find(({ id }) => id === chosenRun.id)?.status}
          job={showing === "analysis" ? job : null} takeFocus={chosenRun.byUser}
          layers={showing === "analysis" && chosenRun.id === job?.id && job.status === "SUCCESS" && fullView
            ? { open: layersOpen, onToggle: () => setLayersOpen(!layersOpen) } : null}
          onOpen={() => openRun(chosenRun.id)} onClose={closeResults} />
      )}

      <div className="map-area" ref={mapArea}>
        {/* The map stays loaded behind the AOIs page, but can't be used. */}
        <div className="map-stage" inert={listing}>
          <MapView job={mapJob} basemap={basemap} onBasemap={setBasemap} raster={raster} indexImages={jobIndex} vectors={vectors} opacity={opacity}
            swipe={comparing} singleRole={singleRole} swipeRatio={ratio}
            drawTool={drawTool} onDrawToolChange={setDrawTool}
            focus={explore.focus} covered={covered} explore={exploreMap} coveredBelow={coveredBelow}
            resultsShown={resultsShown} timeline={timeline && showing === "analysis"} onRoleShown={setFrameShown} />

          {exploring && explore.moved && drawTool === "off" && (
            <div className="map-search">
              <Button variant="outline" className="text-xs tracking-normal" icon={<MagnifyingGlass className="size-(--icon-lg)" aria-hidden />} onClick={explore.searchView}>Search this area</Button>
            </div>
          )}
          {layersShown && result && (
            <LayerPanel result={result} basemap={basemap} onBasemap={setBasemap} raster={raster} index={index?.name ?? null}
              onRaster={(next) => { setIndex(null); setRaster(next); }}
              vectors={vectors} onToggleVector={toggleVector} opacity={opacity} onOpacity={setOpacity}
              canCompare={!!scenes?.baseline} mode={mode} onMode={chooseMode} singleRole={singleRole} onSingleRole={setSingleRole}
              onReset={() => { setIndex(null); setRaster("rgb"); setVectors(new Set(DEFAULT_VECTORS)); setOpacity(1); }}
              onClose={() => setLayersOpen(false)} style={{ maxHeight: `calc(100% - 16px - ${coveredBelow}px)` }} />
          )}
          {imageFiltersOpen && sidebarOpen && (
            <ExploreFiltersPanel explore={explore} onClose={() => setImageFilters(false)} />
          )}

          {mapResult && comparing && (raster !== "none" || index || vectors.has("landcover_polygons")) && (
            <SwipeHandle ratio={ratio} onChange={setRatio}
              left={{ role: "Baseline", date: (scenes?.baseline?.acquired ?? job!.baseline_date!).slice(0, 10) }}
              right={{ role: "Target", date: (scenes?.target.acquired ?? job!.target_date).slice(0, 10) }} />
          )}

          {mapResult && !timeline && (
            <div className="map-caption">
              {index ? index.name : raster !== "none" ? RASTER_NAMES[raster] : "Basemap only"}
              {comparing ? " · drag the divider to compare dates" : ` · ${singleRole === "baseline" ? "baseline" : "target"} date`}
            </div>
          )}
        </div>

        <div id="section-aois" role="tabpanel" aria-labelledby="tab-aois" hidden={section !== "aois"}
          className={opened ? "aoi-view" : "aoi-page"}>
          {listing && (
            <>
              <AoiToolbar filters={filters} onFilters={setFilters} search={search} onSearch={setSearch} onDraw={drawAoi} onUpload={uploadAoi} />
              <div className="aoi-messages">{messages}</div>
              <AoiTable rows={filterAois(rows, filters, search)} total={rows.length} sort={sort} onSort={setSort} actions={actions} />
            </>
          )}
          {showing && (
            <div className="aoi-messages">
              {index && <IndexLegend index={index} status={indexShown.length ? indexStatus : null} onClear={() => chooseIndex(null)} />}
              {messages}
            </div>
          )}
          {timeline && (
            <Timeline key={openId} frames={frames} index={frameIndex} onIndex={chooseFrame} shownKey={frameShown} covered={covered} />
          )}
          {/* These stay mounted after leaving an AOI, so the integrity result is kept. */}
          {job && (
            <div className="aoi-tools-view" hidden={showing !== "analysis"}>
              <AoiDetail id="analysis" tools={ANALYSIS_TOOLS} tool={tool} onTool={chooseTool} download={download} panels={analysisPanels!}
                compare={scenes?.baseline ? { modes: ["single", "swipe", "timeline"], mode, onMode: chooseMode } : null} />
            </div>
          )}
          {openArea && showing === "saved" && (
            <div className="aoi-tools-view">
              <AoiDetail id="saved" tools={SAVED_TOOLS} tool={tool} onTool={chooseTool} download={download} panels={savedPanels!}
                compare={datedImages.length > 1 ? { modes: ["single", "timeline"], mode: timeline ? mode : "single", onMode: chooseMode } : null} />
            </div>
          )}
        </div>
        {exploring && explore.cropping && <div className="map-toast" role="status"><Spinner /> Cropping image…</div>}
        {loading && <div className="map-toast" role="status"><Spinner /> {loading}</div>}
      </div>
      <ExploreDialogs explore={explore} />
      <AnalysisDialog start={analysing?.start ?? null} button={analyseButton} onClose={() => setAnalysing(null)} onSubmitted={analysisStarted} />
      <DeleteAoiDialog target={deleting} onClose={() => setDeleting(null)} onDelete={deleteAoi} />
      <RenameAoiDialog target={renaming} onClose={() => setRenaming(null)} onRename={renameAoi} />
      <SceneDialog scene={sceneInfo && scenes?.[sceneInfo]} onClose={() => setSceneInfo(null)} />
    </main>
  );
}
