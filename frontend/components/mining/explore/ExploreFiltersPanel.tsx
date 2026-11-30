import { X } from "lucide-react";

import { Button, Select, Slider } from "@/components/common";
import { defaultFilters } from "@/lib/mining/explore";
import IconButton from "../IconButton";
import DateRangePicker from "./DateRangePicker";
import FrequencyFilter from "./FrequencyFilter";
import type { Explore } from "./useExplore";

/** Floating box beside the images. Changes search again straight away. */
export default function ExploreFiltersPanel({ explore, onClose }: { explore: Explore; onClose: () => void }) {
  const { filters, changeFilters, satellites } = explore;
  const satellite = satellites.find((s) => s.id === filters.satellite);
  const hasCloud = satellite?.has_cloud ?? true;
  return (
    <section id="explore-filters" className="filters" aria-label="Image filters">
      <header>
        <h2>Filters</h2>
        <IconButton label="Close filters" onClick={onClose}><X className="size-(--icon-lg)" aria-hidden /></IconButton>
      </header>
      <div className="filters-body">
        <div className="grid gap-2">
          <span className="text-xs font-medium">Date range</span>
          <DateRangePicker start={filters.start} end={filters.end} onChange={(start, end) => changeFilters({ start, end })} />
        </div>

        <div className="grid gap-2">
          <Select label="Satellites" className="font-medium" value={filters.satellite} disabled={!satellite} aria-describedby="satellite-about"
            onChange={(e) => changeFilters({ satellite: e.target.value })}>
            {!satellite && <option value={filters.satellite}>Loading satellites…</option>}
            {satellites.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </Select>
          <p id="satellite-about" className="text-[11px] text-muted-foreground" aria-live="polite">{satellite?.about}</p>
        </div>

        <FrequencyFilter explore={explore} hasCloud={hasCloud} />

        <div className="grid gap-3">
          <div className="flex justify-between text-xs font-medium">
            <span>Cloud coverage</span>
            <span className="text-[10px]/[12px] tabular-nums">{hasCloud ? `0–${filters.maxCloud}%` : "Not used"}</span>
          </div>
          <Slider aria-label="Highest cloud coverage" value={[filters.maxCloud]} min={0} max={100} step={1}
            disabled={!hasCloud} onValueChange={([maxCloud]) => changeFilters({ maxCloud })} />
          <p className="text-[11px] text-muted-foreground">
            {hasCloud ? "Measured over the whole image, not just your area." : "Radar sees through cloud, so this doesn't apply."}
          </p>
        </div>

        <Button variant="outline" size="sm" onClick={() => changeFilters(defaultFilters())}>Reset filters</Button>
      </div>
    </section>
  );
}
