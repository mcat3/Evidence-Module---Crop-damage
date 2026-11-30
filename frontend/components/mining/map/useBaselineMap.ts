"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";

import { useBasemap } from "@/components/map/useMap";
import type { Basemap } from "@/lib/map/basemaps";
import { createMap, removeMap } from "@/lib/map/map";

const FAILED = "The baseline side of the comparison can't be shown. Choose Single date in Layers instead.";

/**
 * A second map for the left of the swipe. MapLibre draws all its layers on one canvas, so one map can't show a
 * different date on each side. This one covers the main map, follows it, is cut off at the divider and ignores the
 * pointer. Its solid background (in mining.css) stops target images from showing on the baseline side.
 */
export function useBaselineMap(main: MapLibreMap | null, enabled: boolean, ratio: number, basemap: Basemap) {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [failed, setFailed] = useState(false);
  const element = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!main || !enabled) return;
    const container = document.createElement("div");
    container.className = "tp-baseline";
    main.getCanvas().after(container); // above the main map's canvas, but below its labels and handles
    element.current = container;
    const view = () => ({ center: main.getCenter(), zoom: main.getZoom() });

    let next: MapLibreMap | null = null;
    const follow = () => {
      next?.jumpTo(view());
      next?.redraw(); // now, not in the next frame, so the two sides never drift apart
    };
    const resize = () => {
      next?.resize();
      follow();
    };
    try {
      next = createMap(container, { ...view(), interactive: false, attributionControl: false });
      const created = next;
      created.once("style.load", () => setMap(created));
      main.on("move", follow);
      main.on("resize", resize);
    } catch (error) {
      console.error("Baseline map failed", error);
      setFailed(true);
    }
    return () => {
      main.off("move", follow);
      main.off("resize", resize);
      setMap(null);
      setFailed(false);
      if (next) removeMap(next);
      container.remove();
      element.current = null;
    };
  }, [main, enabled]);

  useEffect(() => {
    if (element.current) element.current.style.clipPath = `inset(0 ${(1 - ratio) * 100}% 0 0)`;
  }, [main, enabled, ratio]);

  useBasemap(map, basemap); // the main map reports any problem with the background
  return { map, error: failed ? FAILED : null };
}
