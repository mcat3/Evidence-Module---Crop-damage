

import { Circle, DownloadSimple, FloppyDisk, type Icon as PhosphorIcon, Info, MapPin, Polygon, Rectangle, Trash } from "@phosphor-icons/react";
import { areaGeoJSON, saveFile } from "@/lib/mining/explore";
import IconButton from "@/components/workspace/IconButton";
import type { DrawTool } from "../map/MapView";
import type { Explore } from "./useExplore";

export const EXPLORE_TOOLS: { id: Exclude<DrawTool, "off">; label: string; Icon: PhosphorIcon; hint: string }[] = [
  { id: "rectangle", label: "Rectangle", Icon: Rectangle, hint: "Click one corner on the map, then click the opposite corner." },
  { id: "circle", label: "Circle", Icon: Circle, hint: "Click the centre on the map, then click where the edge should be." },
  { id: "point", label: "Point", Icon: MapPin, hint: "Click a place on the map." },
  { id: "polygon", label: "Polygon", Icon: Polygon, hint: "Click to add corners. Click the first corner to finish." },
];

/** What you can do with the current area. */
export default function AreaActions({ explore }: { explore: Explore }) {
  const { area, saved, selected, setDialog, discard } = explore;
  if (!area) return null;
  const actions: { label: string; Icon: PhosphorIcon; onClick: () => void; disabled?: boolean }[] = [
    { label: "Info", Icon: Info, onClick: () => setDialog({ kind: "area" }) },
    {
      label: "Download", Icon: DownloadSimple,
      onClick: () => saveFile(new Blob([areaGeoJSON(area, saved?.name)], { type: "application/geo+json" }), "aoi.geojson"),
    },
    { label: "Discard", Icon: Trash, onClick: discard },
    { label: "Save", Icon: FloppyDisk, onClick: () => setDialog({ kind: "save" }), disabled: selected.length === 0 },
  ];
  return (
    <>
      {actions.map(({ label, Icon, ...rest }) => (
        <IconButton key={label} label={label} {...rest}><Icon aria-hidden /></IconButton>
      ))}
    </>
  );
}
