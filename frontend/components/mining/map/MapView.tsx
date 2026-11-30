"use client";

import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import L from "@/lib/leaflet-global";
import "@geoman-io/leaflet-geoman-free";

import type { Feature, FeatureCollection, Geometry, Polygon } from "geojson";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GeoJSON, MapContainer, ScaleControl, TileLayer, useMap } from "react-leaflet";

import { artifactUrl, fetchGeoJSON, type Job } from "@/lib/mining/api";
import type { Area } from "@/lib/mining/explore";
import { fixed, polygonAreaKm2 } from "@/lib/mining/format";
import { BASEMAPS, SATELLITE_LABELS_URL, mineralColor, type Basemap, type RasterLayer, type Role, type VectorLayer } from "@/lib/mining/layers";
import AreaLabel, { areaLabel, placeAreaLabel } from "./AreaLabel";
import { CornerImageOverlay } from "./CornerImageOverlay";
import ExploreLayers, { type ExploreMap } from "./ExploreLayers";
import MapControls from "./MapControls";

/** Circles and points are only for Explore. */
export type DrawTool = "off" | "rectangle" | "polygon" | "circle" | "point";

const SHAPES: Record<Exclude<DrawTool, "off">, string> = {
  rectangle: "Rectangle", polygon: "Polygon", circle: "Circle", point: "CircleMarker",
};

export interface MapViewProps {
  job: Job | null;
  basemap: Basemap;
  onBasemap: (basemap: Basemap) => void;
  raster: RasterLayer;
  vectors: Set<VectorLayer>;
  opacity: number;
  swipe: boolean;
  singleRole: Role;
  swipeRatio: number;
  drawTool: DrawTool;
  drawnAoi: Polygon | null;
  uploadedAoi: { geometry: Polygon } | null;
  onAoiDrawn: (aoi: Polygon | null) => void;
  onDrawToolChange: (tool: DrawTool) => void;
  /** Null outside Explore. In Explore, the analysis area is hidden but kept. */
  explore: ExploreMap | null;
  /** A new object moves the map to this place. */
  focus: { geometry: Geometry } | null;
}

const PANES: Record<string, { zIndex: number; side: "before" | "after" }> = {
  "tp-before": { zIndex: 300, side: "before" },
  "tp-after": { zIndex: 310, side: "after" },
  "tp-before-vec": { zIndex: 420, side: "before" },
  "tp-after-vec": { zIndex: 430, side: "after" },
};

const esc = (s: unknown) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function popupHtml(title: string, rows: [string, string][]): string {
  return `<div class="tp-popup"><strong>${esc(title)}</strong><dl>${rows
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
    .join("")}</dl></div>`;
}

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

/** Creates the comparison panes synchronously (before any overlay mounts) and keeps them for the map's lifetime. */
function ComparisonPanes({ children }: { children: React.ReactNode }) {
  const map = useMap();
  useState(() => {
    for (const [name, { zIndex }] of Object.entries(PANES)) {
      if (!map.getPane(name)) map.createPane(name).style.zIndex = String(zIndex);
    }
    return true;
  });
  return <>{children}</>;
}

/** Tells Leaflet when the map changes size, such as when the sidebar is hidden, so clicks and the swipe stay aligned. */
function ResizeWatcher() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

/** Clips the before/after panes either side of the swipe handle (coordinates in Leaflet layer space). */
function SwipeClipper({ enabled, ratio }: { enabled: boolean; ratio: number }) {
  const map = useMap();
  useEffect(() => {
    const update = () => {
      const size = map.getSize();
      const nw = map.containerPointToLayerPoint([0, 0]);
      const se = map.containerPointToLayerPoint(size);
      const x = nw.x + size.x * ratio;
      const left = `polygon(${nw.x}px ${nw.y}px, ${x}px ${nw.y}px, ${x}px ${se.y}px, ${nw.x}px ${se.y}px)`;
      const right = `polygon(${x}px ${nw.y}px, ${se.x}px ${nw.y}px, ${se.x}px ${se.y}px, ${x}px ${se.y}px)`;
      for (const [name, { side }] of Object.entries(PANES)) {
        const pane = map.getPane(name);
        if (pane) pane.style.clipPath = enabled ? (side === "before" ? left : right) : "";
      }
    };
    update();
    map.on("move zoomend viewreset resize", update);
    return () => {
      map.off("move zoomend viewreset resize", update);
    };
  }, [map, enabled, ratio]);
  return null;
}

function cornersFor(job: Job) {
  const r = job.result!;
  if (r.image_corners_wgs84) {
    const c = r.image_corners_wgs84;
    return { topLeft: c.top_left, topRight: c.top_right, bottomLeft: c.bottom_left };
  }
  const [[s, w], [n, e]] = r.image_bounds_wgs84;
  return { topLeft: [n, w] as L.LatLngTuple, topRight: [n, e] as L.LatLngTuple, bottomLeft: [s, w] as L.LatLngTuple };
}

function RasterOverlay({ job, file, pane, opacity, pixelated }: {
  job: Job; file: string; pane: string; opacity: number; pixelated: boolean;
}) {
  const map = useMap();
  const layer = useRef<CornerImageOverlay | null>(null);
  useEffect(() => {
    const overlay = new CornerImageOverlay(artifactUrl(job.id, file), cornersFor(job), {
      pane, className: pixelated ? "tp-pixelated" : undefined, alt: file,
    });
    overlay.setOpacity(opacity);
    overlay.addTo(map);
    layer.current = overlay;
    return () => {
      overlay.remove();
      layer.current = null;
    };
    // opacity is applied by the effect below without re-creating the image
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, job, file, pane, pixelated]);
  useEffect(() => {
    layer.current?.setOpacity(opacity);
  }, [opacity]);
  return null;
}

function FitToJob({ job }: { job: Job | null }) {
  const map = useMap();
  const id = job?.id;
  useEffect(() => {
    if (!job?.result) return;
    const [[s, w], [n, e]] = job.result.image_bounds_wgs84;
    map.flyToBounds([[s, w], [n, e]], { padding: [56, 56], duration: 0.8 });
    // fly only when a different job is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id]);
  return null;
}

function FitToAoi({ job }: { job: Job | null }) {
  const map = useMap();
  const id = job?.id;
  useEffect(() => {
    if (job?.result || !job?.aoi_geojson) return;
    map.flyToBounds(L.geoJSON(job.aoi_geojson).getBounds(), { padding: [48, 48], duration: 0.8 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, id]);
  return null;
}

function FitToFocus({ focus }: { focus: { geometry: Geometry } | null }) {
  const map = useMap();
  useEffect(() => {
    if (focus) map.fitBounds(L.geoJSON(focus.geometry).getBounds(), { padding: [56, 56], maxZoom: 14 });
  }, [map, focus]);
  return null;
}

const AREA_COLOR = "#3b5bdb";
const DRAW_STYLE: L.PathOptions = { color: AREA_COLOR, weight: 2.5, fillColor: AREA_COLOR, fillOpacity: 0.12 };

/** Turns a drawn shape into an Explore area. Returns null if it has no size, such as after two clicks in one place. */
function toArea(layer: L.Layer, shape: string): Area | null {
  const outline = shape === "Circle" ? L.PM.Utils.circleToPolygon(layer as L.Circle, 64) : layer as L.Polygon | L.CircleMarker;
  const { geometry } = outline.toGeoJSON();
  if (geometry.type === "Point") return geometry;
  return geometry.type === "Polygon" && polygonAreaKm2(geometry) > 0 ? geometry : null;
}

/** The shape being drawn, with the pointer as its next corner. Null until it has a size. */
function drawnSoFar(layer: L.Layer, pointer: L.LatLng): Polygon | null {
  let shape: Polygon | null = null;
  if (layer instanceof L.Circle) {
    if (layer.getRadius() > 0) shape = L.PM.Utils.circleToPolygon(layer, 64).toGeoJSON().geometry as Polygon;
  } else if (layer instanceof L.Rectangle) {
    shape = layer.toGeoJSON().geometry as Polygon;
  } else if (layer instanceof L.Polyline) {
    const corners = [...(layer.getLatLngs() as L.LatLng[]), pointer];
    if (corners.length > 2) shape = { type: "Polygon", coordinates: [[...corners, corners[0]].map(({ lng, lat }) => [lng, lat])] };
  }
  return shape && polygonAreaKm2(shape) > 0 ? shape : null;
}

/** Shows the size inside the shape while it is being drawn. */
function DrawingSize() {
  const map = useMap();
  useEffect(() => {
    let layer: L.Layer | null = null;
    const label = areaLabel("drawing-size");
    const onStart = (e: { workingLayer: L.Layer }) => { layer = e.workingLayer; };
    const onEnd = () => {
      layer = null;
      label.remove();
    };
    const onMove = ({ latlng }: L.LeafletMouseEvent) => {
      const shape = layer && drawnSoFar(layer, latlng);
      if (shape) placeAreaLabel(map, label, shape);
      else label.remove();
    };
    map.on("pm:drawstart", onStart);
    map.on("pm:drawend", onEnd);
    map.on("mousemove", onMove);
    return () => {
      map.off("pm:drawstart", onStart);
      map.off("pm:drawend", onEnd);
      map.off("mousemove", onMove);
      label.remove();
    };
  }, [map]);
  return null;
}

function DrawControl({ tool, aoi, uploaded, exploring, onAoiDrawn, onExploreArea, onToolChange }: {
  tool: DrawTool; aoi: Polygon | null; uploaded: { geometry: Polygon } | null;
  exploring: boolean; onAoiDrawn: (aoi: Polygon | null) => void; onExploreArea?: (area: Area) => void;
  onToolChange: (t: DrawTool) => void;
}) {
  const map = useMap();
  const drawn = useRef<L.Polygon | null>(null);
  const callbacks = useRef({ onAoiDrawn, onExploreArea, onToolChange });
  callbacks.current = { onAoiDrawn, onExploreArea, onToolChange };

  /** Makes a drawn or uploaded shape the current, editable area. */
  const adopt = useCallback((layer: L.Polygon) => {
    const emit = () => {
      const geom = layer.toGeoJSON().geometry;
      if (geom.type === "Polygon") callbacks.current.onAoiDrawn(geom);
    };
    drawn.current?.remove();
    drawn.current = layer;
    layer.pm.enable({ allowSelfIntersection: false });
    layer.on("pm:edit", emit);
    emit();
  }, []);

  useEffect(() => {
    map.pm.setGlobalOptions({ pathOptions: DRAW_STYLE, templineStyle: DRAW_STYLE, hintlineStyle: { ...DRAW_STYLE, dashArray: "4 4" }, allowSelfIntersection: false } as L.PM.GlobalOptions);
    const onCreate = (e: { layer: L.Layer; shape: string }) => {
      const { onExploreArea: onArea } = callbacks.current;
      if (onArea) {
        const area = toArea(e.layer, e.shape);
        e.layer.remove(); // ExploreLayers draws it instead
        if (area) onArea(area);
      } else {
        adopt(e.layer as L.Polygon);
      }
      callbacks.current.onToolChange("off");
    };
    map.on("pm:create", onCreate);
    return () => {
      map.off("pm:create", onCreate);
    };
  }, [map, adopt]);

  useEffect(() => {
    if (!uploaded) return;
    const [layer] = L.geoJSON(uploaded.geometry, { style: DRAW_STYLE }).getLayers() as L.Polygon[];
    layer.addTo(map);
    adopt(layer);
    map.fitBounds(layer.getBounds(), { padding: [56, 56], maxZoom: 16 });
  }, [map, uploaded, adopt]);

  useEffect(() => {
    if (tool === "off") map.pm.disableDraw();
    else map.pm.enableDraw(SHAPES[tool], { snappable: false });
  }, [map, tool]);

  // Explore has its own area, so the analysis area is taken off the map while Explore is open.
  useEffect(() => {
    const layer = drawn.current;
    if (!layer) return;
    if (exploring) {
      layer.remove();
    } else {
      layer.addTo(map);
      layer.pm.enable({ allowSelfIntersection: false });
    }
  }, [map, exploring]);

  useEffect(() => {
    if (!aoi && drawn.current) {
      drawn.current.remove();
      drawn.current = null;
    }
  }, [aoi]);

  useEffect(() => () => {
    drawn.current?.remove();
    map.pm.disableDraw();
  }, [map]);
  return null;
}

function classColor(job: Job, classId: number): string {
  const rgb = job.result?.class_legend[String(classId)]?.rgb ?? [128, 128, 128];
  return `rgb(${rgb.join(",")})`;
}

function LandcoverPolygons({ job, role, pane }: { job: Job; role: Role; pane: string }) {
  const file = job.result?.layers.landcover_polygons?.[role];
  const data = useGeoJSON(job.id, file, true);
  if (!data) return null;
  return (
    <GeoJSON
      key={`${job.id}-${file}`}
      data={data}
      pane={pane}
      style={(f) => {
        const id = Number(f?.properties?.class_id);
        const color = classColor(job, id);
        return { color: id === 1 ? "#cfcfcf" : color, weight: 1, fillColor: color, fillOpacity: 0.4, opacity: 0.9 };
      }}
      onEachFeature={(f: Feature, layer) => {
        const p = f.properties ?? {};
        layer.bindPopup(popupHtml(String(p.class_name), [
          ["Date", role === "baseline" ? `Baseline ${job.baseline_date}` : `Target ${job.target_date}`],
          ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
        ]));
      }}
    />
  );
}

/** Target-date products; in swipe mode they live in the target pane so the left half shows only baseline evidence. */
function VectorOverlays({ job, vectors, pane }: { job: Job; vectors: Set<VectorLayer>; pane: string }) {
  const layers = job.result?.layers ?? {};
  const minerals = useGeoJSON(job.id, layers.mineral_tags, vectors.has("mineral_tags"));
  const stockpiles = useGeoJSON(job.id, layers.new_stockpiles, vectors.has("new_stockpiles"));
  const lowConf = useGeoJSON(job.id, layers.low_confidence, vectors.has("low_confidence"));
  return (
    <>
      {lowConf && (
        <GeoJSON key={`${job.id}-lc-${pane}`} data={lowConf} pane={pane}
          style={{ color: "#f0efec", weight: 0.8, dashArray: "2 3", fillColor: "#f0efec", fillOpacity: 0.16 }}
          onEachFeature={(f, l) => l.bindPopup(popupHtml("Low-confidence zone", [
            ["Area", `${fixed(Number(f.properties?.area_ha), 2)} ha`],
            ["Rule", `Model certainty < ${Math.round(Number(f.properties?.threshold ?? 0.7) * 100)}%`],
          ]))} />
      )}
      {minerals && (
        <GeoJSON key={`${job.id}-min-${pane}`} data={minerals} pane={pane}
          style={(f) => {
            const c = mineralColor(String(f?.properties?.dominant_mineral));
            return { color: c, weight: 1.5, fillColor: c, fillOpacity: 0.5 };
          }}
          onEachFeature={(f, l) => {
            const p = f.properties ?? {};
            l.bindPopup(popupHtml(String(p.dominant_mineral), [
              ["Host class", String(p.class_name)],
              ["Spectral purity", `${fixed(Number(p.mineral_purity_pct))}% of pixels`],
              ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
              ["Method", "SAM vs reference library"],
            ]));
          }} />
      )}
      {stockpiles && (
        <GeoJSON key={`${job.id}-sp-${pane}`} data={stockpiles} pane={pane}
          style={{ color: "#ffffff", weight: 2, dashArray: "5 4", fillColor: "#ffffff", fillOpacity: 0.08 }}
          onEachFeature={(f, l) => {
            const p = f.properties ?? {};
            l.bindPopup(popupHtml(`New stockpile #${p.stockpile_id}`, [
              ["Area", `${fixed(Number(p.area_ha), 2)} ha`],
              ["Dominant mineral", String(p.dominant_mineral ?? "n/a")],
              ["Spectral purity", p.mineral_purity_pct != null ? `${fixed(Number(p.mineral_purity_pct))}%` : "n/a"],
            ]));
          }} />
      )}
      {vectors.has("aoi") && job.aoi_geojson && (
        <GeoJSON key={`${job.id}-aoi`} data={job.aoi_geojson} interactive={false}
          style={{ color: AREA_COLOR, weight: 3, fill: false }} />
      )}
    </>
  );
}

export default function MapView(props: MapViewProps) {
  const [map, setMap] = useState<L.Map | null>(null);
  const { job, basemap, raster, vectors, opacity, swipe, singleRole, swipeRatio, explore } = props;
  const result = job?.status === "SUCCESS" ? job.result : null;
  const shownJob = result ? job : null;
  const roles: Role[] = swipe ? ["baseline", "target"] : [singleRole];
  const paneFor = (role: Role, vec = false) => {
    const side = swipe ? (role === "baseline" ? "before" : "after") : "after";
    return `tp-${side}${vec ? "-vec" : ""}`;
  };
  const rasterFiles = useMemo(() => {
    if (!result || raster === "none") return {};
    return result.layers[raster] ?? {};
  }, [result, raster]);
  const base = BASEMAPS[basemap];

  /** In Explore, its area or image. Otherwise the analysis area, then the open job. */
  const fitBounds = (): L.LatLngBounds | null => {
    if (explore) {
      const geometry = explore.area ?? explore.image?.geometry;
      return geometry ? L.geoJSON(geometry).getBounds() : null;
    }
    if (props.drawnAoi) return L.geoJSON(props.drawnAoi).getBounds();
    if (result) return L.latLngBounds(result.image_bounds_wgs84);
    return job?.aoi_geojson ? L.geoJSON(job.aoi_geojson).getBounds() : null;
  };
  const bounds = fitBounds();
  const shownArea = explore ? explore.area : props.drawnAoi;

  return (
    <>
    <MapContainer ref={setMap} center={[22.6, 82.4]} zoom={6} minZoom={3} maxZoom={19} zoomSnap={0.25} zoomDelta={0.5} zoomControl={false}
      className="tp-map" worldCopyJump attributionControl preferCanvas={false}>
      <TileLayer key={basemap} url={base.url} attribution={base.attribution} maxNativeZoom={base.maxNativeZoom} maxZoom={19} />
      {basemap === "satellite" && (
        <TileLayer url={SATELLITE_LABELS_URL} maxNativeZoom={18} maxZoom={19} opacity={0.75} />
      )}
      <ComparisonPanes>
      <SwipeClipper enabled={swipe && !!shownJob} ratio={swipeRatio} />
      {shownJob && roles.map((role) => {
        const file = rasterFiles[role];
        return file ? (
          <RasterOverlay key={`${shownJob.id}-${file}`} job={shownJob} file={file} pane={paneFor(role)}
            opacity={opacity} pixelated={raster === "landcover"} />
        ) : null;
      })}
      {shownJob && vectors.has("landcover_polygons") && roles.map((role) => (
        <LandcoverPolygons key={`${shownJob.id}-${role}-${paneFor(role, true)}`} job={shownJob} role={role}
          pane={paneFor(role, true)} />
      ))}
      {shownJob && <VectorOverlays job={shownJob} vectors={vectors} pane={swipe ? "tp-after-vec" : "overlayPane"} />}
      </ComparisonPanes>
      {job && !result && job.aoi_geojson && (
        <GeoJSON key={`${job.id}-pending-aoi`} data={job.aoi_geojson} interactive={false}
          style={{ color: AREA_COLOR, weight: 3, dashArray: "8 6", fillOpacity: 0.08 }} />
      )}
      <FitToJob job={shownJob} />
      <FitToAoi job={job} />
      {explore && <ExploreLayers explore={explore} color={AREA_COLOR} />}
      <FitToFocus focus={props.focus} />
      <DrawControl tool={props.drawTool} aoi={props.drawnAoi} uploaded={props.uploadedAoi} exploring={!!explore}
        onAoiDrawn={props.onAoiDrawn} onExploreArea={explore?.onArea} onToolChange={props.onDrawToolChange} />
      <DrawingSize />
      <AreaLabel area={shownArea?.type === "Polygon" ? shownArea : null} />
      <ResizeWatcher />
      <ScaleControl position="bottomleft" imperial={false} />
    </MapContainer>
    <MapControls map={map} basemap={basemap} onBasemap={props.onBasemap}
      onFit={bounds && (() => { map?.flyToBounds(bounds, { padding: [56, 56], maxZoom: 16, duration: 0.8 }); })} />
    </>
  );
}
