import { Circle, Download, Info, MapPin, Pentagon, RectangleHorizontal, Save, Trash2, type LucideIcon } from "lucide-react";

import { Button } from "@/components/common";
import { areaGeoJSON, saveFile } from "@/lib/mining/explore";
import IconButton from "../IconButton";
import type { DrawTool } from "../map/MapView";
import type { Explore } from "./useExplore";

export const EXPLORE_TOOLS: { id: Exclude<DrawTool, "off">; label: string; Icon: LucideIcon; hint: string }[] = [
  { id: "rectangle", label: "Rectangle", Icon: RectangleHorizontal, hint: "Click one corner on the map, then click the opposite corner." },
  { id: "circle", label: "Circle", Icon: Circle, hint: "Click the centre on the map, then click where the edge should be." },
  { id: "point", label: "Point", Icon: MapPin, hint: "Click a place on the map." },
  { id: "polygon", label: "Polygon", Icon: Pentagon, hint: "Click to add corners. Click the first corner to finish." },
];

/** What you can do with the current area. The top bar shows labels, except on phones; the sidebar shows icons only. */
export default function AreaActions({ explore, labelled }: { explore: Explore; labelled?: boolean }) {
  const { area, saved, selected, setDialog, discard } = explore;
  if (!area) return null;
  const actions: { label: string; Icon: LucideIcon; onClick: () => void; disabled?: boolean }[] = [
    { label: "Info", Icon: Info, onClick: () => setDialog({ kind: "area" }) },
    {
      label: "Download", Icon: Download,
      onClick: () => saveFile(new Blob([areaGeoJSON(area, saved?.name)], { type: "application/geo+json" }), "aoi.geojson"),
    },
    { label: "Discard", Icon: Trash2, onClick: discard },
    { label: "Save", Icon: Save, onClick: () => setDialog({ kind: "save" }), disabled: selected.length === 0 },
  ];
  return (
    <>
      {actions.map(({ label, Icon, ...rest }) => (labelled ? (
        <Button key={label} size="sm" variant={label === "Save" ? "default" : "outline"} icon={<Icon aria-hidden />} {...rest}>
          <span className="max-sm:sr-only">{label}</span>
        </Button>
      ) : (
        <IconButton key={label} label={label} {...rest}><Icon aria-hidden /></IconButton>
      )))}
    </>
  );
}
