"use client";

import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect } from "react";

import GeoLayer, { type ShapeStyle } from "@/components/map/GeoLayer";
import { geometryBounds, isRemoved, SLOTS } from "@/lib/map/map";
import type { Area, ExploreImage, MapExtent } from "@/lib/mining/explore";
import { AREA_COLOR, escapeHtml } from "@/lib/mining/layers";

export interface ExploreMap {
  area: Area | null;
  image: ExploreImage | null;
  onArea: (area: Area) => void;
  onView: (view: MapExtent) => void;
}

const SOURCE = '<a href="https://planetarycomputer.microsoft.com/">Microsoft Planetary Computer</a>';
const IMAGE = "explore-image";

const FOOTPRINT: ShapeStyle[] = [{ type: "line", paint: { "line-color": AREA_COLOR, "line-width": 1.5 } }];
const OUTLINE: ShapeStyle[] = [{ type: "line", paint: { "line-color": AREA_COLOR, "line-width": 2.5 } }];
const POINT: ShapeStyle[] = [{
  type: "circle",
  paint: { "circle-radius": 7, "circle-color": AREA_COLOR, "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
}];

function ImageTiles({ map, image }: { map: MapLibreMap; image: ExploreImage }) {
  useEffect(() => {
    map.addSource(IMAGE, {
      type: "raster", tiles: [image.tiles], tileSize: 256, maxzoom: image.max_zoom,
      attribution: `${escapeHtml(image.credit)}, via ${SOURCE}`, // MapLibre shows credits as HTML
      ...(image.geometry && { bounds: geometryBounds(image.geometry).toArray().flat() as [number, number, number, number] }),
    });
    map.addLayer({ id: IMAGE, type: "raster", source: IMAGE }, SLOTS.images);
    return () => {
      if (isRemoved(map)) return;
      map.removeLayer(IMAGE);
      map.removeSource(IMAGE);
    };
  }, [map, image]);
  return null;
}

/** Explore's area, the image being shown and its footprint. Also reports what the map is showing. */
export default function ExploreLayers({ map, explore: { area, image, onView } }: { map: MapLibreMap; explore: ExploreMap }) {
  useEffect(() => {
    const report = () => {
      const b = map.getBounds();
      onView({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth(), zoom: map.getZoom() });
    };
    report();
    map.on("moveend", report);
    return () => {
      map.off("moveend", report);
    };
  }, [map, onView]);

  return (
    <>
      {image && <ImageTiles map={map} image={image} />}
      {image?.geometry && <GeoLayer map={map} id="explore-footprint" data={image.geometry} styles={FOOTPRINT} slot="shapes" />}
      {area && (
        <GeoLayer key={area.type} map={map} id="explore-aoi" data={area} styles={area.type === "Point" ? POINT : OUTLINE} slot="areas" />
      )}
    </>
  );
}
