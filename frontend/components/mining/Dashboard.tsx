"use client";

import type { Polygon } from "geojson";
import { ArrowUpDown, ListFilter, Search } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";

import { useServiceStatus } from "@/components/AppStatus";
import { Button, Note, Spinner } from "@/components/common";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { api, type Job, type JobSummary } from "@/lib/mining/api";
import { IMAGE_SORTS, type ImageSort } from "@/lib/mining/explore";
import { NO_FILTERS, SORT_LABELS, filterJobs, hasFilters, sortJobs, type SortOrder } from "@/lib/mining/jobs";
import type { Basemap, RasterLayer, Role, VectorLayer } from "@/lib/mining/layers";
import { MAX_UPLOAD_BYTES, parseAoi } from "@/lib/mining/upload";
import CustomAoiPanel, { RunProgress } from "./CustomAoiPanel";
import ExploreDialogs from "./explore/ExploreDialogs";
import ExploreFiltersPanel from "./explore/ExploreFiltersPanel";
import ExplorePanel from "./explore/ExplorePanel";
import ImageTabs from "./explore/ImageTabs";
import { useExplore } from "./explore/useExplore";
import FiltersPanel from "./FiltersPanel";
import IconButton from "./IconButton";
import JobList from "./JobList";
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

function setUrlJob(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("job", id);
  else url.searchParams.delete("job");
  url.searchParams.delete("demo");
  window.history.replaceState(null, "", url);
}

export default function Dashboard() {
  const [job, setJob] = useState<Job | null>(null);
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const status = useServiceStatus("mining");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [section, setSection] = useState<Section>("analyses");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const exploring = section === "explore";
  const explore = useExplore(exploring);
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

  const [filters, setFilters] = useState(NO_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sort, setSort] = useState<SortOrder>("added");
  const [run, setRun] = useState<Job | null>(null);

  const [basemap, setBasemap] = useState<Basemap>("streets");
  const [raster, setRaster] = useState<RasterLayer>("rgb");
  const [vectors, setVectors] = useState<Set<VectorLayer>>(new Set(DEFAULT_VECTORS));
  const [opacity, setOpacity] = useState(1);
  const [swipe, setSwipe] = useState(true);
  const [singleRole, setSingleRole] = useState<Role>("target");
  const [ratio, setRatio] = useState(0.5);

  const refreshJobs = useCallback(() => api.jobs().then(setJobs).catch(() => undefined), []);

  /** Opens a sidebar section. Drawing stops, but a finished area and everything typed are kept. */
  const goTo = useCallback((next: Section) => {
    setSection(next);
    setSidebarOpen(true);
    setDrawTool("off");
  }, []);

  const show = useCallback((next: Job) => {
    setJob(next);
    setError(null);
    goTo("report");
    setUrlJob(next.id);
    if (next.status !== "SUCCESS") setRun(next);
  }, [goTo]);

  /** Errors are shown in the sidebar, so make sure it is open. */
  const fail = useCallback((message: string) => {
    setError(message);
    setSidebarOpen(true);
  }, []);

  const loadDemo = useCallback(async () => {
    setLoading("Loading Gevra case study…");
    try {
      const demo = await api.demo();
      setRaster("rgb");
      setVectors(new Set(DEFAULT_VECTORS));
      setSwipe(true);
      setRatio(0.5);
      setOpacity(1);
      show(demo);
      void refreshJobs();
    } catch (e) {
      fail(`Demo could not be loaded: ${(e as Error).message}`);
    } finally {
      setLoading(null);
    }
  }, [show, fail, refreshJobs]);

  const openJob = useCallback(async (id: string) => {
    setLoading("Loading analysis…");
    try {
      show(await api.job(id));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setLoading(null);
    }
  }, [show, fail]);

  // Initial load: job list, and an optional ?job= / ?demo deep link.
  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void refreshJobs();
    const params = new URLSearchParams(window.location.search);
    const id = params.get("job");
    if (id) void openJob(id);
    else if (params.has("demo")) void loadDemo();
  }, [refreshJobs, openJob, loadDemo]);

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
  }, [section, job?.id]);

  const toggleVector = (v: VectorLayer) =>
    setVectors((cur) => {
      const next = new Set(cur);
      if (next.has(v)) next.delete(v);
      else next.add(v);
      return next;
    });

  const draw = (tool: DrawTool) => {
    if (!exploring) goTo("new");
    setDrawTool(tool);
  };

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

  return (
    <main className="mining-app" data-sidebar={sidebarOpen ? "open" : "closed"}
      data-size={section === "analyses" || exploring ? "list" : "wide"}>
      <Rail section={section} open={sidebarOpen} onSelect={(id) => (id === "new" ? startDraw() : goTo(id))}
        onToggle={toggleSidebar} />
      <TopBar title={SECTIONS.find((s) => s.id === section)!.label} explore={exploring ? explore : null} onDraw={draw} onUpload={chooseFile} />
      <input ref={fileInput} type="file" accept=".geojson,.json,application/geo+json,application/json" hidden
        data-testid="aoi-file" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // lets the same file be chosen again
          if (file) void upload(file);
        }} />

      <div id="mining-sidebar" className="sidebar" hidden={!sidebarOpen}>
        {(exploring || section === "analyses") && (
        <div className="sidebar-head">
          {exploring && explore.area && <ImageTabs explore={explore} />}
          {exploring && (
            <div className="sidebar-tools">
              <SortMenu<ImageSort> value={explore.sort} options={IMAGE_SORTS} onChange={explore.setSort} />
              <IconButton className="tool-button" label="Filters" aria-expanded={imageFiltersOpen}
                aria-controls="explore-filters" onClick={() => setImageFilters(!imageFiltersOpen)}>
                <ListFilter aria-hidden />
              </IconButton>
            </div>
          )}
          {section === "analyses" && (
            <div className="sidebar-tools">
              <SortMenu<SortOrder> value={sort} options={SORT_LABELS} onChange={setSort} />
              <IconButton className="tool-button" label={hasFilters(filters) ? "Filters (on)" : "Filters"}
                aria-expanded={filtersOpen} aria-controls="job-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
                <ListFilter aria-hidden />
                {hasFilters(filters) && <span className="tool-dot" aria-hidden />}
              </IconButton>
            </div>
          )}
        </div>
        )}

        <div className="sidebar-body" ref={sidebarBody}>
          {/* Messages and progress stay visible in every section. */}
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
          {run && (section === "new" || run.id !== job?.id || run.status !== "SUCCESS") && (
            <RunProgress run={run} onOpen={() => show(run)} onDismiss={() => setRun(null)} />
          )}

          {/* Hidden sections stay mounted, so the form and the integrity result survive switching. */}
          <div {...panel("explore")}>
            <ExplorePanel explore={explore} tool={drawTool} onTool={setDrawTool} onUpload={chooseFile} />
          </div>

          <div {...panel("analyses")}>
            <Button block onClick={loadDemo} loading={!!loading}>Load Pre-Computed Demo (Gevra Mine 2021 vs 2024)</Button>
            <Button block variant="outline" onClick={startDraw}>Draw a custom AOI for a live run</Button>
            <details className="about">
              <summary>How it works</summary>
              <h3>Mining activity, measured and sealed.</h3>
              <p>
                TerraProof compares two Sentinel-2 acquisitions of a mine, classifies every 10 m pixel with a Random Forest,
                tags stockpile mineralogy with a spectral angle mapper, and seals the result in a SHA-256 evidence package.
              </p>
              <ol>
                <li>Swipe the divider to compare baseline and target imagery.</li>
                <li>Toggle RGB, SWIR, NDVI, ML polygons and mineral tags in Layers.</li>
                <li>Verify the evidence hashes and download the PDF dossier in Report.</li>
              </ol>
            </details>
            <JobList jobs={sortJobs(filterJobs(jobs, filters), sort)} total={jobs.length} currentId={job?.id} onOpen={openJob} />
          </div>

          <div {...panel("new")}>
            <CustomAoiPanel key={formKey} aoi={drawnAoi} tool={drawTool} onTool={setDrawTool} onUpload={chooseFile}
              onClear={() => { setDrawnAoi(null); setDrawTool("rectangle"); }}
              onSubmitted={(submitted) => {
                setRun(submitted);
                setJob(submitted);
                setDrawnAoi(null);
                setFormKey((k) => k + 1);
                goTo("report");
                setUrlJob(submitted.id);
                void refreshJobs();
              }}
              onClose={() => goTo("analyses")} />
          </div>

          <div {...panel("layers")}>
            <LayerPanel result={result} basemap={basemap} onBasemap={setBasemap} raster={raster} onRaster={setRaster}
              vectors={vectors} onToggleVector={toggleVector} opacity={opacity} onOpacity={setOpacity}
              swipe={swipe} onSwipe={setSwipe} singleRole={singleRole} onSingleRole={setSingleRole} />
          </div>

          <div {...panel("report")}>
            {result && job ? <JobReport job={job} /> : (
              <div className="empty">
                <h3 className="text-heading-20">{job ? job.site_name : "No analysis open"}</h3>
                <p>
                  {!job ? "Open a saved analysis, or load the demo, to see its report."
                    : job.status === "FAILED" ? "This analysis failed, so it has no report."
                      : "The report will appear here when the analysis finishes."}
                </p>
                <Button block variant="outline" onClick={() => goTo("analyses")}>Choose an analysis</Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="map-area">
        <MapView job={exploring ? null : job} basemap={basemap} onBasemap={setBasemap} raster={raster} vectors={vectors} opacity={opacity}
          swipe={swipe} singleRole={singleRole} swipeRatio={ratio} uploadedAoi={uploadedAoi}
          drawTool={drawTool} drawnAoi={drawnAoi} onAoiDrawn={setDrawnAoi} onDrawToolChange={setDrawTool} focus={explore.focus}
          explore={exploring
            ? { area: explore.area, image: explore.current, onArea: explore.createArea, onView: explore.onView } : null} />

        {exploring && explore.moved && drawTool === "off" && (
          <div className="map-search">
            <Button size="sm" variant="outline" icon={<Search aria-hidden />} onClick={explore.searchView}>Search this area</Button>
          </div>
        )}
        {imageFiltersOpen && sidebarOpen && (
          <ExploreFiltersPanel explore={explore} onClose={() => setImageFilters(false)} />
        )}

        {!exploring && result && swipe && (raster !== "none" || vectors.has("landcover_polygons")) && (
          <SwipeHandle ratio={ratio} onChange={setRatio}
            leftLabel={`Baseline · ${scenes?.baseline?.acquired.slice(0, 10) ?? job?.baseline_date}`}
            rightLabel={`Target · ${scenes?.target.acquired.slice(0, 10) ?? job?.target_date}`} />
        )}

        {filtersOpen && sidebarOpen && section === "analyses" && (
          <FiltersPanel filters={filters} onChange={setFilters} onClose={() => setFiltersOpen(false)} />
        )}

        {!exploring && result && (
          <div className="map-caption">
            {raster !== "none" ? RASTER_NAMES[raster] : "Basemap only"}
            {swipe ? " · drag the divider to compare dates" : ` · ${singleRole === "baseline" ? "baseline" : "target"} date`}
          </div>
        )}
        {loading && <div className="map-toast" role="status"><Spinner /> {loading}</div>}
      </div>
      <ExploreDialogs explore={explore} />
    </main>
  );
}
