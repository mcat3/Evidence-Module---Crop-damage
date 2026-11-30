"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";

import { isRemoved } from "@/lib/map/map";

/**
 * Calls `onLoaded` once everything a source needs for this view has arrived. Tiles that fail also count, so a broken
 * image can't stop Play forever. The source must be added by this component's children, or by one above them.
 */
export function useLoaded(map: MapLibreMap | null, source: string | null, onLoaded: (source: string) => void) {
  useEffect(() => {
    if (!map || !source) return;
    let done = false;
    const check = () => {
      if (done || isRemoved(map) || !map.getSource(source) || !map.isSourceLoaded(source)) return;
      done = true;
      onLoaded(source);
    };
    const events = ["sourcedata", "idle", "error"] as const;
    for (const event of events) map.on(event, check);
    check();
    return () => {
      for (const event of events) map.off(event, check);
    };
  }, [map, source, onLoaded]);
}
