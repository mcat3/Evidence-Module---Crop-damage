"use client";

import { format } from "date-fns";
import { Calendar as CalendarIcon } from "lucide-react";
import { useState } from "react";
import type { DateRange } from "react-day-picker";

import { Button } from "@/components/common";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isoDate } from "@/lib/mining/format";

/** The calendar uses local dates. Going through the year, month and day avoids moving to another day by time zone. */
const toDate = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
};
const toIso = (date: Date) => format(date, "yyyy-MM-dd");
const show = (iso: string) => format(toDate(iso), "d MMM yyyy");

/** Two clicks choose a range, in either order. Closing the calendar after one click keeps the old range. */
export default function DateRangePicker({ start, end, onChange }: {
  start: string; end: string; onChange: (start: string, end: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<Date | null>(null);
  const today = toDate(isoDate(new Date()));
  const selected: DateRange = first ? { from: first, to: undefined } : { from: toDate(start), to: toDate(end) };
  const last = toDate(end);
  const months = open && window.matchMedia("(min-width: 861px)").matches ? 2 : 1;
  const text = `${show(start)} – ${show(end)}`;

  const pick = (day: Date) => {
    if (!first) return setFirst(day);
    const [from, to] = first <= day ? [first, day] : [day, first];
    onChange(toIso(from), toIso(to));
    setFirst(null);
    setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setFirst(null); }}>
      <PopoverTrigger asChild>
        <Button variant="outline" className="w-full justify-between font-normal tabular-nums" aria-label={`Date range: ${text}`}>
          {text} <CalendarIcon className="text-muted-foreground" aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0" aria-label="Choose dates">
        <Calendar mode="range" captionLayout="dropdown" numberOfMonths={months} showOutsideDays={false} autoFocus
          defaultMonth={new Date(last.getFullYear(), last.getMonth() - (months - 1))}
          startMonth={new Date(2000, 0)} endMonth={today} disabled={{ after: today }}
          selected={selected} onSelect={(_, day) => pick(day)}
          className="text-xs [--cell-size:--spacing(7)] [&_button]:text-xs [&_svg]:size-(--icon)!" />
        <p className="border-t px-3 py-2 text-[11px] text-muted-foreground" aria-live="polite">
          {first ? `From ${format(first, "d MMM yyyy")}. Now choose the other date.` : "Choose the first date."}
        </p>
      </PopoverContent>
    </Popover>
  );
}
