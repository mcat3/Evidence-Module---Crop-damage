import { ArrowDown, ArrowUp, CaretUpDown, CheckCircle, CircleDashed, CircleNotch, XCircle } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { Badge } from "@/components/common";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { showDay } from "@/lib/dates";
import { fmt } from "@/lib/agri/format";
import {
  COLUMNS, CROP_LABELS, STATUS_LABELS, nextSort, sortParcels, statusOf, type Parcel, type Sort, type SortKey,
} from "@/lib/agri/parcels";
import ParcelMenu, { type ParcelActions } from "./ParcelMenu";

const imageCount = (n: number) => `${n} ${n === 1 ? "image" : "images"}`;

const STATUS_ICONS = {
  finished: <CheckCircle weight="fill" className="text-success" aria-hidden />,
  active: <CircleNotch className="animate-spin text-primary" aria-hidden />,
  failed: <XCircle weight="fill" className="text-destructive" aria-hidden />,
};

function Status({ parcel }: { parcel: Parcel }) {
  if (!parcel.latest) {
    return (
      <span className="aoi-status" title="Not assessed yet">
        <CircleDashed className="text-muted-foreground" aria-hidden />
        <span className="sr-only">Not assessed yet: </span>
      </span>
    );
  }
  const status = statusOf(parcel.latest.status);
  return (
    <span className="aoi-status" title={STATUS_LABELS[status]}>
      {STATUS_ICONS[status]}
      <span className="sr-only">{STATUS_LABELS[status]}: </span>
    </span>
  );
}

/** A parcel saved in Explore that hasn't been assessed has no crop or dates yet. */
const CELLS: Record<keyof typeof COLUMNS, (p: Parcel) => ReactNode> = {
  crop: (p) => (p.latest ? CROP_LABELS[p.latest.crop_type] ?? p.latest.crop_type : "—"),
  area: (p) => `${fmt(p.area_ha, 2)} ha`,
  runs: (p) => p.runs.length,
  dates: (p) => (p.latest ? `${showDay(p.latest.baseline_date)} – ${showDay(p.latest.target_date)}` : "—"),
  created: (p) => (p.latest?.created_at ? showDay(p.latest.created_at) : "—"),
};

/** A heading that sorts its column. The arrow shows the current order. */
function SortableHead({ column, sort, onSort, children }: {
  column: SortKey; sort: Sort; onSort: (sort: Sort) => void; children: ReactNode;
}) {
  const sorted = sort.by === column;
  const Icon = !sorted ? CaretUpDown : sort.descending ? ArrowDown : ArrowUp;
  return (
    <TableHead aria-sort={sorted ? (sort.descending ? "descending" : "ascending") : undefined}>
      <button type="button" className="aoi-sort" onClick={() => onSort(nextSort(sort, column))}>
        {children} <Icon aria-hidden />
      </button>
    </TableHead>
  );
}

/** Every parcel, one per row, like Mining's AOIs table. `parcels` is already searched. Clicking a row opens it. */
export default function ParcelTable({ parcels, total, loading, sort, onSort, actions }: {
  parcels: Parcel[]; total: number; loading: boolean; sort: Sort; onSort: (sort: Sort) => void; actions: ParcelActions;
}) {
  const columns = Object.keys(COLUMNS) as (keyof typeof COLUMNS)[];
  return (
    <>
      <Table className="aoi-table parcel-table">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <SortableHead column="name" sort={sort} onSort={onSort}>Name</SortableHead>
            {columns.map((column) => <SortableHead key={column} column={column} sort={sort} onSort={onSort}>{COLUMNS[column]}</SortableHead>)}
            <TableHead className="w-12"><span className="sr-only">More</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {sortParcels(parcels, sort).map((parcel) => (
            <TableRow key={parcel.key} className="aoi-row" data-parcel={parcel.key}>
              <TableCell>
                <button type="button" className="aoi-open" onClick={() => actions.onOpen(parcel)}>
                  <Status parcel={parcel} />
                  <span className="aoi-name">{parcel.name}</span>
                  {parcel.demo && <Badge tone="primary">{parcel.demo === "control" ? "Negative control" : "Demo"}</Badge>}
                  {parcel.saved && <Badge>{imageCount(parcel.saved.images.length)}</Badge>}
                </button>
              </TableCell>
              {columns.map((column) => <TableCell key={column} data-column={column}>{CELLS[column](parcel)}</TableCell>)}
              <TableCell className="aoi-more">
                <ParcelMenu parcel={parcel} inTable actions={actions} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="aoi-count" role="status">
        {loading ? "Loading parcels…"
          : total === 0 ? "No parcels yet. Draw one or find one in Explore to get started."
            : parcels.length === 0 ? "No parcels match your search."
              : parcels.length < total && `Showing ${parcels.length} of ${total} parcels.`}
      </p>
    </>
  );
}
