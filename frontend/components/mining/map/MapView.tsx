"use client";

import type { Feature, FeatureCollection, Geometry, Polygon } from "geojson";
import { MercatorCoordinate, Popup, type ImageSource, type Map as MapLibreMap, type MapMouseEvent } from "maplibre-gl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import AreaHandles from "@/components/map/AreaHandles";
import GeoLayer, { layerId, type ShapeStyle } from "@/components/map/GeoLayer";
import MapError from "@/components/map/MapError";
import { useDrawing, type DrawTool } from "@/components/map/useDrawing";
import { useLoaded } from "@/components/map/useLoaded";
import { useMap } from "@/components/map/useMap";
import type { Basemap } from "@/lib/map/basemaps";
import { geometryBounds, isRemoved, SLOTS } from "@/lib/map/map";
import { artifactUrl, fetchGeoJSON, type Job } from "@/lib/mining/api";
import type { Area } from "@/lib/mining/explore";
import { fixed, polygonAreaKm2 } from "@/lib/mining/format";
import { AREA_COLOR, mineralColor, type RasterLayer, type Role, type VectorLayer } from "@/lib/mining/layers";
import AreaLabel from "./AreaLabel";
import ExploreLayers, { type ExploreMap } from "./ExploreLayers";
import MapControls from "./MapControls";
import { useBaselineMap } from "./useBaselineMap";

/** Circles and points are only for Explore. */
export type { DrawTool };

export interface MapViewProps {
  job: Job | null;
  basemap: Basemap;
  onBasemap: (basemap: Basemap) => void;
  raster: RasterLayer;
  /** Where each date's spectral index image is. Shown instead of `raster`. Null if no index is chosen. */
  indexImages: Partial<Record<Role, string>> | null;
  vectors: Set<VectorLayer>;
  opacity: number;
  swipe: boolean;
  singleRole: Role;
  swipeRatio: number;
  drawTool: DrawTool;
  drawnAoi: Polygon | null;
  /** A new object moves the map to this area. */
  uploadedAoi: { geometry: Polygon } | null;
  onAoiDrawn: (aoi: Polygon | null) => void;
  onDrawToolChange: (tool: DrawTool) => void;
  /** Null outside Explore. In Explore, the analysis area is hidden but kept. */
  explore: ExploreMap | null;
  /** A new object moves the map to this place. */
  focus: { geometry: Geometry } | null;
  /** Width in pixels that a panel covers on the right. AOIs are placed beside it. */
  covered: number;
  /** Height in pixels that the timeline covers at the bottom. */
  coveredBelow: number;
  /** Keeps both dates loaded and switches between them, so there is no gap. `singleRole` is the chosen one. */
  timeline: boolean;
  /** On the timeline, reports which date is on the map. The old one stays until the next has loaded. */
  onRoleShown: (role: Role) => void;
}

const INDIA: { center: [number, number]; zoom: number } = { center: [82.4, 22.6], zoom: 5 };

function useGeoJSON(jobId: string | undefined, name: string | undefined, enabled: boolean) {
  const [state, setState] = useState<{ key: string; data: FeatureCollection } | null>(null);
  const key = jobId && name ? `${jobId}/${name}` : "";
  useEffect(() => {
    if (!enabled || !jobId || !name) return;
    let live = true;
    fetchGeoJSON(jobId, name)
      .then((data) => live && setState({ key: `${jobId}/${name}`, data }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [jobId, name, enabled]);
  return enabled && state?.key === key ? state.data : null;
}

// ---------------------------------------------------------------- images

type Corners = Parameters<ImageSource["setCoordinates"]>[0];

/**
 * The image's corners, clockwise from the top left. Images are on a UTM grid, which is slightly rotated on this map,
 * so placing them by their bounding box would shift them by up to 40 m.
 */
function cornersFor(job: Job): Corners {
  const r = job.result!;
  if (!r.image_corners_wgs84) {
    const [[s, w], [n, e]] = r.image_bounds_wgs84;
    return [[w, n], [e, n], [e, s], [w, s]];
  }
  const { top_left, top_right, bottom_left } = r.image_corners_wgs84;
  const [tl, tr, bl] = [top_left, top_right, bottom_left].map(([lat, lng]) => MercatorCoordinate.fromLngLat([lng, lat]));
  // Placing the fourth corner from the other three keeps the image a parallelogram, so it isn't bent.
  const br = new MercatorCoordinate(tr.x + bl.x - tl.x, tr.y + bl.y - tl.y);
  return [tl, tr, br, bl].map((corner) => corner.toLngLat().toArray()) as Corners;
}

/** An image of one date. Index images are already in the map's projection, and cover the AOI's bounding box. */
interface Picture {
  id: string;
  url: string;
  corners: Corners;
}

function pictureOf(job: Job, role: Role, raster: RasterLayer, indexUrl: string | undefined): Picture | null {
  if (indexUrl && job.aoi_geojson) {
    const [[west, south], [east, north]] = geometryBounds(job.aoi_geojson).toArray();
    return { id: `image-${indexUrl}`, url: indexUrl, corners: [[west, north], [east, north], [east, south], [west, south]] };
  }
  const file = raster === "none" ? undefined : job.result?.layers[raster]?.[role];
  return file ? { id: `image-${file}`, url: artifactUrl(job.id, file), corners: cornersFor(job) } : null;
}

function AnalysisImage({ map, picture, opacity, pixelated }: {
  /** Zero hides the image but keeps it loaded. */
  map: MapLibreMap; picture: Picture; opacity: number; pixelated: boolean;
}) {
  const { id, url, corners } = picture;
  useEffect(() => {
    if (isRemoved(map)) return;
    map.addSource(id, { type: "image", url, coordinates: corners });
    map.addLayer({
      id, type: "raster", source: id,
      paint: { "raster-fade-duration": 0, "raster-opacity-transition": { duration: 0 }, "raster-resampling": pixelated ? "nearest" : "linear" },
    }, SLOTS.images);
    return () => {
      if (isRemoved(map)) return;
      map.removeLayer(id);
      map.removeSource(id);
    };
  }, [map, id, url, corners, pixelated]);
  useEffect(() => {
    if (!isRemoved(map)) map.setPaintProperty(id, "raster-opacity", opacity);
  }, [map, id, url, corners, pixelated, opacity]);
  return null;
}

// ---------------------------------------------------------------- shapes

/** Copies a colour for each shape into its properties, where the map styles can read it. */
function colored(data: FeatureCollection | null, color: (f: Feature) => { color: string; outline?: string }) {
  return data && {
    ...data,
    features: data.features.map((f) => ({ ...f, properties: { ...f.properties, outline: color(f).color, ...color(f) } })),
  };
}

const LANDCOVER: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.4 } },
  { type: "line", paint: { "line-color": ["get", "outline"], "line-width": 1, "line-opacity": 0.9 } },
];
// Dashes are measured in line widths, not pixels.
const LOW_CONFIDENCE: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": "#f0efec", "fill-opacity": 0.16 } },
  { type: "line", paint: { "line-color": "#f0efec", "line-width": 0.8, "line-dasharray": [2.5, 3.75] } },
];
const MINERALS: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.5 } },
  { type: "line", paint: { "line-color": ["get", "color"], "line-width": 1.5 } },
];
const STOCKPILES: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": "#ffffff", "fill-opacity": 0.08 } },
  { type: "line", paint: { "line-color": "#ffffff", "line-width": 2, "line-dasharray": [2.5, 2] } },
];
const JOB_AREA: ShapeStyle[] = [{ type: "line", paint: { "line-color": AREA_COLOR, "line-width": 3 } }];
const PENDING_AREA: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.08 } },
  { type: "line", paint: { "line-color": AREA_COLOR, "line-width": 3, "line-dasharray": [2.67, 2] } },
];
const DRAWN_AREA: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": AREA_COLOR, "fill-opacity": 0.12 } },
  { type: "line", paint: { "line-color": AREA_COLOR, "line-width": 2.5 } },
];

function LandcoverPolygons({ map, job, role }: { map: MapLibreMap; job: Job; role: Role }) {
  const raw = useGeoJSON(job.id, job.result?.layers.landcover_polygons?.[role], true);
  const data = useMemo(() => colored(raw, (f) => {
    const id = Number(f.properties?.class_id);
    const color = `rgb(${(job.result?.class_legend[String(id)]?.rgb ?? [128, 128, 128]).join(",")})`;
    return { color, outline: id === 1 ? "#cfcfcf" : color };
  }), [raw, job]);
  return data && <GeoLayer map={map} id={`landcover-${role}`} data={data} styles={LANDCOVER} slot="shapes" />;
}

/** These come from the target date, so during a comparison they're only on the target side. */
function TargetShapes({ map, job, vectors }: { map: MapLibreMap; job: Job; vectors: Set<VectorLayer> }) {
  const layers = job.result?.layers ?? {};
  const rawMinerals = useGeoJSON(job.id, layers.mineral_tags, vectors.has("mineral_tags"));
  const stockpiles = useGeoJSON(job.id, layers.new_stockpiles, vectors.has("new_stockpiles"));
  const lowConfidence = useGeoJSON(job.id, layers.low_confidence, vectors.has("low_confidence"));
  const minerals = useMemo(() => colored(rawMinerals, (f) => ({ color: mineralColor(String(f.properties?.dominant_mineral)) })), [rawMinerals]);
  return (
    <>
      {lowConfidence && <GeoLayer map={map} id="low-confidence" data={lowConfidence} styles={LOW_CONFIDENCE} slot="shapes" />}
      {minerals && <GeoLayer map={map} id="minerals" data={minerals} styles={MINERALS} slot="shapes" />}
      {stockpiles && <GeoLayer map={map} id="stockpiles" data={stockpiles} styles={STOCKPILES} slot="shapes" />}
      {vectors.has("aoi") && job.aoi_geojson && (
        <GeoLayer map={map} id="job-aoi" data={job.aoi_geojson} styles={JOB_AREA} slot="areas" />
      )}
    </>
  );
}

// ---------------------------------------------------------------- popups

type Details = { title: string; rows: [string, string][] };
type Properties = NonNullable<Feature["properties"]>;

const landcoverDetails = (date: (job: Job) => string) => (p: Properties, job: Job): Details => ({
  title: String(p.class_name), rows: [["Date", date(job)], ["Area", `${fixed(Number(p.area_ha), 2)} ha`]],
});

/** What a click shows for each kind of shape. */
const DETAILS: Record<string, (p: Properties, job: Job) => Details> = {
  "landcover-baseline": landcoverDetails((job) => `Baseline ${job.baseline_date}`),
  "landcover-target": landcoverDetails((job) => `Target ${job.target_date}`),
  "low-confidence": (p) => ({
    title: "Low-confidence zone",
    rows: [
      ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
      ["Rule", `Model certainty < ${Math.round(Number(p.threshold ?? 0.7) * 100)}%`],
    ],
  }),
  minerals: (p) => ({
    title: String(p.dominant_mineral),
    rows: [
      ["Host class", String(p.class_name)],
      ["Spectral purity", `${fixed(Number(p.mineral_purity_pct))}% of pixels`],
      ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
      ["Method", "SAM vs reference library"],
    ],
  }),
  stockpiles: (p) => ({
    title: `New stockpile #${p.stockpile_id}`,
    rows: [
      ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
      ["Dominant mineral", String(p.dominant_mineral ?? "n/a")],
      ["Spectral purity", p.mineral_purity_pct != null ? `${fixed(Number(p.mineral_purity_pct))}%` : "n/a"],
    ],
  }),
};

/** Built from text, never HTML, because it shows data from the API. */
function popupContent({ title, rows }: Details): HTMLElement {
  const element = (tag: string, text = "") => Object.assign(document.createElement(tag), { textContent: text });
  const list = element("dl");
  for (const [name, value] of rows) list.append(element("dt", name), element("dd", value));
  const content = element("div");
  content.className = "tp-popup";
  content.append(element("strong", title), list);
  return content;
}

/** Shows a shape's details when it is clicked. `mapAt` gives the map that is visible at a point. */
function Popups({ map, job, mapAt, enabled }: {
  map: MapLibreMap; job: Job; mapAt: (x: number) => MapLibreMap; enabled: boolean;
}) {
  const current = useRef({ mapAt, enabled });
  useEffect(() => {
    current.current = { mapAt, enabled };
  }, [mapAt, enabled]);

  useEffect(() => {
    const container = map.getCanvasContainer();
    const popup = new Popup({ maxWidth: "280px" });
    // Finishing a shape turns drawing off before its click arrives, so check when the press starts.
    let armed = false;
    const onPress = () => { armed = current.current.enabled; };

    const shapeAt = ({ point, originalEvent }: MapMouseEvent) => {
      if (originalEvent.target !== map.getCanvas()) return undefined; // a handle
      if (map.getLayer(layerId("drawn-aoi")) && map.queryRenderedFeatures(point, { layers: [layerId("drawn-aoi")] }).length) return undefined;
      const shown = current.current.mapAt(point.x);
      const layers = Object.keys(DETAILS).map((id) => layerId(id)).filter((id) => shown.getLayer(id));
      return layers.length ? shown.queryRenderedFeatures(point, { layers })[0] : undefined;
    };
    const onClick = (event: MapMouseEvent) => {
      const shape = armed ? shapeAt(event) : undefined;
      if (shape) popup.setLngLat(event.lngLat).setDOMContent(popupContent(DETAILS[shape.source](shape.properties, job))).addTo(map);
    };
    const onMove = (event: MapMouseEvent) => {
      container.style.cursor = current.current.enabled && shapeAt(event) ? "pointer" : "";
    };
    container.addEventListener("pointerdown", onPress, true);
    map.on("click", onClick);
    map.on("mousemove", onMove);
    return () => {
      container.removeEventListener("pointerdown", onPress, true);
      map.off("click", onClick);
      map.off("mousemove", onMove);
      container.style.cursor = "";
      popup.remove();
    };
  }, [map, job]);
  return null;
}

// ---------------------------------------------------------------- moving the map

const padding = ({ right, below }: { right: number; below: number }) => ({ top: 56, bottom: 56 + below, left: 56, right: 56 + right });

function useFit(map: MapLibreMap | null, job: Job | null, uploaded: MapViewProps["uploadedAoi"], focus: MapViewProps["focus"], right: number, below: number) {
  const covered = useRef({ right, below });
  useEffect(() => {
    covered.current = { right, below };
  }, [right, below]);
  const id = job?.id;
  const finished = job?.status === "SUCCESS" && !!job.result;
  useEffect(() => {
    if (!map || !job) return;
    map.resize(); // opening an AOI can change the map's size
    if (finished) {
      const [[s, w], [n, e]] = job.result!.image_bounds_wgs84;
      map.fitBounds([w, s, e, n], { padding: padding(covered.current), duration: 800 });
    } else if (!job.result && job.aoi_geojson) {
      map.fitBounds(geometryBounds(job.aoi_geojson), { padding: padding(covered.current), duration: 800 });
    }
    // move only when a different job is opened, or when this one finishes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id, finished]);

  useEffect(() => {
    if (!map || !uploaded) return;
    map.resize();
    map.fitBounds(geometryBounds(uploaded.geometry), { padding: 56, maxZoom: 15, duration: 500 });
  }, [map, uploaded]);

  useEffect(() => {
    if (!map || !focus) return;
    map.resize();
    map.fitBounds(geometryBounds(focus.geometry), { padding: padding(covered.current), maxZoom: 13, duration: 500 });
  }, [map, focus]);
}

// ---------------------------------------------------------------- the map

const hasSize = (shape: Geometry | null): shape is Polygon => shape?.type === "Polygon" && polygonAreaKm2(shape) > 0;

export default function MapView(props: MapViewProps) {
  const { job, basemap, raster, indexImages, vectors, opacity, swipe, singleRole, swipeRatio, drawTool, drawnAoi, explore } = props;
  const { onAoiDrawn, onDrawToolChange } = props;
  const container = useRef<HTMLDivElement>(null);
  const { map, error } = useMap(container, INDIA, basemap);

  const result = job?.status === "SUCCESS" ? job.result : null;
  const shownJob = result ? job : null;
  // The same rule as the divider in Dashboard.
  const comparing = swipe && !!result && (raster !== "none" || !!indexImages || vectors.has("landcover_polygons"));
  const baseline = useBaselineMap(map, comparing, swipeRatio, basemap);
  const pictures = useMemo((): Partial<Record<Role, Picture | null>> => (shownJob ? {
    baseline: pictureOf(shownJob, "baseline", raster, indexImages?.baseline),
    target: pictureOf(shownJob, "target", raster, indexImages?.target),
  } : {}), [shownJob, raster, indexImages]);
  // On the timeline, the old date stays on the map until the chosen one has loaded.
  const { timeline, onRoleShown } = props;
  const wanted = (timeline && pictures[singleRole]?.id) || null;
  const [loaded, setLoaded] = useState<string | null>(null);
  const loadedRole = (["baseline", "target"] as Role[]).find((role) => pictures[role] && pictures[role].id === loaded);
  const shownRole = (timeline && wanted && loadedRole) || singleRole;
  useLoaded(map, wanted, setLoaded);
  useEffect(() => {
    if (timeline && (!wanted || loaded)) onRoleShown(shownRole);
  }, [timeline, wanted, loaded, shownRole, onRoleShown]);

  /** Each date being shown, and the map it is on. */
  const dates: { role: Role; on: MapLibreMap | null }[] = comparing
    ? [{ role: "baseline", on: baseline.map }, { role: "target", on: map }]
    : [{ role: swipe ? "target" : shownRole, on: map }];
  // Going back in time must not show things found later, such as new stockpiles, on the older image.
  const targetShapes = useMemo(
    () => (timeline && shownRole === "baseline" ? new Set([...vectors].filter((v) => v === "aoi")) : vectors),
    [timeline, shownRole, vectors],
  );
  const images = timeline ? (["baseline", "target"] as Role[]).map((role) => ({ role, on: map })) : dates;

  useFit(map, job, props.uploadedAoi, props.focus, props.covered, props.coveredBelow);

  const exploreArea = explore?.onArea;
  const sketch = useDrawing(map, drawTool, AREA_COLOR, useCallback((shape: Geometry) => {
    // A shape has no size after two clicks in one place.
    if (exploreArea) {
      if (shape.type === "Point" || hasSize(shape)) exploreArea(shape as Area);
    } else if (hasSize(shape)) {
      onAoiDrawn(shape);
    }
    onDrawToolChange("off");
  }, [exploreArea, onAoiDrawn, onDrawToolChange]));

  /** The analysis area while one of its corners is being dragged. */
  const [dragged, setDragged] = useState<Polygon | null>(null);
  // Explore has its own area, so the analysis area is hidden there.
  const analysisArea = explore ? null : drawnAoi && (dragged ?? drawnAoi);
  const labelled = explore ? explore.area : analysisArea;

  const mapAt = useCallback(
    (x: number) => (baseline.map && map && x < map.getContainer().clientWidth * swipeRatio ? baseline.map : map!),
    [map, baseline.map, swipeRatio],
  );

  /** In Explore, its area or image. Otherwise the analysis area, then the open job. */
  const fitTarget = (): Geometry | null => {
    if (explore) return explore.area ?? explore.image?.geometry ?? null;
    if (drawnAoi) return drawnAoi;
    if (!result) return job?.aoi_geojson ?? null;
    const [[s, w], [n, e]] = result.image_bounds_wgs84;
    return { type: "MultiPoint", coordinates: [[w, s], [e, n]] };
  };
  const target = fitTarget();

  // Opening the timeline moves the AOI above it.
  const latestTarget = useRef(target);
  useEffect(() => {
    latestTarget.current = target;
  });
  const { covered, coveredBelow } = props;
  useEffect(() => {
    if (!map || !coveredBelow || !latestTarget.current) return;
    map.fitBounds(geometryBounds(latestTarget.current), { padding: padding({ right: covered, below: coveredBelow }), maxZoom: 15, duration: 500 });
    // only when the timeline opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, coveredBelow]);

  return (
    <>
      <div ref={container} className="tp-map" />
      <MapError message={error ?? baseline.error} />
      {map && (
        <>
          {shownJob && images.map(({ role, on }) => {
            const picture = pictures[role];
            return on && picture && (
              <AnalysisImage key={`${shownJob.id}-${role}-${picture.id}`} map={on} picture={picture}
                opacity={timeline && role !== shownRole ? 0 : opacity}
                pixelated={raster === "landcover" || !!indexImages} />
            );
          })}
          {shownJob && vectors.has("landcover_polygons") && dates.map(({ role, on }) => on && (
            <LandcoverPolygons key={`${shownJob.id}-${role}`} map={on} job={shownJob} role={role} />
          ))}
          {shownJob && <TargetShapes key={shownJob.id} map={map} job={shownJob} vectors={targetShapes} />}
          {shownJob && <Popups map={map} job={shownJob} mapAt={mapAt} enabled={drawTool === "off"} />}
          {job && !result && job.aoi_geojson && (
            <GeoLayer map={map} id="pending-aoi" data={job.aoi_geojson} styles={PENDING_AREA} slot="areas" />
          )}
          {explore && <ExploreLayers map={map} explore={explore} />}

          {analysisArea && <GeoLayer map={map} id="drawn-aoi" data={analysisArea} styles={DRAWN_AREA} slot="areas" />}
          {/* The baseline map covers the main one, so it needs its own copy of anything drawn. */}
          {analysisArea && baseline.map && (
            <GeoLayer map={baseline.map} id="drawn-aoi" data={analysisArea} styles={DRAWN_AREA} slot="areas" />
          )}
          {sketch && baseline.map && (
            <GeoLayer map={baseline.map} id="sketch" data={sketch} styles={DRAWN_AREA} slot="areas" />
          )}
          {!explore && drawnAoi && drawTool === "off" && (
            <AreaHandles map={map} area={drawnAoi} onPreview={setDragged} onChange={onAoiDrawn} />
          )}
          {labelled?.type === "Polygon" && <AreaLabel map={map} area={labelled} />}
          {hasSize(sketch) && <AreaLabel map={map} area={sketch} className="drawing-size" />}
        </>
      )}
      <MapControls map={map} basemap={basemap} onBasemap={props.onBasemap}
        onFit={target && (() => { map?.fitBounds(geometryBounds(target), { padding: padding({ right: props.covered, below: props.coveredBelow }), maxZoom: 15, duration: 800 }); })} />
    </>
  );
}
