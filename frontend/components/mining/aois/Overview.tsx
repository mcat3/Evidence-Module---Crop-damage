
import { DownloadSimple, FileCode } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { areaBounds, areaGeoJSON, saveFile, type Area } from "@/lib/mining/explore";
import { CopyButton, Facts } from "../explore/ExploreDialogs";
import IconButton from "@/components/workspace/IconButton";

const place = (lat: number, lng: number) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

/** The AOI's details. `rows` come between its ID and its position. */
export default function Overview({ id, name, area, rows }: {
  id: string; name: string; area: Area | null; rows: [string, ReactNode][];
}) {
  const bounds = area && areaBounds(area);
  return (
    <>
      <Facts rows={[
        ["AOI ID", <span key="id" className="flex items-start justify-between gap-2">{id}<CopyButton text={id} label="Copy AOI ID" /></span>],
        ...rows,
        ...(bounds ? [
          ["Center", place((bounds.south + bounds.north) / 2, (bounds.west + bounds.east) / 2)],
          ["Top Left", place(bounds.north, bounds.west)],
          ["Bottom Right", place(bounds.south, bounds.east)],
        ] as [string, ReactNode][] : []),
      ]} />
      {area && (
        <div className="aoi-file">
          <FileCode aria-hidden /> GeoJSON
          <IconButton label="Download GeoJSON" className="ml-auto"
            onClick={() => saveFile(new Blob([areaGeoJSON(area, name)], { type: "application/geo+json" }), "aoi.geojson")}>
            <DownloadSimple aria-hidden />
          </IconButton>
        </div>
      )}
    </>
  );
}
