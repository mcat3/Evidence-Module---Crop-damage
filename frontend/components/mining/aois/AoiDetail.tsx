
import { Brain, ClockCounterClockwise, Columns, DownloadSimple, type Icon as PhosphorIcon, Image as ImageIcon, Info, PresentationChart, Rectangle, SidebarSimple, SquareSplitHorizontal } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COMPARE_LABELS, TOOLS, type CompareMode, type Tool } from "@/lib/mining/aois";
import IconButton, { MAP_BUTTON } from "@/components/workspace/IconButton";

const ICONS: Record<Tool, PhosphorIcon> = {
  overview: Info, scenes: ImageIcon, visualization: PresentationChart, models: Brain,
};
const MODE_ICONS: Record<CompareMode, PhosphorIcon> = {
  single: Rectangle, swipe: SquareSplitHorizontal, timeline: ClockCounterClockwise,
};

/** The buttons on the right of an open AOI, and the panel for the chosen one. Choosing it again closes the panel. */
export default function AoiDetail({ id, tools, tool, onTool, compare, download, panels }: {
  /** Keeps element IDs unique. */
  id: string;
  tools: Tool[]; tool: Tool | null; onTool: (tool: Tool | null) => void;
  /** Null if there aren't two dates to compare. */
  compare: { modes: CompareMode[]; mode: CompareMode; onMode: (mode: CompareMode) => void } | null;
  /** Saves the image on the map, from Scenes or Visualization. Null if there isn't one. */
  download: (() => void) | null;
  /** Panels stay mounted while hidden, so things such as searches are kept. */
  panels: Partial<Record<Tool, ReactNode>>;
}) {
  return (
    <>
      <div className="aoi-tools" role="group" aria-label="AOI tools">
        {tools.map((name) => {
          const Icon = ICONS[name];
          return (
            <IconButton key={name} side="left" label={TOOLS[name]} aria-expanded={tool === name} aria-controls={`aoi-panel-${id}`}
              className={`${MAP_BUTTON} aria-expanded:bg-primary-soft aria-expanded:text-primary-ink`}
              onClick={() => onTool(tool === name ? null : name)}>
              <Icon aria-hidden />
            </IconButton>
          );
        })}
        {compare && (
          <DropdownMenu>
            <DropdownMenuTrigger className="map-button" aria-label="Compare" title="Compare"><Columns aria-hidden /></DropdownMenuTrigger>
            <DropdownMenuContent side="left" align="start">
              <DropdownMenuRadioGroup value={compare.mode} onValueChange={(next) => compare.onMode(next as CompareMode)}>
                {compare.modes.map((mode) => {
                  const Icon = MODE_ICONS[mode];
                  return (
                    <DropdownMenuRadioItem key={mode} className={MENU_ITEM} value={mode}><Icon aria-hidden /> {COMPARE_LABELS[mode]}</DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      <section id={`aoi-panel-${id}`} className="aoi-panel" hidden={!tool} aria-label={tool ? TOOLS[tool] : undefined} data-tool={tool}>
        <header>
          <h3>{tool && TOOLS[tool]}</h3>
          {(tool === "scenes" || tool === "visualization") && download && (
            <IconButton label="Download image shown" onClick={download}><DownloadSimple aria-hidden /></IconButton>
          )}
          <IconButton label="Close panel" onClick={() => onTool(null)}><SidebarSimple mirrored aria-hidden /></IconButton>
        </header>
        {tools.map((name) => (
          <div key={name} className="aoi-panel-body" hidden={tool !== name}>{panels[name]}</div>
        ))}
      </section>
    </>
  );
}
