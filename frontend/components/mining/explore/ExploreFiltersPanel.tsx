import { Info, X } from "lucide-react";

import { Button, Input } from "@/components/common";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Slider } from "@/components/ui/slider";
import { defaultFilters } from "@/lib/mining/explore";
import { isoDate } from "@/lib/mining/format";
import IconButton from "../IconButton";
import type { Explore } from "./useExplore";

/** Floating box beside the images. Changes search again straight away. */
export default function ExploreFiltersPanel({ explore, onClose }: { explore: Explore; onClose: () => void }) {
  const { filters, changeFilters, satellites, problem } = explore;
  const today = isoDate(new Date());
  const hasCloud = satellites.find((s) => s.id === filters.satellite)?.has_cloud ?? true;
  return (
    <section id="explore-filters" className="filters" aria-label="Image filters">
      <header>
        <h2>Filters</h2>
        <IconButton label="Close filters" onClick={onClose}><X aria-hidden /></IconButton>
      </header>
      <div className="filters-body">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-xs font-medium">Date range</legend>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Start date" type="date" value={filters.start} max={filters.end || today} aria-invalid={!!problem}
              onChange={(e) => changeFilters({ start: e.target.value })} />
            <Input label="End date" type="date" value={filters.end} min={filters.start || undefined} max={today}
              aria-invalid={!!problem} onChange={(e) => changeFilters({ end: e.target.value })} />
          </div>
          {problem && <p className="error-text" role="alert">{problem}</p>}
        </fieldset>

        <fieldset className="grid gap-1">
          <legend className="mb-2 text-xs font-medium">Satellites</legend>
          {satellites.length === 0 && <p className="text-xs text-muted-foreground">Loading satellites…</p>}
          {satellites.map(({ id, name, about }) => (
            <div key={id} className="flex items-center justify-between">
              <label className="flex flex-1 cursor-pointer items-center gap-2 py-1 text-xs">
                <input type="radio" name="explore-satellite" value={id} checked={filters.satellite === id}
                  className="size-3.5 accent-primary" onChange={() => changeFilters({ satellite: id })} />
                {name}
              </label>
              <Popover>
                <PopoverTrigger className="grid size-6 place-items-center rounded-sm text-muted-foreground hover:bg-secondary"
                  aria-label={`About ${name}`}>
                  <Info className="size-3.5" aria-hidden />
                </PopoverTrigger>
                <PopoverContent side="right" className="w-60 p-3 text-xs">{about}</PopoverContent>
              </Popover>
            </div>
          ))}
        </fieldset>

        <div className="grid gap-3">
          <div className="flex justify-between text-xs font-medium">
            <span>Cloud coverage</span>
            <span className="tabular-nums">{hasCloud ? `0–${filters.maxCloud}%` : "Not used"}</span>
          </div>
          <Slider aria-label="Highest cloud coverage" value={[filters.maxCloud]} min={0} max={100} step={1}
            disabled={!hasCloud} onValueChange={([maxCloud]) => changeFilters({ maxCloud })} />
          <p className="text-[11px] text-muted-foreground">
            {hasCloud ? "Measured over the whole image, not just your area." : "Radar sees through cloud, so every image is shown."}
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={() => changeFilters(defaultFilters())}>Reset filters</Button>
      </div>
    </section>
  );
}
