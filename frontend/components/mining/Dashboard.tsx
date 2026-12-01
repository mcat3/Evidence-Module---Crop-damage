"use client";

import type { Polygon } from "geojson";
import { ArrowUpDown, ListFilter, Search } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
import { api, artifactUrl, type Job, type JobSummary, type Scene } from "@/lib/mining/api";
import {
  IMAGE_SORTS, areaSize, exploreApi, exportImage, imageKey, saveFile, type ExploreImage, type ImageSort, type SavedArea,
} from "@/lib/mining/explore";
import { fixed } from "@/lib/mining/format";
import type { RasterLayer, Role, VectorLayer } from "@/lib/mining/layers";
import { MAX_UPLOAD_BYTES, parseAoi } from "@/lib/mining/upload";
import { areaSource, indexUrl, jobSource, type SpectralIndex } from "@/lib/mining/visualize";
import { useUnsavedWork } from "@/lib/unsaved";
import AnalysisDialog, { type AnalysisStart } from "./aois/AnalysisDialog";
import AoiDetail from "./aois/AoiDetail";
import AoiMenu, { type AoiActions } from "./aois/AoiMenu";
import AoiTable from "./aois/AoiTable";
import AoiToolbar from "./aois/AoiToolbar";
import IndexLegend from "./aois/IndexLegend";
import Overview from "./aois/Overview";
import SceneDialog from "./aois/SceneDialog";
import Scenes from "./aois/Scenes";
import Timeline from "./aois/Timeline";
import { useImageStatus, useIndices } from "./aois/useIndices";
import Visualization from "./aois/Visualization";
import CustomAoiPanel, { RunProgress } from "./CustomAoiPanel";
import ExploreDialogs from "./explore/ExploreDialogs";
import ExploreFiltersPanel from "./explore/ExploreFiltersPanel";
import ExplorePanel from "./explore/ExplorePanel";
import ImageTabs from "./explore/ImageTabs";
import { useExplore } from "./explore/useExplore";
import IconButton from "./IconButton";
import LayerPanel from "./LayerPanel";
import type { DrawTool } from "./map/MapView";
import Rail, { SECTIONS, type Section } from "./Rail";
import SwipeHandle from "./map/SwipeHandle";
import JobReport from "./report/JobReport";
import TopBar from "./TopBar";

const MapView = dynamic(() => import("./map/MapView"), {
  ssr: false,
  loading: () => <div className="tp-map map-loading">Loading map…</div>,
});

const DEFAULT_VECTORS: VectorLayer[] = ["aoi", "new_stockpiles"];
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
          <ArrowUpDown aria-hidden />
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

const ANALYSIS_TOOLS: Tool[] = ["overview", "scenes", "visualization", "layers", "report"];
const SAVED_TOOLS: Tool[] = ["overview", "scenes", "visualization"];
/** Space the panel takes up on the right of the map, unless the screen is too narrow to keep the AOI beside it. */
const PANEL_WIDTH = 500;
const MIN_WIDTH_BESIDE_PANEL = 1100;
/** Space the timeline takes up at the bottom of the map. On phones, it's below the map instead. */
const TIMELINE_HEIGHT = 215;
const PHONE_WIDTH = 860;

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
  const [error, setError] = useState<string | null>(null);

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
  const [notice, setNotice] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  /** Changes whenever the user goes somewhere, so slow replies about an earlier AOI are ignored. */
  const visit = useRef(0);
  /** The AOI that was opened last. Opening another one goes back to a single image. */
  const openedId = useRef<string | null>(null);
  const listing = section === "aois" && !opened;
  const showing = section === "aois" ? opened : null;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const exploring = section === "explore";
  const explore = useExplore(exploring, listing);
  const { setFocus } = explore;
  /** Null until changed: open at first, except on phones, where it would cover the map. */
  const [imageFilters, setImageFilters] = useState<boolean | null>(null);
  const imageFiltersOpen = exploring && (imageFilters ?? !window.matchMedia("(max-width: 860px)").matches);
  const sidebarBody = useRef<HTMLDivElement>(null);

  /** Changes after each submission, which resets the new-analysis form. */
  const [formKey, setFormKey] = useState(0);
  const [drawTool, setDrawTool] = useState<DrawTool>("off");
  const [drawnAoi, setDrawnAoi] = useState<Polygon | null>(null);
  /** A new object puts this area on the map, replacing any drawn one. */
  const [uploadedAoi, setUploadedAoi] = useState<{ geometry: Polygon } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useUnsavedWork("your area in New", !!drawnAoi);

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

  /** Goes to a section, or back to the AOIs page. Drawing stops, but a finished area and everything typed are kept. */
  const goTo = useCallback((next: Section, push = true) => {
    visit.current += 1;
    setLoading(null);
    setNotice(null);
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
    setError(null);
    setNotice(null);
    setAnalysing(null);
    setSection("aois");
    setOpened(kind);
    setTool(next);
    setDrawTool("off");
    setUrl(aoiUrl(kind, id, next), push ? "pushState" : "replaceState");
  }, []);

  const show = useCallback((next: Job, options: Visit = {}) => {
    if (openedId.current !== next.id) {
      setMode("single");
      setSingleRole("target");
      setIndex(null);
    }
    openedId.current = next.id;
    setJob(next);
    enter("analysis", next.id, options);
    if (next.status !== "SUCCESS") setRun(next);
  }, [enter]);

  /** Errors are shown in the sidebar where there is one, so make sure it is open. */
  const fail = useCallback((message: string) => {
    setError(message);
    setSidebarOpen(true);
  }, []);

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
    const options = { tool: isTool(wanted) ? wanted : "scenes" as const, push: false };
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
        }
      } catch {
        /* transient: keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [runId, runActive, refreshJobs]);

  useEffect(() => {
    sidebarBody.current?.scrollTo({ top: 0 });
  }, [section]);

  const toggleVector = (v: VectorLayer) =>
    setVectors((cur) => {
      const next = new Set(cur);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });

  const chooseTool = (next: Tool | null) => {
    setTool(next);
    const id = opened === "saved" ? openArea?.area.id : job?.id;
    if (opened && id) setUrl(aoiUrl(opened, id, next), "replaceState");
  };

  const copyLink = async (kind: AoiKind, id: string) => {
    try {
      await navigator.clipboard.writeText(aoiUrl(kind, id, "scenes").href);
      setNotice({ tone: "success", text: "Link copied." });
    } catch {
      setNotice({ tone: "danger", text: "The browser didn't allow copying." });
    }
  };

  const editSaved = (id: string) => {
    const area = explore.savedAreas.find((other) => other.id === id) ?? openArea?.area;
    if (area?.id !== id) return;
    goTo("explore");
    void explore.open(area);
  };

  const actions: AoiActions = { onOpen: openAoi, onCopyLink: copyLink, onEdit: editSaved };

  const startDraw = () => {
    if (section === "new" && sidebarOpen) return;
    goTo("new");
    setDrawTool(drawnAoi ? "off" : "rectangle");
  };

  const chooseFile = () => fileInput.current?.click();

  /** Reads the file here in the browser. Only its outline is used: Explore searches it straight away, and New sends it when an analysis starts. */
  const upload = async (file: File) => {
    try {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error("it is larger than 1 MB");
      const geometry = parseAoi(await file.text());
      setError(null);
      if (exploring) {
        setDrawTool("off");
        explore.createArea(geometry, true);
        return;
      }
      setDrawnAoi(geometry);
      setUploadedAoi({ geometry });
      goTo("new");
    } catch (e) {
      fail(`${file.name} can't be used because ${(e as Error).message}.`);
    }
  };

  const toggleSidebar = () => {
    setDrawTool("off");
    setSidebarOpen(!sidebarOpen);
  };

  const panel = (id: Section) => ({
    id: `section-${id}`, role: "tabpanel", "aria-labelledby": `tab-${id}`, hidden: section !== id, className: "section",
  });

  const result = job?.status === "SUCCESS" ? job.result : null;
  const scenes = result?.scenes;
  /** The open analysis isn't on the map in Explore, or when a saved AOI is open. */
  const mapJob = exploring || showing === "saved" ? null : job;
  const mapResult = mapJob ? result : null;
  const comparing = mode === "swipe" && !!scenes?.baseline;
  /** A saved AOI's images with a date, oldest first. */
  const datedImages = useMemo(
    () => (openArea?.images ?? []).filter(({ date }) => date).sort((a, b) => a.date!.localeCompare(b.date!)), [openArea],
  );
  const hasSidebar = section !== "aois";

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
      {error && (
        <Note tone="danger" role="alert"
          action={<Button variant="ghost" size="sm" onClick={() => setError(null)}>Dismiss</Button>}>
          {error}
        </Note>
      )}
      {notice && (
        <Note tone={notice.tone} role={notice.tone === "danger" ? "alert" : "status"}
          action={<Button variant="ghost" size="sm" onClick={() => setNotice(null)}>Dismiss</Button>}>
          {notice.text}
        </Note>
      )}
      {run && (showing !== "analysis" || run.id !== job?.id || run.status !== "SUCCESS") && (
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
    if (next === "timeline" && raster === "none" && !index) setRaster("rgb");
    if (next === "timeline" && showing === "saved" && !datedImages.includes(areaImage!)) setAreaImage(datedImages.at(-1)!);
  };
  const jobSize = job?.aoi_area_ha ? `${fixed(job.aoi_area_ha / 100, 2)} km²` : "—";
  const roles = (["target", "baseline"] as Role[]).filter((role) => scenes?.[role]);
  const unfinished = (what: string) => (
    <p className="muted">
      {job?.status === "FAILED" ? `This analysis failed, so it has no ${what}.`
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
    layers: (
      <LayerPanel result={result} basemap={basemap} onBasemap={setBasemap} raster={raster} index={index?.name ?? null}
        onRaster={(next) => { setIndex(null); setRaster(next); }}
        vectors={vectors} onToggleVector={toggleVector} opacity={opacity} onOpacity={setOpacity}
        canCompare={!!scenes?.baseline} mode={mode} onMode={chooseMode} singleRole={singleRole} onSingleRole={setSingleRole} />
    ),
    report: result ? <JobReport job={job} /> : unfinished("report"),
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
          key: imageKey(image), thumbnail: image.cropUrl ?? image.thumbnail, cropped: !!image.cropUrl, date: image.date, satellite: image.platform,
          size: areaSize(openArea.area.geometry), cloud: image.cloud,
          onShow: () => setAreaImage(image), onInfo: () => explore.setDialog({ kind: "image", image }),
        }))} />
      </>
    ),
    visualization: visualization(savedSource, savedSource ? null
      : openArea.area.geometry.type === "Point" ? "Indices need an area. This AOI is a point."
        : areaImage ? "Indices only work with Sentinel-2 images. Choose one in Scenes." : "This AOI has no images to show."),
  };

  const analyse = (button: HTMLElement, start: AnalysisStart) => {
    setAnalyseButton(button);
    setAnalysing({ start, visit: visit.current });
  };
  /** Opens the new analysis. If the user has gone somewhere else, it only shows its progress there. */
  const analysisStarted = (started: Job) => {
    if (analysing?.visit === visit.current) show(started);
    else setRun(started);
    void refreshJobs();
  };

  const title = showing === "analysis" ? job?.site_name : showing === "saved" ? openArea?.area.name : null;
  const openId = showing === "saved" ? openArea?.area.id : job?.id;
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
  const covered = showing && tool && window.innerWidth >= MIN_WIDTH_BESIDE_PANEL ? PANEL_WIDTH : 0;
  const coveredBelow = timeline && window.innerWidth > PHONE_WIDTH ? TIMELINE_HEIGHT : 0;

  return (
    <main className="mining-app" data-sidebar={hasSidebar && sidebarOpen ? "open" : "closed"}
      data-size={exploring ? "list" : "wide"} data-view={listing ? "aois" : showing ? "aoi" : section}>
      <Rail section={section} open={sidebarOpen} onSelect={(id) => (id === "new" ? startDraw() : goTo(id))}
        onToggle={hasSidebar ? toggleSidebar : null} />
      <TopBar title={title ?? SECTIONS.find((s) => s.id === section)!.label}
        list={listing ? { search, onSearch: setSearch, onDraw: startDraw, onUpload: chooseFile } : null}
        onBack={showing ? () => goTo("aois") : null}
        menu={showing && openId && title && <AoiMenu kind={showing} id={openId} name={title} actions={actions} />} />
      <input ref={fileInput} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden
        data-testid="aoi-file" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // lets the same file be chosen again
          if (file) void upload(file);
        }} />

      <div id="mining-sidebar" className="sidebar" hidden={!hasSidebar || !sidebarOpen}>
        {exploring && (
          <div className="sidebar-head">
            {explore.area && <ImageTabs explore={explore} />}
            <div className="sidebar-tools">
              <SortMenu<ImageSort> value={explore.sort} options={IMAGE_SORTS} onChange={explore.setSort} />
              <IconButton className="tool-button" label="Filters" aria-expanded={imageFiltersOpen}
                aria-controls="explore-filters" onClick={() => setImageFilters(!imageFiltersOpen)}>
                <ListFilter className="size-(--icon-lg)" aria-hidden />
              </IconButton>
            </div>
          </div>
        )}

        <div className="sidebar-body" ref={sidebarBody}>
          {hasSidebar && messages}

          {/* Hidden sections stay mounted, so the form survives switching. */}
          <div {...panel("explore")}>
            <ExplorePanel explore={explore} tool={drawTool} onTool={setDrawTool} onUpload={chooseFile} />
          </div>

          <div {...panel("new")}>
            <CustomAoiPanel key={formKey} aoi={drawnAoi} tool={drawTool} onTool={setDrawTool} onUpload={chooseFile}
              onClear={() => { setDrawnAoi(null); setDrawTool("rectangle"); }}
              onSubmitted={(submitted) => {
                setDrawnAoi(null);
                setFormKey((k) => k + 1);
                show(submitted);
                void refreshJobs();
              }}
              onClose={() => goTo("aois")} />
          </div>
        </div>
      </div>

      <div className="map-area">
        {/* The map stays loaded behind the AOIs page, but can't be used. */}
        <div className="map-stage" inert={listing}>
          <MapView job={mapJob} basemap={basemap} onBasemap={setBasemap} raster={raster} indexImages={jobIndex} vectors={vectors} opacity={opacity}
            swipe={comparing} singleRole={singleRole} swipeRatio={ratio} uploadedAoi={uploadedAoi}
            drawTool={drawTool} drawnAoi={showing ? null : drawnAoi} onAoiDrawn={setDrawnAoi} onDrawToolChange={setDrawTool}
            focus={explore.focus} covered={covered} explore={exploreMap} coveredBelow={coveredBelow}
            timeline={timeline && showing === "analysis"} onRoleShown={setFrameShown} />

          {exploring && explore.moved && drawTool === "off" && (
            <div className="map-search">
              <Button variant="outline" className="text-xs tracking-normal" icon={<Search className="size-(--icon-lg)" aria-hidden />} onClick={explore.searchView}>Search this area</Button>
            </div>
          )}
          {imageFiltersOpen && sidebarOpen && (
            <ExploreFiltersPanel explore={explore} onClose={() => setImageFilters(false)} />
          )}

          {mapResult && comparing && (raster !== "none" || index || vectors.has("landcover_polygons")) && (
            <SwipeHandle ratio={ratio} onChange={setRatio}
              leftLabel={`Baseline · ${scenes?.baseline?.acquired.slice(0, 10) ?? job?.baseline_date}`}
              rightLabel={`Target · ${scenes?.target.acquired.slice(0, 10) ?? job?.target_date}`} />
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
              <AoiToolbar filters={filters} onFilters={setFilters} />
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
                compare={scenes?.baseline ? { modes: ["single", "swipe", "timeline"], mode, onMode: chooseMode } : null}
                onAnalyse={(button) => analyse(button, { area: job.aoi_geojson, name: job.site_name, target: job.target_date, baseline: job.baseline_date })} />
            </div>
          )}
          {openArea && showing === "saved" && (
            <div className="aoi-tools-view">
              <AoiDetail id="saved" tools={SAVED_TOOLS} tool={tool} onTool={chooseTool} download={download} panels={savedPanels!}
                compare={datedImages.length > 1 ? { modes: ["single", "timeline"], mode: timeline ? mode : "single", onMode: chooseMode } : null}
                onAnalyse={(button) => analyse(button, {
                  area: openArea.area.geometry, name: openArea.area.name,
                  ...suggestDates(openArea.area.start_date, openArea.area.end_date),
                })} />
            </div>
          )}
        </div>
        {exploring && explore.cropping && <div className="map-toast" role="status"><Spinner /> Cropping image…</div>}
        {loading && <div className="map-toast" role="status"><Spinner /> {loading}</div>}
      </div>
      <ExploreDialogs explore={explore} />
      <AnalysisDialog start={analysing?.start ?? null} button={analyseButton} onClose={() => setAnalysing(null)} onSubmitted={analysisStarted} />
      <SceneDialog scene={sceneInfo && scenes?.[sceneInfo]} onClose={() => setSceneInfo(null)} />
    </main>
  );
}
