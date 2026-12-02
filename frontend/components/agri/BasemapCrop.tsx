"use client";

import type { Position } from "geojson";
import { useId } from "react";

import type { Aoi } from "@/lib/agri/api";
import { ESRI_IMAGERY_CREDIT, ESRI_MAX_ZOOM, esriImageryTile } from "@/lib/map/basemaps";

const TILE = 256;

/** Web Mercator, in pixels at zoom 0. */
function project([lon, lat]: Position): [number, number] {
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [((lon + 180) / 360) * TILE, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * TILE];
}

/**
 * The parcel cut out of the Satellite basemap, for showing it, never as evidence (the user's choice, 2026-12-03).
 * It's drawn live from Esri's own tiles, clipped to the outline in SVG, so nothing is saved or put in the sealed
 * package. Esri's imagery has no date and isn't what the assessment measured, so wherever it's big enough to read, it
 * says so, with Esri's credit.
 */
export default function BasemapCrop({ aoi, width, height, padding = 8, caption = false }: {
  aoi: Aoi; width: number; height: number; padding?: number;
  /** Adds the credit and "date unknown, not evidence" under the picture. */
  caption?: boolean;
}) {
  const clip = useId().replaceAll(":", "");
  const polygons = aoi.type === "Polygon" ? [aoi.coordinates] : aoi.coordinates;
  const world = polygons.map((polygon) => polygon.map((ring) => ring.map(project)));
  const points = world.flat(2);
  const [minX, maxX] = [Math.min(...points.map(([x]) => x)), Math.max(...points.map(([x]) => x))];
  const [minY, maxY] = [Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([, y]) => y))];
  // The parcel fills the frame at any size: tiles come from the next zoom up and are drawn a little smaller, so they're
  // never enlarged (which would blur them).
  const fit = Math.min((width - 2 * padding) / (maxX - minX || 1e-9), (height - 2 * padding) / (maxY - minY || 1e-9));
  const zoom = Math.max(0, Math.min(ESRI_MAX_ZOOM, Math.ceil(Math.log2(fit))));
  const scale = fit;
  const count = 2 ** zoom; // tiles across the world at this zoom
  const size = (TILE * scale) / count; // a tile's size on screen
  const [cx, cy] = [((minX + maxX) / 2) * scale, ((minY + maxY) / 2) * scale];
  const [left, top] = [cx - width / 2, cy - height / 2];
  const tiles: { x: number; y: number }[] = [];
  for (let x = Math.floor(left / size); x <= Math.floor((left + width) / size); x++) {
    for (let y = Math.max(0, Math.floor(top / size)); y <= Math.min(count - 1, Math.floor((top + height) / size)); y++) {
      tiles.push({ x, y });
    }
  }
  const path = world.map((polygon) => polygon.map((ring) => ring.map(([x, y], i) =>
    `${i ? "L" : "M"}${(x * scale - left).toFixed(1)},${(y * scale - top).toFixed(1)}`).join("") + "Z").join("")).join("");
  const wrap = (x: number) => ((x % count) + count) % count;

  const picture = (
    <svg className="basemap-crop" viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label="The parcel on the Satellite basemap (Esri, date unknown, not evidence)">
      <title>{`Satellite basemap, date unknown, not evidence. ${ESRI_IMAGERY_CREDIT}`}</title>
      <defs>
        <clipPath id={clip}><path d={path} clipRule="evenodd" /></clipPath>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {tiles.map(({ x, y }) => (
          <image key={`${x}/${y}`} href={esriImageryTile(zoom, wrap(x), y)} x={x * size - left} y={y * size - top}
            width={size + 0.5} height={size + 0.5} preserveAspectRatio="none" />
        ))}
      </g>
      <path className="basemap-crop-outline" d={path} fillRule="evenodd" />
    </svg>
  );
  if (!caption) return picture;
  return (
    <figure className="basemap-crop-figure">
      {picture}
      <figcaption>
        <span>Satellite basemap · date unknown · not evidence</span>
        <span>{ESRI_IMAGERY_CREDIT}</span>
      </figcaption>
    </figure>
  );
}
