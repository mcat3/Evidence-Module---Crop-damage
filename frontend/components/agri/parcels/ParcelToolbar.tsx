import { MagnifyingGlass, Question, SelectionPlus } from "@phosphor-icons/react";

import { Button } from "@/components/common";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/** The row above the parcels table: search, then Draw AOI. */
export default function ParcelToolbar({ search, onSearch, onDraw }: {
  search: string; onSearch: (search: string) => void; onDraw: () => void;
}) {
  return (
    <div className="aoi-toolbar">
      <div className="actions">
        <label className="aoi-search">
          <MagnifyingGlass aria-hidden />
          <span className="sr-only">Search parcels</span>
          <input type="search" placeholder="Search" value={search} onChange={(e) => onSearch(e.target.value)} />
        </label>
      </div>
      <div className="actions">
        <Button variant="outline" size="sm" icon={<SelectionPlus aria-hidden />} onClick={onDraw}>
          <span className="max-sm:sr-only">Draw AOI</span>
        </Button>
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="sm" icon={<Question aria-hidden />}>How it works</Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label="How it works">
            <strong className="font-medium">Crop-loss evidence, measured and sealed.</strong>
            <p className="text-muted-foreground">
              Agriculture Reports builds a 17-feature vector from Sentinel-2, Sentinel-1 and Open-Meteo for a parcel, predicts crop
              damage with a Random Forest, and seals the result in a signed SHA-256 evidence package. Anything it
              couldn&apos;t measure says NOT MEASURED, with a reason.
            </p>
            <ol className="grid list-decimal gap-1 pl-4 text-muted-foreground">
              <li>Draw a parcel with Draw AOI, or open one from the table, such as the Beed demo.</li>
              <li>Choose Run assessment. Duplicates are found before anything is computed.</li>
              <li>Open an assessment to see its evidence, then verify its integrity or export it on A4.</li>
              <li>Try the duplicate test from an open parcel&apos;s ⋯ menu.</li>
            </ol>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
