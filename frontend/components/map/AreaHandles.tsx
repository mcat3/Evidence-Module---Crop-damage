"use client";

import type { Position } from "geojson";
import { Marker, type Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { crossesItself, insertCorner, moveCorner, removeCorner, ringsOf, type EditableArea } from "@/lib/map/edit";

/** Above this, the handles that add corners are left out to keep the map fast. */
const MAX_MIDPOINTS = 300;

/**
 * Handles for changing an area. Drag a corner to move it, drag the small handle between two corners to add one, or
 * right-click a corner to remove it. Changes that would make the outline cross itself are undone.
 * `onPreview` gets the area during a drag, then null.
 */
export default function AreaHandles<T extends EditableArea>({ map, area, onPreview, onChange }: {
  map: MapLibreMap; area: T; onPreview: (area: T | null) => void; onChange: (area: T) => void;
}) {
  const callbacks = useRef({ onPreview, onChange });
  useEffect(() => {
    callbacks.current = { onPreview, onChange };
  }, [onPreview, onChange]);

  useEffect(() => {
    const markers: Marker[] = [];
    const apply = (next: EditableArea | null, ring: number, corner: number) => {
      if (!next || crossesItself(next, ring, corner)) return false;
      callbacks.current.onChange(next as T);
      return true;
    };

    const addHandle = (className: string, start: Position, ring: number, corner: number, edit: (to: Position) => EditableArea) => {
      const element = document.createElement("div");
      element.className = className;
      const marker = new Marker({ element, draggable: true }).setLngLat([start[0], start[1]]).addTo(map);
      const edited = () => {
        const { lng, lat } = marker.getLngLat();
        // When the world repeats, MapLibre can move a marker to another copy of it.
        return edit([lng - 360 * Math.round((lng - start[0]) / 360), lat]);
      };
      marker.on("drag", () => callbacks.current.onPreview(edited() as T));
      marker.on("dragend", () => {
        if (!apply(edited(), ring, corner)) marker.setLngLat([start[0], start[1]]);
        callbacks.current.onPreview(null);
      });
      markers.push(marker);
      return element;
    };

    const rings = ringsOf(area);
    const midpoints = rings.reduce((total, ring) => total + ring.length - 1, 0) <= MAX_MIDPOINTS;
    rings.forEach((closed, ring) => {
      for (let i = 0; i < closed.length - 1; i++) {
        const [a, b] = [closed[i], closed[i + 1]];
        if (midpoints) {
          addHandle("area-midpoint", [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ring, i + 1, (to) => insertCorner(area, ring, i + 1, to));
        }
        addHandle("area-corner", a, ring, i, (to) => moveCorner(area, ring, i, to)).addEventListener("contextmenu", (event) => {
          event.preventDefault();
          apply(removeCorner(area, ring, i), ring, i);
        });
      }
    });
    return () => {
      markers.forEach((marker) => marker.remove());
      callbacks.current.onPreview(null);
    };
  }, [map, area]);
  return null;
}
