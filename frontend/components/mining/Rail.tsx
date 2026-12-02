"use client";

import { Compass, MapTrifold } from "@phosphor-icons/react";

import WorkspaceRail, { type RailSection } from "@/components/workspace/Rail";

export type Section = "explore" | "aois";

export const SECTIONS: RailSection<Section>[] = [
  { id: "explore", label: "Explore", Icon: Compass },
  { id: "aois", label: "AOIs", Icon: MapTrifold },
];

/** Mining's icon strip. Explore only shows as selected while its sidebar is open. */
export default function Rail({ section, open, onSelect, onToggle }: {
  section: Section; open: boolean; onSelect: (section: Section) => void;
  /** Null where there is no sidebar to hide. */
  onToggle: (() => void) | null;
}) {
  return (
    <WorkspaceRail app="mining" label="Mining tools" sections={SECTIONS} current={section}
      selected={open || section !== "explore" ? section : null} open={open} sidebarId="mining-sidebar"
      onSelect={onSelect} onToggle={onToggle} />
  );
}
