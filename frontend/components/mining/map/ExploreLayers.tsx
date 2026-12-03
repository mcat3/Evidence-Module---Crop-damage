"use client";

import type { ImageSource, Map as MapLibreMap } from "maplibre-gl";
import { useCallback, useEffect, useState } from "react";

import GeoLayer, { type ShapeStyle } from "@/components/map/GeoLayer";
import { useLoaded } from "@/components/map/useLoaded";
import { geometryBounds, isRemoved, SLOTS } from "@/lib/map/map";
import { imageKey, type Area, type ExploreImage, type MapExtent } from "@/lib/mining/explore";
import { AREA_COLOR, escapeHtml } from "@/lib/mining/layers";

export interface ExploreMap {
  area: Area | null;
  image: ExploreImage | null;
  onArea: (area: Area) => void;
  onView: (view: MapExtent) => void;
  /** On the timeline: `image` and the ones beside it, which load early. Otherwise null. */
  nearby: ExploreImage[] | null;
  /** Reports the image on the map. On the timeline, the old one stays until the next has loaded. */
  onShown: (key: string) => void;
}

const SOURCE = '<a href="https://planetarycomputer.microsoft.com/">Microsoft Planetary Computer</a>';
const IMAGE = "explore-image";

const FOOTPRINT: ShapeStyle[] = [{ type: "line", paint: { "line-color": AREA_COLOR, "line-width": 1.5 } }];
const OUTLINE: ShapeStyle[] = [{ type: "line", paint: { "line-color": AREA_COLOR, "line-width": 2.5 } }];
const POINT: ShapeStyle[] = [{
  type: "circle",
  paint: { "circle-radius": 7, "circle-color": AREA_COLOR, "circle-stroke-color": "#fff", "circle-stroke-width": 2 },
}];

/** MapLibre shows credits as HTML. */
const credit = (image: ExploreImage) => `${escapeHtml(image.credit)}, via ${SOURCE}`;

function ImageTiles({ map, id, image, visible }: { map: MapLibreMap; id: string; image: ExploreImage; visible: boolean }) {
  useEffect(() => {
    map.addSource(id, {
      type: "raster", tiles: [image.tiles], tileSize: 256, maxzoom: image.max_zoom,
      attribution: credit(image),
      ...(image.geometry && { bounds: geometryBounds(image.geometry).toArray().flat() as [number, number, number, number] }),
    });
    // Tiles for a fully transparent layer still load, but a fade would show the background between two images.
    map.addLayer({
      id, type: "raster", source: id,
      paint: { "raster-opacity-transition": { duration: 0 }, ...(id !== IMAGE && { "raster-fade-duration": 0 }) },
    }, SLOTS.images);
    return () => {
      if (isRemoved(map)) return;
      map.removeLayer(id);
      map.removeSource(id);
    };
  }, [map, id, image]);
  useEffect(() => {
    if (!isRemoved(map)) map.setPaintProperty(id, "raster-opacity", visible ? 1 : 0);
  }, [map, id, image, visible]);
  return null;
}

/** An image cropped to the area. The crop covers the area's bounding box, and is transparent outside its outline. */
function CroppedImage({ map, id, image, url, area, visible }: {
  map: MapLibreMap; id: string; image: ExploreImage; url: string; area: Area; visible: boolean;
}) {
  useEffect(() => {
    const [[west, south], [east, north]] = geometryBounds(area).toArray();
    const coordinates: Parameters<ImageSource["setCoordinates"]>[0] = [[west, north], [east, north], [east, south], [west, south]];
    map.addSource(id, { type: "image", url, coordinates });
    map.addLayer({
      id, type: "raster", source: id, paint: { "raster-fade-duration": 0, "raster-opacity-transition": { duration: 0 } },
    }, SLOTS.images);
    // Image sources can't carry a credit, and credits only show for sources in use. This one is in use, but empty.
    const creditId = `${id}-credit`;
    map.addSource(creditId, { type: "geojson", data: { type: "FeatureCollection", features: [] }, attribution: credit(image) });
    map.addLayer({ id: creditId, type: "circle", source: creditId }, SLOTS.images);
    return () => {
      if (isRemoved(map)) return;
      for (const each of [creditId, id]) {
        map.removeLayer(each);
        map.removeSource(each);
      }
    };
  }, [map, id, image, url, area]);
  useEffect(() => {
    if (!isRemoved(map)) map.setPaintProperty(id, "raster-opacity", visible ? 1 : 0);
  }, [map, id, image, url, area, visible]);
  return null;
}

/** The image's crop if it has one, otherwise its full tiles. */
export function MapImage({ area, ...props }: { map: MapLibreMap; id: string; image: ExploreImage; area: Area | null; visible: boolean }) {
  return area && props.image.cropUrl
    ? <CroppedImage {...props} area={area} url={props.image.cropUrl} /> : <ImageTiles {...props} />;
}

/** Where a full image ends. A crop ends at the AOI's outline, which is already shown. */
const showFootprint = (image: ExploreImage | null) => (image?.cropUrl ? null : image?.geometry);

const frameId = (image: ExploreImage) => `${IMAGE}-${imageKey(image)}`;

/** The timeline's images. The last one to load stays on the map until the chosen one is ready. */
function TimelineImages({ map, area, image, nearby, onShown }: {
  map: MapLibreMap; area: Area | null; image: ExploreImage; nearby: ExploreImage[]; onShown: (key: string) => void;
}) {
  const [shown, setShown] = useState<ExploreImage | null>(null);
  useLoaded(map, frameId(image), useCallback(() => {
    setShown(image);
    onShown(imageKey(image));
  }, [image, onShown]));
  const footprint = showFootprint(shown);
  const mounted = new Map([...(shown ? [shown] : []), image, ...nearby].map((each) => [frameId(each), each]));
  return (
    <>
      {[...mounted].map(([id, each]) => (
        <MapImage key={id} map={map} id={id} area={area} image={each} visible={!!shown && id === frameId(shown)} />
      ))}
      {footprint && <GeoLayer map={map} id="explore-footprint" data={footprint} styles={FOOTPRINT} slot="shapes" />}
    </>
  );
}

/** Explore's area, the image being shown and its footprint. Also reports what the map is showing. */
export default function ExploreLayers({ map, explore: { area, image, onView, nearby, onShown } }: { map: MapLibreMap; explore: ExploreMap }) {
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

  const footprint = showFootprint(image);
  return (
    <>
      {image && nearby && <TimelineImages map={map} area={area} image={image} nearby={nearby} onShown={onShown} />}
      {image && !nearby && <MapImage map={map} id={IMAGE} area={area} image={image} visible />}
      {!nearby && footprint && <GeoLayer map={map} id="explore-footprint" data={footprint} styles={FOOTPRINT} slot="shapes" />}
      {area && (
        <GeoLayer key={area.type} map={map} id="explore-aoi" data={area} styles={area.type === "Point" ? POINT : OUTLINE} slot="areas" />
      )}
    </>
  );
}
