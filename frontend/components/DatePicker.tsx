"use client";

import { Calendar as CalendarIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button, Field } from "@/components/common";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { showDate, toDate, toIso, todayIso } from "@/lib/dates";
import DateCalendar from "./DateCalendar";

/** Chooses one date, as YYYY-MM-DD. */
export default function DatePicker({ label, value, min = "2000-01-01", max, disabled, clearable, onChange }: {
  label: string;
  /** "" if there's no date. */
  value: string;
  /** The first and last dates that can be chosen. The last is today unless `max` is earlier. */
  min?: string; max?: string;
  disabled?: boolean;
  /** Adds a button that removes the date. */
  clearable?: boolean;
  onChange: (date: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const today = todayIso();
  const last = max && max < today ? max : today;
  const [from, to] = [toDate(min), toDate(last)];
  // Starts at the chosen date, or at the nearest one that can be chosen.
  const first = value && value < min ? min : !value || value > last ? last : value;
  const text = value ? showDate(value) : "Any date";

  const choose = (date: string) => {
    onChange(date);
    setOpen(false);
  };

  /** Inside a dialog, the calendar's own focus is undone, because the dialog takes it back while the calendar is opening. */
  const focusDay = (event: Event) => {
    const day = (event.currentTarget as HTMLElement).querySelector<HTMLElement>('button[data-day][tabindex="0"]');
    if (!day) return;
    event.preventDefault();
    day.focus();
  };

  return (
    <Field id={id} label={label}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="outline" disabled={disabled} aria-label={`${label}: ${text}`} data-empty={!value}
            className="w-full min-w-0 justify-between gap-1 px-2 text-xs font-normal tracking-normal tabular-nums data-[empty=true]:text-muted-foreground has-[>svg]:px-2">
            <span className="truncate">{text}</span> <CalendarIcon className="text-muted-foreground" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto p-0" onOpenAutoFocus={focusDay} aria-label={`Choose ${label.toLowerCase()}`}>
          {/* `required` means choosing the same day again keeps it. */}
          <DateCalendar mode="single" required selected={value ? toDate(value) : undefined} defaultMonth={toDate(first)}
            startMonth={from} endMonth={to} disabled={{ before: from, after: to }} onSelect={(day: Date) => choose(toIso(day))} />
          {clearable && value && (
            <div className="border-t p-2">
              <Button variant="ghost" size="sm" className="w-full" onClick={() => choose("")}>Clear date</Button>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </Field>
  );
}
