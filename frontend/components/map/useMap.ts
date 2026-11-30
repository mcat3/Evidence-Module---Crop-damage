"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import { ScaleControl, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState, type RefObject } from "react";

import { showBasemap, type Basemap } from "@/lib/map/basemaps";
import { createMap, removeMap } from "@/lib/map/map";

const NO_WEBGL = "The map can't be shown because WebGL isn't available. Turn on hardware acceleration in your browser, or try another browser.";
const NO_STREETS = "The Streets map couldn't be loaded. Choose Satellite, or try Streets again later.";

/** Shows a background on a map. Returns a message if it can't be loaded. */
export function useBasemap(map: MapLibreMap | null, basemap: Basemap, labels = true): string | null {
  const [failed, setFailed] = useState<Basemap | null>(null);
  useEffect(() => {
    if (!map) return;
    let current = true;
    setFailed(null);
    showBasemap(map, basemap, labels).catch((error) => {
      console.error("Background map failed", error);
      if (current) setFailed(basemap);
    });
    return () => {
      current = false;
    };
  }, [map, basemap, labels]);
  return failed === basemap ? NO_STREETS : null;
}

/** Creates the page's map. It is null until layers can be added to it. `view` is only used at the start. */
export function useMap(
  container: RefObject<HTMLElement | null>, view: { center: [number, number]; zoom: number }, basemap: Basemap, labels = true,
) {
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [error, setError] = useState<string | null>(null);
  const start = useRef(view);

  useEffect(() => {
    let next: MapLibreMap;
    try {
      next = createMap(container.current!, start.current);
    } catch (e) {
      console.error("Map failed", e);
      setError(NO_WEBGL);
      return;
    }
    setError(null);
    next.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
    next.once("style.load", () => setMap(next));
    return () => {
      setMap(null);
      removeMap(next);
    };
  }, [container]);

  const basemapError = useBasemap(map, basemap, labels);
  return { map, error: error ?? basemapError };
}
