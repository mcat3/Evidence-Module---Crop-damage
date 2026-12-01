import {
  ChartColumn, Columns2, Download, Image as ImageIcon, History, Info, Layers, Palette, PanelRightClose, RectangleHorizontal, ScanSearch, SquareSplitHorizontal, type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COMPARE_LABELS, TOOLS, type CompareMode, type Tool } from "@/lib/mining/aois";
import IconButton, { MAP_BUTTON } from "../IconButton";

const ICONS: Record<Tool, LucideIcon> = { overview: Info, scenes: ImageIcon, visualization: Palette, layers: Layers, report: ChartColumn };
const MODE_ICONS: Record<CompareMode, LucideIcon> = {
  single: RectangleHorizontal, swipe: SquareSplitHorizontal, timeline: History,
};

/** The buttons on the right of an open AOI, and the panel for the chosen one. Choosing it again closes the panel. */
export default function AoiDetail({ id, tools, tool, onTool, compare, onAnalyse, download, panels }: {
  /** Keeps element IDs unique. */
  id: string;
  tools: Tool[]; tool: Tool | null; onTool: (tool: Tool | null) => void;
  /** Null if there aren't two dates to compare. */
  compare: { modes: CompareMode[]; mode: CompareMode; onMode: (mode: CompareMode) => void } | null;
  /** Opens the form that starts an analysis of this AOI. */
  onAnalyse: (button: HTMLElement) => void;
  /** Saves the image on the map, from Scenes or Visualization. Null if there isn't one. */
  download: (() => void) | null;
  /** Panels stay mounted while hidden, so results such as the integrity check are kept. */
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
            <DropdownMenuTrigger className="map-button" aria-label="Compare" title="Compare"><Columns2 aria-hidden /></DropdownMenuTrigger>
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
        <IconButton side="left" label="Run analysis" aria-haspopup="dialog" className={MAP_BUTTON} onClick={(e) => onAnalyse(e.currentTarget)}>
          <ScanSearch aria-hidden />
        </IconButton>
      </div>

      <section id={`aoi-panel-${id}`} className="aoi-panel" hidden={!tool} aria-label={tool ? TOOLS[tool] : undefined} data-tool={tool}>
        <header>
          <h3>{tool && TOOLS[tool]}</h3>
          {(tool === "scenes" || tool === "visualization") && download && (
            <IconButton label="Download image shown" onClick={download}><Download aria-hidden /></IconButton>
          )}
          <IconButton label="Close panel" onClick={() => onTool(null)}><PanelRightClose aria-hidden /></IconButton>
        </header>
        {tools.map((name) => (
          <div key={name} className="aoi-panel-body" hidden={tool !== name}>{panels[name]}</div>
        ))}
      </section>
    </>
  );
}
