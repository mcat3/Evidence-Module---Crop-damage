"use client";

import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import L from "@/lib/leaflet-global";
import "@geoman-io/leaflet-geoman-free";

import proj4 from "proj4";
import { useEffect, useRef, useState } from "react";

import type { Aoi, NotMeasured, PixelDamage } from "@/lib/agri/api";
import { DAMAGE_BINS, damageColor } from "@/lib/agri/format";

export interface AgriMapProps {
  /** An area loaded from a demo or job. A new object replaces whatever is on the map and zooms to it. */
  loadedAoi: { geometry: Aoi } | null;
  duplicateAoi: Aoi | null;
  damage: PixelDamage | NotMeasured | null;
  /** The user drew, edited or removed the area. */
  onAoiChange: (aoi: Aoi | null) => void;
}

interface Layers {
  map: L.Map;
  aoi: L.FeatureGroup;
  damage: L.FeatureGroup;
  duplicate: L.FeatureGroup;
}

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

function utmDefinition(crs: string): string {
  const code = Number(crs.split(":")[1]);
  const south = code > 32700;
  return `+proj=utm +zone=${code - (south ? 32700 : 32600)}${south ? " +south" : ""} +datum=WGS84 +units=m +no_defs`;
}

/** Leaflet inserts tooltip strings as HTML, so pass API text as a DOM text node instead. */
function textNode(text: string): HTMLElement {
  const span = document.createElement("span");
  span.textContent = text;
  return span;
}

function drawDamage(group: L.FeatureGroup, { grid }: PixelDamage) {
  const [a, b, c, d, e, f] = grid.transform;
  const toLonLat = proj4(utmDefinition(grid.crs), "WGS84");
  const corner = (col: number, row: number): L.LatLngTuple => {
    const [lon, lat] = toLonLat.forward([a * col + b * row + c, d * col + e * row + f]);
    return [lat, lon];
  };
  grid.values_damage_pct.forEach((values, row) => values.forEach((value, col) => {
    if (value === "OUTSIDE_AOI") return;
    const measured = typeof value === "number";
    L.polygon([corner(col, row), corner(col + 1, row), corner(col + 1, row + 1), corner(col, row + 1)], {
      pmIgnore: true,
      ...(measured
        ? { stroke: false, fillColor: damageColor(value), fillOpacity: 0.72 }
        : { color: "#fab219", weight: 1, dashArray: "2 2", fillOpacity: 0 }),
    }).bindTooltip(
      textNode(measured ? `${value.toFixed(1)}% damage` : `NOT MEASURED (${value.split(":")[1] ?? value})`),
      { sticky: true },
    ).addTo(group);
  }));
}

function DamageLegend() {
  return (
    <div className="damage-legend material">
      <strong>Pixel damage</strong>
      {DAMAGE_BINS.map(([from, to, color]) => (
        <span key={from}><i style={{ background: color }} aria-hidden /> {from}–{Math.min(to, 100)}%</span>
      ))}
      <span><i className="not-measured" aria-hidden /> NOT MEASURED</span>
    </div>
  );
}

export default function AgriMap({ loadedAoi, duplicateAoi, damage, onAoiChange }: AgriMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const [layers, setLayers] = useState<Layers | null>(null);
  const onChange = useRef(onAoiChange);
  useEffect(() => {
    onChange.current = onAoiChange;
  }, [onAoiChange]);

  useEffect(() => {
    const map = L.map(container.current!, { zoomControl: true }).setView([18.975, 75.75], 13);
    const imagery = L.tileLayer(ESRI, {
      maxZoom: 19, attribution: "Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    }).addTo(map);
    const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap contributors",
    });
    const group = () => L.featureGroup().addTo(map);
    const next: Layers = { map, damage: group(), aoi: group(), duplicate: group() };
    L.control.layers({ "Esri World Imagery": imagery, OpenStreetMap: streets }, {
      "Parcel (AOI)": next.aoi, "Pixel damage": next.damage, "Duplicate-test AOI": next.duplicate,
    }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    map.pm.addControls({
      position: "topleft", drawMarker: false, drawCircleMarker: false, drawPolyline: false, drawCircle: false,
      drawText: false, cutPolygon: false, rotateMode: false, dragMode: false,
      drawPolygon: true, drawRectangle: true, editMode: true, removalMode: true,
    });
    map.pm.setGlobalOptions({ pathOptions: { color: "#ffffff", weight: 2, fillOpacity: 0.05 } });
    map.on("pm:create", ({ layer }) => {
      next.aoi.clearLayers();
      next.aoi.addLayer(layer);
      const report = () => onChange.current((layer as L.Polygon).toGeoJSON().geometry as Aoi);
      layer.on("pm:edit", report);
      report();
    });
    map.on("pm:remove", ({ layer }) => {
      next.aoi.removeLayer(layer);
      if (next.aoi.getLayers().length === 0) onChange.current(null);
    });
    setLayers(next);
    // The page layout can still change size after the map is created.
    const resize = new ResizeObserver(() => map.invalidateSize());
    resize.observe(container.current!);
    return () => {
      resize.disconnect();
      map.remove();
      setLayers(null);
    };
  }, []);

  useEffect(() => {
    if (!layers || !loadedAoi) return;
    layers.aoi.clearLayers();
    L.geoJSON(loadedAoi.geometry, { style: { color: "#ffffff", weight: 2.5, fillOpacity: 0.04 } }).eachLayer((layer) => {
      layers.aoi.addLayer(layer);
      // Report edits to loaded areas too, so the shape on the map is always the one submitted.
      layer.on("pm:edit", () => onChange.current((layer as L.Polygon).toGeoJSON().geometry as Aoi));
    });
    layers.map.fitBounds(layers.aoi.getBounds(), { padding: [60, 60], maxZoom: 17 });
  }, [layers, loadedAoi]);

  useEffect(() => {
    if (!layers) return;
    layers.damage.clearLayers();
    if (damage?.status === "MEASURED") {
      drawDamage(layers.damage, damage);
      layers.aoi.bringToFront();
    }
  }, [layers, damage]);

  useEffect(() => {
    if (!layers) return;
    layers.duplicate.clearLayers();
    if (duplicateAoi) {
      L.geoJSON(duplicateAoi, {
        interactive: false, pmIgnore: true, style: { color: "#00e5ff", weight: 2, dashArray: "6 5", fillOpacity: 0 },
      }).eachLayer((layer) => layers.duplicate.addLayer(layer));
    }
  }, [layers, duplicateAoi]);

  return (
    <div className="agri-map-frame">
      <div ref={container} className="agri-map" role="region" aria-label="Field map. Use the drawing tools to mark an area." />
      {damage?.status === "MEASURED" && <DamageLegend />}
    </div>
  );
}
