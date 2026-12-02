export type RasterLayer = "rgb" | "false_color" | "ndvi" | "landcover" | "none";
export type VectorLayer = "landcover_polygons" | "mineral_tags" | "new_stockpiles" | "low_confidence" | "aoi";
export type Role = "baseline" | "target";

export const RASTER_LAYERS: { id: RasterLayer; label: string; hint: string }[] = [
  { id: "rgb", label: "True-color RGB", hint: "B04 · B03 · B02" },
  { id: "false_color", label: "False-color SWIR", hint: "B11 · B08 · B04" },
  { id: "ndvi", label: "NDVI heatmap", hint: "(NIR − Red) / (NIR + Red)" },
  { id: "landcover", label: "ML classification raster", hint: "Random Forest, 10 m" },
];

export const VECTOR_LAYERS: { id: VectorLayer; label: string; hint: string }[] = [
  { id: "landcover_polygons", label: "ML land classification polygons", hint: "Swipes with the comparison" },
  { id: "mineral_tags", label: "Hyperspectral mineral tags", hint: "SAM, target date" },
  { id: "new_stockpiles", label: "New stockpiles", hint: "Absent in baseline" },
  { id: "low_confidence", label: "Low-confidence zones", hint: "Model certainty < 70%" },
  { id: "aoi", label: "AOI boundary", hint: "" },
];

/**
 * Each mineral is drawn in the colour of the real ore (the user's request, 2026-12-02): anthracite grey, rust
 * red-brown hematite, white kaolin clay and buff sandstone. They're drawn over the land classes, so their shades were
 * picked to stay apart from those too: the closest pair (Sandstone and Overburden) is ΔE 18.7 for normal vision and
 * ≥ 15.8 for each colour-blindness type. Check again before changing one; ΔE under 10 is hard to tell apart.
 */
export const MINERAL_COLORS: Record<string, string> = {
  Coal: "#474b54",
  "Hematite / Iron Ore": "#7a2a12",
  "Kaolinite / Clay Tailings": "#f4efe2",
  "Sandstone / Shale Overburden": "#d8c08a",
};
export const mineralColor = (name: string) => MINERAL_COLORS[name] ?? "#8a8a85";
/** Coal's grey would vanish on dark imagery, so its outline on the map is lighter. Other minerals use their own colour. */
export const mineralOutline = (name: string) => (name === "Coal" ? "#a9aeb8" : mineralColor(name));

export const AREA_COLOR = "#3b5bdb";

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
