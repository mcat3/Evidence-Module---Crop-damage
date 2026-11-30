import { CircleCheck, CircleX, LoaderCircle } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { Badge } from "@/components/common";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  COLUMNS, KIND_LABELS, STATUS_LABELS, groupAois, showDay, sortAois, statusOf, type AoiRow, type Column, type Display,
} from "@/lib/mining/aois";
import AoiMenu, { type AoiActions } from "./AoiMenu";

const STATUS_ICONS = {
  finished: <CircleCheck className="fill-success text-background" aria-hidden />,
  active: <LoaderCircle className="animate-spin text-primary" aria-hidden />,
  failed: <CircleX className="fill-destructive text-background" aria-hidden />,
};

function Status({ row }: { row: AoiRow }) {
  const status = statusOf(row.status);
  return (
    <span className="aoi-status" title={STATUS_LABELS[status]}>
      {STATUS_ICONS[status]}
      <span className="sr-only">{STATUS_LABELS[status]}: </span>
    </span>
  );
}

const CELLS: Record<Column, (row: AoiRow) => ReactNode> = {
  kind: (row) => KIND_LABELS[row.kind],
  satellite: (row) => row.satellite ?? "—",
  dates: (row) => (row.from ? `${showDay(row.from)} – ${showDay(row.to)}` : showDay(row.to)),
  cloud: (row) => (row.cloud === null ? "—" : `${row.cloud.toFixed(2)}%`),
  created: (row) => showDay(row.created),
};

/** Every AOI, one per row. `rows` is already filtered. Clicking anywhere on a row opens it. */
export default function AoiTable({ rows, total, display, actions }: {
  rows: AoiRow[]; total: number; display: Display; actions: AoiActions;
}) {
  const columns = (Object.keys(COLUMNS) as Column[]).filter((column) => display.columns.includes(column));
  return (
    <>
      <Table className="aoi-table">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Name</TableHead>
            {columns.map((column) => <TableHead key={column}>{COLUMNS[column]}</TableHead>)}
            <TableHead className="w-12"><span className="sr-only">More</span></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groupAois(sortAois(rows, display), display.grouping).map((group) => (
            <Fragment key={group.title ?? "all"}>
              {group.title && (
                <TableRow className="aoi-group hover:bg-muted">
                  <th scope="rowgroup" colSpan={columns.length + 2}>{group.title} <span>{group.rows.length}</span></th>
                </TableRow>
              )}
              {group.rows.map((row) => (
                <TableRow key={`${row.kind}/${row.id}`} className="aoi-row">
                  <TableCell>
                    <button type="button" className="aoi-open" onClick={() => actions.onOpen(row.kind, row.id)}>
                      <Status row={row} />
                      <span className="aoi-name">{row.name}</span>
                      {row.isDemo && <Badge tone="primary">Demo</Badge>}
                    </button>
                  </TableCell>
                  {columns.map((column) => <TableCell key={column} data-column={column}>{CELLS[column](row)}</TableCell>)}
                  <TableCell className="aoi-more">
                    <AoiMenu kind={row.kind} id={row.id} name={row.name} inTable actions={actions} />
                  </TableCell>
                </TableRow>
              ))}
            </Fragment>
          ))}
        </TableBody>
      </Table>
      <p className="aoi-count" role="status">
        {total === 0 ? "No AOIs yet. Draw or upload one to start an analysis, or load the demo."
          : rows.length === 0 ? "No AOIs match your search or filters."
            : rows.length < total && `Showing ${rows.length} of ${total} AOIs.`}
      </p>
    </>
  );
}
