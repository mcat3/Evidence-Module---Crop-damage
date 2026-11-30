import { cn } from "cn";
import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** For IconButtons on the map. Keeps the map from showing through a disabled button. */
export const MAP_BUTTON = "map-button size-8 [&_svg:not([class*='size-'])]:size-(--icon-lg) text-foreground disabled:text-muted-foreground disabled:opacity-100";

/** Square icon button. `label` is both its accessible name and its tooltip. */
export default function IconButton({ label, side = "bottom", className, ...rest }:
  { label: string; side?: "bottom" | "left" | "right" } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...rest} type="button" variant="ghost" size="icon-sm" aria-label={label}
          className={cn("size-6 text-muted-foreground aria-expanded:bg-accent [&_svg:not([class*='size-'])]:size-(--icon)", className)} />
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}
