import { ChevronDown, Pentagon, RectangleHorizontal, SquareDashedMousePointer, Upload } from "lucide-react";

import { Button } from "@/components/common";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { DrawTool } from "./map/MapView";

/** Page title, with shortcuts to tools that are also in the sidebar's New section. */
export default function TopBar({ onDraw, onUpload }: { onDraw: (tool: DrawTool) => void; onUpload: () => void }) {
  return (
    <header className="topbar">
      <div className="topbar-title">
        <h1>TerraProof</h1>
        <span>Mining intelligence · auditable evidence</span>
      </div>
      <div className="actions" role="group" aria-label="Choose an area">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" icon={<SquareDashedMousePointer aria-hidden />}>
              Draw AOI <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          {/* Keep focus off the button afterwards, so the next click goes to the map. */}
          <DropdownMenuContent align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuItem className="text-xs" onSelect={() => onDraw("rectangle")}>
              <RectangleHorizontal aria-hidden /> Rectangle
            </DropdownMenuItem>
            <DropdownMenuItem className="text-xs" onSelect={() => onDraw("polygon")}>
              <Pentagon aria-hidden /> Polygon
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="sm" icon={<Upload aria-hidden />} onClick={onUpload}>Upload AOI</Button>
      </div>
    </header>
  );
}
