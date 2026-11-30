import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Explore, ExploreTab } from "./useExplore";

/** Together with the padding around them, the tabs are 28px tall, like the icon buttons beside them. */
const TAB = "h-6 flex-1 rounded-sm px-2 text-xs text-muted-foreground tabular-nums data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs";

/** Switches Explore's list between the search results and the selected images. Only shown with an AOI: a count for
 *  the whole map view usually reaches the search limit, so it looks like a real total when it isn't. */
export default function ImageTabs({ explore }: { explore: Explore }) {
  const { tab, setTab, images, truncated, pending, selected } = explore;
  return (
    <ToggleGroup type="single" spacing={1} className="h-7 min-w-0 flex-1 bg-accent p-0.5" aria-label="Images to show" value={tab}
      onValueChange={(next) => { if (next) setTab(next as ExploreTab); }}>
      <ToggleGroupItem value="all" className={TAB}>
        All ({pending ? "…" : `${images.length}${truncated ? "+" : ""}`})
      </ToggleGroupItem>
      <ToggleGroupItem value="selected" className={TAB}>Selected ({selected.length})</ToggleGroupItem>
    </ToggleGroup>
  );
}
