import { ArrowDownWideNarrow, ArrowUpNarrowWide, CircleHelp, ListFilter, Mountain, SlidersHorizontal } from "lucide-react";

import { Button, Select, Slider } from "@/components/common";
import DatePicker from "@/components/DatePicker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  COLUMNS, DEFAULT_DISPLAY, GROUPINGS, KIND_LABELS, NO_FILTERS, ORDERINGS, STATUS_LABELS, hasFilters, startsDescending,
  type AoiFilters, type Column, type Display, type Grouping, type Ordering, type StatusFilter,
} from "@/lib/mining/aois";
import IconButton from "../IconButton";

const options = <T extends string>(labels: Record<T, string>) => Object.entries(labels) as [T, string][];

function Filter({ filters, onChange }: { filters: AoiFilters; onChange: (filters: AoiFilters) => void }) {
  const set = (change: Partial<AoiFilters>) => onChange({ ...filters, ...change });
  const on = hasFilters(filters);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={on ? "Filter (on)" : "Filter"} icon={<ListFilter aria-hidden />}>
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

function DisplayMenu({ display, onChange }: { display: Display; onChange: (display: Display) => void }) {
  const set = (change: Partial<Display>) => onChange({ ...display, ...change });
  const { ordering, descending, grouping, columns } = display;
  const toggle = (column: Column) =>
    set({ columns: columns.includes(column) ? columns.filter((other) => other !== column) : [...columns, column] });
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" icon={<SlidersHorizontal aria-hidden />}>Display</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-0" aria-label="Display">
        <div className="grid gap-3 border-b p-4">
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <Select<Ordering> label="Ordering" value={ordering} options={options(ORDERINGS)}
                onChange={(next) => set({ ordering: next, descending: startsDescending(next) })} />
            </div>
            <IconButton label={descending ? "Descending" : "Ascending"} className="mb-1" onClick={() => set({ descending: !descending })}>
              {descending ? <ArrowDownWideNarrow aria-hidden /> : <ArrowUpNarrowWide aria-hidden />}
            </IconButton>
          </div>
          <Select<Grouping> label="Grouping" value={grouping} options={options(GROUPINGS)} onChange={(next) => set({ grouping: next })} />
        </div>
        <div className="grid gap-2 border-b p-4">
          <span className="text-xs font-medium">Display properties</span>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(COLUMNS) as Column[]).map((column) => (
              <Button key={column} variant="outline" size="sm" className="px-1.5" aria-pressed={columns.includes(column)}
                onClick={() => toggle(column)}>
                {COLUMNS[column]}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex justify-end p-2">
          <Button variant="ghost" size="sm" onClick={() => onChange(DEFAULT_DISPLAY)}>Reset to default</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The row above the table. */
export default function AoiToolbar({ filters, onFilters, display, onDisplay, onDemo, loading }: {
  filters: AoiFilters; onFilters: (filters: AoiFilters) => void;
  display: Display; onDisplay: (display: Display) => void;
  onDemo: () => void; loading: boolean;
}) {
  return (
    <div className="aoi-toolbar">
      <Filter filters={filters} onChange={onFilters} />
      <div className="actions">
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" icon={<CircleHelp aria-hidden />}>How it works</Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label="How it works">
            <strong className="font-medium">Mining activity, measured and sealed.</strong>
            <p className="text-muted-foreground">
              TerraProof compares two Sentinel-2 acquisitions of a mine, classifies every 10 m pixel with a Random Forest,
              tags stockpile mineralogy with a spectral angle mapper, and seals the result in a SHA-256 evidence package.
            </p>
            <ol className="grid list-decimal gap-1 pl-4 text-muted-foreground">
              <li>Open an analysis, then use Compare to swipe between its two dates.</li>
              <li>Toggle RGB, SWIR, NDVI, ML polygons and mineral tags in Layers.</li>
              <li>Verify the evidence hashes and download the PDF dossier in Report.</li>
            </ol>
          </PopoverContent>
        </Popover>
        <Button variant="ghost" size="sm" loading={loading} icon={<Mountain aria-hidden />} onClick={onDemo}>Load demo</Button>
        <DisplayMenu display={display} onChange={onDisplay} />
      </div>
    </div>
  );
}
