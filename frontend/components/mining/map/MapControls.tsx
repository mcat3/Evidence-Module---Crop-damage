"use client";

import { Map as MapIcon, Minus, Plus, Scan } from "lucide-react";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { useEffect, useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BASEMAP_PREVIEWS, type Basemap } from "@/lib/map/basemaps";
import IconButton from "../IconButton";

/** Keeps the map from showing through a disabled button. */
const BUTTON = "map-button size-8 [&_svg:not([class*='size-'])]:size-(--icon-lg) text-foreground disabled:text-muted-foreground disabled:opacity-100";

const LABELS: Record<Basemap, string> = { streets: "Streets", satellite: "Satellite" };

function Readout({ map }: { map: MapLibreMap }) {
  const [text, setText] = useState("");
  useEffect(() => {
    const onMove = ({ lngLat }: MapMouseEvent) => {
      const { lat, lng } = lngLat.wrap();
      setText(`${Math.abs(lat).toFixed(5)}°${lat < 0 ? "S" : "N"}, ${Math.abs(lng).toFixed(5)}°${lng < 0 ? "W" : "E"}`);
    };
    map.on("mousemove", onMove);
    return () => {
      map.off("mousemove", onMove);
    };
  }, [map]);
  return text ? <div className="map-readout tabular-nums" data-testid="coordinates">{text}</div> : null;
}

/** Map shortcuts. They sit beside the map element, so clicking them never draws on or moves the map. */
export default function MapControls({ map, basemap, onBasemap, onFit }: {
  map: MapLibreMap | null; basemap: Basemap; onBasemap: (b: Basemap) => void; onFit: (() => void) | null;
}) {
  const zoomBy = (change: number) => map?.zoomTo(map.getZoom() + change, { duration: 250 });
  return (
    <>
      <div className="map-controls" role="group" aria-label="Map controls">
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="map-button" aria-label="Background map" title="Background map"><MapIcon aria-hidden /></button>
          </PopoverTrigger>
          <PopoverContent side="left" align="start" sideOffset={8} className="flex w-auto gap-2 rounded-md p-2">
            {(Object.keys(LABELS) as Basemap[]).map((id) => (
              // Styled here because the popover opens outside .mining-app.
              <button key={id} type="button" aria-pressed={basemap === id} onClick={() => onBasemap(id)}
                className="relative w-30 overflow-hidden rounded-sm border text-left aria-pressed:border-primary aria-pressed:ring-1 aria-pressed:ring-primary">
                {/* eslint-disable-next-line @next/next/no-img-element -- a small preview */}
                <img src={BASEMAP_PREVIEWS[id]} alt="" className="h-18 w-full object-cover" />
                <span className="absolute inset-x-0 bottom-0 bg-background/85 px-2 py-0.5 text-[11px] font-medium">{LABELS[id]}</span>
              </button>
            ))}
          </PopoverContent>
        </Popover>
        <IconButton side="left" className={BUTTON} label="Zoom to area" disabled={!map || !onFit} onClick={() => onFit?.()}>
          <Scan aria-hidden />
        </IconButton>
        <IconButton side="left" className={BUTTON} label="Zoom in" disabled={!map} onClick={() => zoomBy(0.5)}>
          <Plus aria-hidden />
        </IconButton>
        <IconButton side="left" className={BUTTON} label="Zoom out" disabled={!map} onClick={() => zoomBy(-0.5)}>
          <Minus aria-hidden />
        </IconButton>
      </div>
      {map && <Readout map={map} />}
    </>
  );
}
