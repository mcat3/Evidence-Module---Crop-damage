"use client";

import { type Icon as PhosphorIcon, PencilSimple, Polygon, Square, Trash } from "@phosphor-icons/react";
import type { Feature, FeatureCollection, Geometry, Polygon as PolygonGeometry, Position } from "geojson";

import { Popup, type Map as MapLibreMap, type MapLayerMouseEvent } from "maplibre-gl";
import proj4 from "proj4";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import AreaHandles from "@/components/map/AreaHandles";
import GeoLayer, { layerId, type ShapeStyle } from "@/components/map/GeoLayer";
import MapControls from "@/components/map/MapControls";
import MapError from "@/components/map/MapError";
import { useDrawing, type DrawTool } from "@/components/map/useDrawing";
import { useMap } from "@/components/map/useMap";
import ExploreLayers, { MapImage, type ExploreMap } from "@/components/mining/map/ExploreLayers";
import IconButton, { MAP_BUTTON } from "@/components/workspace/IconButton";
import type { Aoi, NotMeasured, PixelDamage } from "@/lib/agri/api";
import { DAMAGE_BINS, damageColor } from "@/lib/agri/format";
import type { Basemap } from "@/lib/map/basemaps";
import { geometryBounds, isRemoved } from "@/lib/map/map";
import type { Area, ExploreImage } from "@/lib/mining/explore";
import { polygonAreaKm2 } from "@/lib/mining/format";

export const OVERLAYS = { aoi: "Parcel (AOI)", damage: "Pixel damage", duplicate: "Duplicate-test AOI" };
export type Overlay = keyof typeof OVERLAYS;

export interface AgriMapProps {
  /** The area on the map: the open parcel, or the one being drawn, which is what is submitted. */
  aoi: Aoi | null;
  /** The map moves to this area whenever a new object is given. */
  fitTo: { geometry: Geometry } | null;
  duplicateAoi: Aoi | null;
  damage: PixelDamage | NotMeasured | null;
  /** Shows the drawing and editing tools. Only for a new parcel: an open parcel's outline never changes. */
  drawing: boolean;
  /** A new number turns on corner editing, such as for "Edit outline as new parcel". */
  editKey: number;
  /** The user drew, edited or removed the area. */
  onAoiChange: (aoi: Aoi | null) => void;
  basemap: Basemap;
  onBasemap: (basemap: Basemap) => void;
  /** Overlays the user turned off in Layers. */
  hidden: Set<Overlay>;
  /** Opening or closing the results changes the map's width, so the map is refitted if all of the area was in view. */
  resultsShown: boolean;
  /** Explore's area and image, and its drawing tool. Null outside Explore. */
  explore?: { map: ExploreMap; tool: DrawTool; onTool: (tool: DrawTool) => void } | null;
  /** One of an open parcel's saved images, cropped to it, or an index drawn over it. */
  image?: { image: ExploreImage; area: PolygonGeometry } | null;
}

const BEED: { center: [number, number]; zoom: number } = { center: [75.75, 18.975], zoom: 12 };
const DRAW_COLOR = "#3b5bdb";

// The dark edge keeps the white outline visible on the pale Streets map.
const AREA: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": "#ffffff", "fill-opacity": 0.05 } },
  { type: "line", paint: { "line-color": "#1f2937", "line-width": 4.5, "line-opacity": 0.7 } },
  { type: "line", paint: { "line-color": "#ffffff", "line-width": 2.5 } },
];
// Dashes are measured in line widths, not pixels.
const DUPLICATE: ShapeStyle[] = [{ type: "line", paint: { "line-color": "#00e5ff", "line-width": 2, "line-dasharray": [3, 2.5] } }];
/** The fill of unmeasured pixels is invisible, but lets them be hovered over. */
const DAMAGE: ShapeStyle[] = [
  { type: "fill", paint: { "fill-color": ["get", "color"], "fill-opacity": ["case", ["get", "measured"], 0.72, 0], "fill-antialias": false } },
  { type: "line", filter: ["!", ["get", "measured"]], paint: { "line-color": "#fab219", "line-width": 1, "line-dasharray": [2, 2] } },
];

const PADDING = 56;

function utmDefinition(crs: string): string {
  const code = Number(crs.split(":")[1]);
  const south = code > 32700;
  return `+proj=utm +zone=${code - (south ? 32700 : 32600)}${south ? " +south" : ""} +datum=WGS84 +units=m +no_defs`;
}

function damagePixels({ grid }: PixelDamage): FeatureCollection {
  const [a, b, c, d, e, f] = grid.transform;
  const toLonLat = proj4(utmDefinition(grid.crs), "WGS84");
  const corner = (col: number, row: number): Position => toLonLat.forward([a * col + b * row + c, d * col + e * row + f]);
  const features = grid.values_damage_pct.flatMap((values, row) => values.flatMap((value, col): Feature[] => {
    if (value === "OUTSIDE_AOI") return [];
    const measured = typeof value === "number";
    const start = corner(col, row);
    return [{
      type: "Feature",
      properties: {
        measured,
        color: measured ? damageColor(value) : "#fab219",
        label: measured ? `${value.toFixed(1)}% damage` : `NOT MEASURED (${value.split(":")[1] ?? value})`,
      },
      geometry: { type: "Polygon", coordinates: [[start, corner(col + 1, row), corner(col + 1, row + 1), corner(col, row + 1), start]] },
    }];
  }));
  return { type: "FeatureCollection", features };
}

/** The damage grid. Hovering over a pixel shows its value. */
function DamageGrid({ map, damage }: { map: MapLibreMap; damage: PixelDamage }) {
  const data = useMemo(() => damagePixels(damage), [damage]);
  useEffect(() => {
    const layer = layerId("damage");
    const tooltip = new Popup({ closeButton: false, closeOnClick: false, className: "map-tooltip", offset: 10 });
    const onMove = ({ lngLat, features }: MapLayerMouseEvent) => {
      // setText never reads API text as HTML.
      tooltip.setLngLat(lngLat).setText(String(features?.[0]?.properties.label)).addTo(map);
    };
    const onLeave = () => { tooltip.remove(); };
    map.on("mousemove", layer, onMove);
    map.on("mouseleave", layer, onLeave);
    return () => {
      tooltip.remove();
      if (isRemoved(map)) return;
      map.off("mousemove", layer, onMove);
      map.off("mouseleave", layer, onLeave);
    };
  }, [map]);
  return <GeoLayer map={map} id="damage" data={data} styles={DAMAGE} slot="shapes" />;
}

/** Its colours match the grid's (`DAMAGE_BINS`), and the dashed amber key matches unmeasured pixels. */
export function DamageLegend() {
  return (
    <div className="damage-legend" aria-label="Pixel damage legend" role="group">
      <strong>Pixel damage</strong>
      {DAMAGE_BINS.map(([from, to, color]) => (
        <span key={from}><i style={{ background: color }} aria-hidden /> {from}–{Math.min(to, 100)}%</span>
      ))}
      <span><i className="not-measured" aria-hidden /> NOT MEASURED</span>
    </div>
  );
}

function DrawButton({ label, icon: Icon, pressed, disabled, onClick }: {
  label: string; icon: PhosphorIcon; pressed?: boolean; disabled: boolean; onClick: () => void;
}) {
  return (
    <IconButton side="right" label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}
      className={`${MAP_BUTTON} aria-pressed:bg-accent aria-pressed:text-primary`}>
      <Icon aria-hidden />
    </IconButton>
  );
}

export default function AgriMap({
  aoi, fitTo, duplicateAoi, damage, drawing, editKey, onAoiChange, basemap, onBasemap, hidden, resultsShown, explore = null,
  image = null,
}: AgriMapProps) {
  const container = useRef<HTMLDivElement>(null);
  // No labels: their dashed borders could be mistaken for evidence.
  const { map, error } = useMap(container, BEED, basemap, false);

  const [tool, setTool] = useState<DrawTool>("off");
  const [editing, setEditing] = useState(false);
  /** The area while one of its corners is being dragged. */
  const [dragged, setDragged] = useState<Aoi | null>(null);

  // One drawing tool at a time: Draw AOI's, or Explore's (whose buttons are in its sidebar).
  const exploreArea = explore?.map.onArea;
  const exploreTool = explore?.onTool;
  useDrawing(map, drawing ? tool : explore ? explore.tool : "off", DRAW_COLOR, useCallback((shape: Geometry) => {
    if (exploreArea) {
      if (shape.type === "Polygon" && polygonAreaKm2(shape) > 0) exploreArea(shape as Area);
      exploreTool?.("off");
      return;
    }
    if (shape.type === "Polygon") onAoiChange(shape);
    setTool("off");
  }, [onAoiChange, exploreArea, exploreTool]));

  // Leaving Draw mode puts the tools away.
  const [wasDrawing, setWasDrawing] = useState(drawing);
  if (wasDrawing !== drawing) {
    setWasDrawing(drawing);
    setTool("off");
    setEditing(false);
  }
  const [lastEditKey, setLastEditKey] = useState(editKey);
  if (lastEditKey !== editKey) {
    setLastEditKey(editKey);
    setEditing(true);
  }

  const fit = useCallback((geometry: Geometry, duration = 500) => {
    map?.resize();
    map?.fitBounds(geometryBounds(geometry), { padding: PADDING, maxZoom: 16, duration });
  }, [map]);

  useEffect(() => {
    if (fitTo) fit(fitTo.geometry);
  }, [fit, fitTo]);

  // If all of the area could be seen, it's fitted to the new width. Otherwise the user has zoomed in, so nothing moves.
  const latest = useRef(aoi);
  useEffect(() => {
    latest.current = aoi;
  });
  const resultsWere = useRef(resultsShown);
  useEffect(() => {
    if (!map || resultsWere.current === resultsShown) return;
    resultsWere.current = resultsShown;
    const width = map.getCanvas().clientWidth;
    const view = map.getBounds();
    map.resize();
    if (!latest.current || map.getCanvas().clientWidth === width) return;
    const area = geometryBounds(latest.current);
    if (view.contains(area.getSouthWest()) && view.contains(area.getNorthEast())) fit(latest.current, 300);
  }, [map, resultsShown, fit]);

  const draw = (next: DrawTool) => {
    setEditing(false);
    setTool(tool === next ? "off" : next);
  };
  const measured = damage?.status === "MEASURED" ? damage : null;
  const showAoi = aoi && !hidden.has("aoi");

  return (
    <>
      <div ref={container} className="agri-map" role="region"
        aria-label={drawing ? "Field map. Use the drawing tools to mark an area." : "Field map"} />
      <MapError message={error} />
      {map && (
        <>
          {explore && <ExploreLayers map={map} explore={explore.map} />}
          {image && <MapImage map={map} id="parcel-image" image={image.image} area={image.area} visible />}
          {measured && !hidden.has("damage") && <DamageGrid map={map} damage={measured} />}
          {showAoi && <GeoLayer map={map} id="aoi" data={dragged ?? aoi} styles={AREA} slot="areas" />}
          {showAoi && drawing && editing && <AreaHandles map={map} area={aoi} onPreview={setDragged} onChange={onAoiChange} />}
          {duplicateAoi && !hidden.has("duplicate") && (
            <GeoLayer map={map} id="duplicate" data={duplicateAoi} styles={DUPLICATE} slot="areas" />
          )}
        </>
      )}
      {drawing && (
        <div className="draw-tools" role="group" aria-label="Drawing tools">
          <DrawButton label="Draw rectangle" icon={Square} pressed={tool === "rectangle"} disabled={!map} onClick={() => draw("rectangle")} />
          <DrawButton label="Draw polygon" icon={Polygon} pressed={tool === "polygon"} disabled={!map} onClick={() => draw("polygon")} />
          <DrawButton label="Edit area" icon={PencilSimple} pressed={editing} disabled={!map || !showAoi}
            onClick={() => { setTool("off"); setEditing(!editing); }} />
          <DrawButton label="Remove area" icon={Trash} disabled={!map || !showAoi}
            onClick={() => { setTool("off"); setEditing(false); onAoiChange(null); }} />
        </div>
      )}
      {measured && !hidden.has("damage") && <DamageLegend />}
      <MapControls map={map} basemap={basemap} onBasemap={onBasemap} onFit={aoi && (() => fit(aoi, 800))} />
    </>
  );
}
