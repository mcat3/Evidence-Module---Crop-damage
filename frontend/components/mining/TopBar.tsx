import { ChevronDown, SquareDashedMousePointer, Upload } from "lucide-react";

import { Button, MENU_ITEM } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import AreaActions, { EXPLORE_TOOLS } from "./explore/AreaActions";
import type { Explore } from "./explore/useExplore";
import type { DrawTool } from "./map/MapView";

/** Analyses need an area they can measure, so circles and points are only for Explore. */
const ANALYSIS_TOOLS = EXPLORE_TOOLS.filter(({ id }) => id === "rectangle" || id === "polygon");

/** The open section's name, with shortcuts to tools that are also in the sidebar. `explore` is null outside Explore. */
export default function TopBar({ title, explore, onDraw, onUpload }: {
  title: string; explore: Explore | null; onDraw: (tool: DrawTool) => void; onUpload: () => void;
}) {
  return (
    <header className="topbar">
      <h1 className="sr-only">TerraProof</h1>
      <h2>{title}</h2>
      {explore?.area ? (
        <div className="actions" role="group" aria-label="AOI"><AreaActions explore={explore} labelled /></div>
      ) : (
      <div className="actions" role="group" aria-label="Choose an area">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" icon={<SquareDashedMousePointer aria-hidden />}>
              Draw AOI <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          {/* Keep focus off the button afterwards, so the next click goes to the map. */}
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            {(explore ? EXPLORE_TOOLS : ANALYSIS_TOOLS).map(({ id, label, Icon }) => (
              <DropdownMenuItem key={id} className={MENU_ITEM} onSelect={() => onDraw(id)}>
                <Icon aria-hidden /> {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" icon={<Upload aria-hidden />} onClick={onUpload}>Upload AOI</Button>
      </div>
      )}
    </header>
  );
}
