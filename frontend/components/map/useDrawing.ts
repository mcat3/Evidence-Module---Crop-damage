"use client";

import type { Geometry } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import {
  TerraDraw, TerraDrawCircleMode, TerraDrawPointMode, TerraDrawPolygonMode, TerraDrawRectangleMode,
} from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";

import { isRemoved } from "@/lib/map/map";

/** Circles become polygons. */
export type DrawTool = "off" | "rectangle" | "polygon" | "circle" | "point";
type Shape = Exclude<DrawTool, "off">;
type Colour = `#${string}`;

function createMode(tool: Shape, color: Colour) {
  const styles = { fillColor: color, fillOpacity: 0.12, outlineColor: color, outlineWidth: 2.5 };
  switch (tool) {
    case "rectangle": return new TerraDrawRectangleMode({ styles });
    case "circle": return new TerraDrawCircleMode({ styles, segments: 64 });
    case "polygon": return new TerraDrawPolygonMode({ styles: { ...styles, closingPointColor: color } });
    case "point": return new TerraDrawPointMode({ styles: { pointColor: color } });
  }
}

/**
 * Draws one new shape, passes it to `onFinish` and forgets it. Returns the shape while it is being drawn.
 * AreaHandles does the editing, because Terra Draw rejects shapes with holes or very precise coordinates.
 */
export function useDrawing(map: MapLibreMap | null, tool: DrawTool, color: Colour, onFinish: (shape: Geometry) => void) {
  const [sketch, setSketch] = useState<Geometry | null>(null);
  const finish = useRef(onFinish);
  useEffect(() => {
    finish.current = onFinish;
  }, [onFinish]);

  useEffect(() => {
    if (!map || tool === "off") return;
    const draw = new TerraDraw({ adapter: new TerraDrawMapLibreGLAdapter({ map }), modes: [createMode(tool, color)] });
    draw.start();
    draw.setMode(tool);
    draw.on("change", () => {
      setSketch(draw.getSnapshot().find(({ geometry }) => geometry.type === "Polygon")?.geometry ?? null);
    });
    draw.on("finish", (id) => {
      const shape = draw.getSnapshotFeature(id);
      if (shape) finish.current(shape.geometry);
    });
    return () => {
      setSketch(null);
      if (!isRemoved(map)) draw.stop();
    };
  }, [map, tool, color]);
  return sketch;
}
