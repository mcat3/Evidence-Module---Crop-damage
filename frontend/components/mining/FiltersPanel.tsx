import { X } from "lucide-react";

import { Button, Input, Select, Slider } from "@/components/common";
import { NO_FILTERS, hasFilters, type JobFilters, type StatusFilter } from "@/lib/mining/jobs";
import IconButton from "./IconButton";

/** Floating box beside the list of saved analyses. Changes apply straight away. */
export default function FiltersPanel({ filters, onChange, onClose }: {
  filters: JobFilters; onChange: (filters: JobFilters) => void; onClose: () => void;
}) {
  const set = (change: Partial<JobFilters>) => onChange({ ...filters, ...change });
  return (
    <section id="job-filters" className="filters" aria-label="Filters">
      <header>
        <h2>Filters</h2>
        <IconButton label="Close filters" onClick={onClose}><X className="size-(--icon-lg)" aria-hidden /></IconButton>
      </header>
      <div className="filters-body">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-xs font-medium">Target date</legend>
          <div className="grid grid-cols-2 gap-3">
            <Input label="From" type="date" value={filters.from} max={filters.to || undefined}
              onChange={(e) => set({ from: e.target.value })} />
            <Input label="To" type="date" value={filters.to} min={filters.from || undefined}
              onChange={(e) => set({ to: e.target.value })} />
          </div>
        </fieldset>
        <Select label="Status" value={filters.status} onChange={(e) => set({ status: e.target.value as StatusFilter })}>
          <option value="all">All analyses</option>
          <option value="finished">Finished</option>
          <option value="active">In progress</option>
          <option value="failed">Failed</option>
        </Select>
        <div className="grid gap-3">
          <div className="flex justify-between text-xs font-medium">
            <span>Cloud coverage</span>
            <span className="text-[10px]/[12px] tabular-nums">{filters.maxCloud < 100 ? `Up to ${filters.maxCloud}%` : "Any"}</span>
          </div>
          <Slider aria-label="Highest cloud coverage" value={[filters.maxCloud]} min={0} max={100} step={5}
            onValueChange={([maxCloud]) => set({ maxCloud })} />
        </div>
        <Button variant="outline" size="sm" disabled={!hasFilters(filters)} onClick={() => onChange(NO_FILTERS)}>
          Clear filters
        </Button>
      </div>
    </section>
  );
}
