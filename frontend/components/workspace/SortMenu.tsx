"use client";

import { ArrowsDownUp } from "@phosphor-icons/react";

import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** The sort button above Explore's images, in both apps. */
export default function SortMenu<T extends string>({ value, options, onChange }: {
  value: T; options: Record<T, string>; onChange: (value: T) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="tool-button" aria-label={`Sort: ${options[value]}`} title="Sort">
          <ArrowsDownUp aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel className="text-xs">Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as T)}>
          {Object.entries<string>(options).map(([id, label]) => (
            <DropdownMenuRadioItem key={id} value={id} className="text-xs">{label}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
