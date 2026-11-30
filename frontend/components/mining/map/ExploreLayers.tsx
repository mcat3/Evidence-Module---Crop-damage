"use client";

import type { Geometry } from "geojson";
import L from "@/lib/leaflet-global";
import { useEffect, useMemo } from "react";
import { CircleMarker, Polygon, TileLayer, useMap } from "react-leaflet";

import type { Area, ExploreImage, MapExtent } from "@/lib/mining/explore";

export interface ExploreMap {
  area: Area | null;
  image: ExploreImage | null;
  onArea: (area: Area) => void;
  onView: (view: MapExtent) => void;
}

const SOURCE = '<a href="https://planetarycomputer.microsoft.com/">Microsoft Planetary Computer</a>';

/** An outline that never blocks clicks on the map. Leaflet only reads `className` when it creates the shape. */
function Outline({ geometry, options, className }: { geometry: Geometry; options: L.PathOptions; className: string }) {
  const positions = useMemo(() => {
    if (geometry.type === "Polygon") return L.GeoJSON.coordsToLatLngs(geometry.coordinates, 1) as L.LatLng[][];
    if (geometry.type === "MultiPolygon") return L.GeoJSON.coordsToLatLngs(geometry.coordinates, 2) as L.LatLng[][][];
    return null;
  }, [geometry]);
  return positions && <Polygon positions={positions} pathOptions={options} className={className} interactive={false} />;
}

/** Explore's area, the image being shown and its footprint. Also reports what the map is showing. */
export default function ExploreLayers({ explore: { area, image, onView }, color }: { explore: ExploreMap; color: string }) {
  const map = useMap();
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

  const bounds = useMemo(() => (image?.geometry ? L.geoJSON(image.geometry).getBounds() : undefined), [image]);
  return (
    <>
      {image && (
        <TileLayer key={image.tiles} url={image.tiles} bounds={bounds} maxNativeZoom={image.max_zoom} maxZoom={19} zIndex={5}
          attribution={`${image.credit}, via ${SOURCE}`} className="explore-image" />
      )}
      {image?.geometry && <Outline geometry={image.geometry} options={{ color, weight: 1.5, fill: false }} className="explore-footprint" />}
      {area?.type === "Point" && (
        <CircleMarker center={[area.coordinates[1], area.coordinates[0]]} radius={7} interactive={false} className="explore-aoi"
          pathOptions={{ color: "#fff", weight: 2, fillColor: color, fillOpacity: 1 }} />
      )}
      {area?.type === "Polygon" && <Outline geometry={area} options={{ color, weight: 2.5, fill: false }} className="explore-aoi" />}
    </>
  );
}
