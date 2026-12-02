import type { LayerSpecification, Map as MapLibreMap, SourceSpecification, StyleSpecification } from "maplibre-gl";

import { isRemoved, SLOTS } from "./map";

export type Basemap = "satellite" | "streets";

const ESRI = "https://server.arcgisonline.com/ArcGIS/rest/services";
const STREETS_STYLE = "https://tiles.openfreemap.org/styles/positron";

/** One tile over central India. Streets has no image tiles, so its preview is a saved picture of the same place. */
export const BASEMAP_PREVIEWS: Record<Basemap, string> = {
  satellite: `${ESRI}/World_Imagery/MapServer/tile/6/28/46`,
  streets: "/basemap-streets.png",
};

/** Esri's World Imagery credit, which must be shown wherever its imagery is. */
export const ESRI_IMAGERY_CREDIT = "Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community";
/** The deepest zoom the map asks Esri for. */
export const ESRI_MAX_ZOOM = 18;
/** One World Imagery tile, in Web Mercator's tile numbering. */
export const esriImageryTile = (z: number, x: number, y: number) => `${ESRI}/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

type Background = Pick<StyleSpecification, "sources" | "layers" | "glyphs" | "sprite">;

const esri = (service: string, attribution?: string): SourceSpecification => ({
  type: "raster", tiles: [`${ESRI}/${service}/MapServer/tile/{z}/{y}/{x}`], tileSize: 256, maxzoom: ESRI_MAX_ZOOM, attribution,
});

const SATELLITE: Background = {
  sources: {
    "esri-imagery": esri("World_Imagery", ESRI_IMAGERY_CREDIT.replace("©", "&copy;")),
    "esri-labels": esri("Reference/World_Boundaries_and_Places"),
  },
  layers: [
    { id: "imagery", type: "raster", source: "esri-imagery" },
    { id: "labels", type: "raster", source: "esri-labels", paint: { "raster-opacity": 0.75 } },
  ],
};

let streets: Promise<Background> | null = null;

/** Downloaded the first time Streets is shown. A failed download is tried again next time. */
function loadStreets(): Promise<Background> {
  streets ??= fetch(STREETS_STYLE)
    .then((response) => {
      if (!response.ok) throw new Error(`OpenFreeMap replied ${response.status}`);
      return response.json() as Promise<Background>;
    })
    .catch((error) => {
      streets = null;
      throw error;
    });
  return streets;
}

const states = new WeakMap<MapLibreMap, { wanted: Basemap; layers: Partial<Record<Basemap, string[]>> }>();

function add(map: MapLibreMap, basemap: Basemap, { sources, layers, glyphs, sprite }: Background): string[] {
  if (glyphs) map.setGlyphs(glyphs);
  if (typeof sprite === "string") map.setSprite(sprite);
  for (const [id, source] of Object.entries(sources)) map.addSource(id, source);
  return layers.filter((layer) => layer.layout?.visibility !== "none").map((layer) => {
    const id = `${basemap}:${layer.id}`;
    map.addLayer({ ...layer, id } as LayerSpecification, SLOTS.basemap);
    return id;
  });
}

/**
 * Puts a background under everything else. Both are added to one style and hidden or shown, because MapLibre's
 * setStyle would also remove the app's own layers. `labels` adds Esri's place names and borders to Satellite.
 */
export async function showBasemap(map: MapLibreMap, basemap: Basemap, labels: boolean): Promise<void> {
  const state = states.get(map) ?? { wanted: basemap, layers: {} };
  states.set(map, state);
  state.wanted = basemap;
  const background = basemap === "streets" ? await loadStreets()
    : { ...SATELLITE, layers: SATELLITE.layers.filter(({ id }) => labels || id !== "labels") };
  if (isRemoved(map) || state.wanted !== basemap) return;
  state.layers[basemap] ??= add(map, basemap, background);
  for (const [name, ids] of Object.entries(state.layers)) {
    for (const id of ids) map.setLayoutProperty(id, "visibility", name === basemap ? "visible" : "none");
  }
}
