

import { FunnelSimple, MagnifyingGlass, Question, SelectionPlus, UploadSimple } from "@phosphor-icons/react";
import { Button, Select, Slider } from "@/components/common";
import DatePicker from "@/components/DatePicker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  KIND_LABELS, NO_FILTERS, STATUS_LABELS, hasFilters, type AoiFilters, type StatusFilter,
} from "@/lib/mining/aois";

const options = <T extends string>(labels: Record<T, string>) => Object.entries(labels) as [T, string][];

function Filter({ filters, onChange }: { filters: AoiFilters; onChange: (filters: AoiFilters) => void }) {
  const set = (change: Partial<AoiFilters>) => onChange({ ...filters, ...change });
  const on = hasFilters(filters);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={on ? "Filter (on)" : "Filter"} icon={<FunnelSimple aria-hidden />}>
          Filter {on && <span className="size-1.5 rounded-full bg-primary" aria-hidden />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="grid w-72 gap-5 p-4" aria-label="Filter">
        <Select<AoiFilters["kind"]> label="Type" value={filters.kind} options={[["all", "All types"], ...options(KIND_LABELS)]}
          onChange={(kind) => set({ kind })} />
        <Select<StatusFilter> label="Status" value={filters.status} options={[["all", "Any status"], ...options(STATUS_LABELS)]}
          onChange={(status) => set({ status })} />
        <fieldset>
          <legend className="mb-2 text-xs font-medium">End date</legend>
          <div className="grid grid-cols-2 gap-3">
            <DatePicker label="From" value={filters.from} max={filters.to || undefined} clearable onChange={(from) => set({ from })} />
            <DatePicker label="To" value={filters.to} min={filters.from || undefined} clearable onChange={(to) => set({ to })} />
          </div>
        </fieldset>
        <div className="grid gap-3">
          <div className="flex justify-between text-xs font-medium">
            <span>Cloud cover</span>
            <span className="text-[10px]/[12px] tabular-nums">{filters.maxCloud < 100 ? `Up to ${filters.maxCloud}%` : "Any"}</span>
          </div>
          <Slider aria-label="Highest cloud cover" value={[filters.maxCloud]} min={0} max={100} step={5}
            onValueChange={([maxCloud]) => set({ maxCloud })} />
        </div>
        <Button variant="outline" size="sm" disabled={!on} onClick={() => onChange(NO_FILTERS)}>Clear filters</Button>
      </PopoverContent>
    </Popover>
  );
}

/** The row above the table: search and filters, then the ways to add an AOI. */
export default function AoiToolbar({ filters, onFilters, search, onSearch, onDraw, onUpload }: {
  filters: AoiFilters; onFilters: (filters: AoiFilters) => void;
  search: string; onSearch: (search: string) => void; onDraw: () => void; onUpload: () => void;
}) {
  return (
    <div className="aoi-toolbar">
      <div className="actions">
        <label className="aoi-search">
          <MagnifyingGlass aria-hidden />
          <span className="sr-only">Search AOIs</span>
          <input type="search" placeholder="Search" value={search} onChange={(e) => onSearch(e.target.value)} />
        </label>
        <Filter filters={filters} onChange={onFilters} />
      </div>
      <div className="actions">
        <Button variant="outline" size="sm" icon={<SelectionPlus aria-hidden />} onClick={onDraw}>
          <span className="max-sm:sr-only">Draw AOI</span>
        </Button>
        <Button variant="outline" size="sm" icon={<UploadSimple aria-hidden />} onClick={onUpload}>
          <span className="max-sm:sr-only">Upload AOI</span>
        </Button>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" icon={<Question aria-hidden />}>How it works</Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label="How it works">
            <strong className="font-medium">Mining activity, measured and sealed.</strong>
            <p className="text-muted-foreground">
              Mining Reports compares two Sentinel-2 acquisitions of a mine, classifies every 10 m pixel with a Random Forest,
              tags stockpile mineralogy with a spectral angle mapper, and seals the result in a SHA-256 evidence package.
            </p>
            <ol className="grid list-decimal gap-1 pl-4 text-muted-foreground">
              <li>Draw or upload an AOI in Explore, choose an image and save it. Open it, then choose Run analysis.</li>
              <li>Open an analysis, then use Compare to swipe between its two dates.</li>
              <li>Toggle RGB, SWIR, NDVI, ML polygons and mineral tags in Layers.</li>
              <li>Verify the evidence hashes and download the PDF dossier in its results.</li>
            </ol>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
