import { cn } from "cn";
import type { ComponentProps } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Square icon button. `label` is both its accessible name and its tooltip. */
export default function IconButton({ label, side = "bottom", className, ...rest }:
  { label: string; side?: "bottom" | "left" | "right" } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button {...rest} type="button" variant="ghost" size="icon-sm" aria-label={label}
          className={cn("text-muted-foreground aria-expanded:bg-accent [&_svg:not([class*='size-'])]:size-3.5", className)} />
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={4}>{label}</TooltipContent>
    </Tooltip>
  );
}
