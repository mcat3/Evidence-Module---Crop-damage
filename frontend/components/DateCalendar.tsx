"use client";

import { cn } from "cn";
import type { ChangeEvent, ComponentProps } from "react";
import type { DropdownProps } from "react-day-picker";

import { Calendar } from "@/components/ui/calendar";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** The calendar's month and year lists, as shadcn Selects. It expects a change event, like the browser's own list sends. */
function Dropdown({ options = [], value, disabled, onChange, "aria-label": label }: DropdownProps) {
  return (
    <Select value={String(value)} disabled={disabled}
      onValueChange={(next) => { if (next) onChange?.({ target: { value: next } } as ChangeEvent<HTMLSelectElement>); }}>
      {/* `relative` keeps it above the Previous and Next bar, which covers the whole heading and would block clicks. */}
      <SelectTrigger size="sm" aria-label={label}
        className="relative gap-1 px-2 text-[11px]/[14px] font-medium shadow-none data-[size=sm]:h-7 [&_svg]:size-(--icon)">
        <SelectValue>{options.find((option) => option.value === Number(value))?.label}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" className="max-h-60 min-w-20">
        {options.map((option) => (
          <SelectItem key={option.value} value={String(option.value)} disabled={option.disabled} className="py-1 text-xs [&_svg]:size-(--icon)">
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// Outside the component, so the lists aren't replaced, and don't lose focus, each time the calendar changes.
const COMPONENTS = { Dropdown };

/** The calendar used by every date picker. */
export default function DateCalendar({ className, ...rest }: ComponentProps<typeof Calendar>) {
  return (
    <Calendar captionLayout="dropdown" showOutsideDays={false} autoFocus components={COMPONENTS} {...rest}
      className={cn("date-calendar [--cell-size:--spacing(7)]", className)} />
  );
}
