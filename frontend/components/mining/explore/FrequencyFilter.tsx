"use client";

import { useState } from "react";

import { Input, Select } from "@/components/common";
import { FREQUENCIES, MAX_FREQUENCY_DAYS, type Frequency } from "@/lib/mining/explore";
import type { Explore } from "./useExplore";

function explain(frequency: Frequency, days: number, hasCloud: boolean): string {
  if (frequency === "all") return "Shows every image.";
  const period = { daily: "day", weekly: "7 days", monthly: "calendar month", custom: days === 1 ? "day" : `${days} days` }[frequency];
  const counted = frequency === "weekly" || (frequency === "custom" && days > 1) ? ", counted from your start date" : "";
  const best = hasCloud ? "likely to show the most of your area clearly" : "covering the most of your area";
  return `Up to one image per ${period}${counted}: the one ${best}.`;
}

/** How often to show an image. An unfinished or invalid number of days is never searched. */
export default function FrequencyFilter({ explore, hasCloud }: { explore: Explore; hasCloud: boolean }) {
  const { frequency, frequencyDays } = explore.filters;
  /** What has been typed, while it isn't a valid number of days. */
  const [draft, setDraft] = useState<string | null>(null);

  const type = (text: string) => {
    const days = Number(text);
    const valid = /^\d+$/.test(text) && days >= 1 && days <= MAX_FREQUENCY_DAYS;
    setDraft(valid ? null : text);
    if (valid && days !== frequencyDays) explore.changeFilters({ frequencyDays: days });
  };

  return (
    <div className="grid gap-2">
      <Select label="Frequency" className="font-medium" value={frequency} aria-describedby="frequency-about"
        onChange={(e) => {
          setDraft(null);
          explore.changeFilters({ frequency: e.target.value as Frequency });
        }}>
        {Object.entries(FREQUENCIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </Select>
      {frequency === "custom" && (
        <Input label="Number of days" inputMode="numeric" maxLength={3} value={draft ?? String(frequencyDays)}
          aria-invalid={draft !== null} aria-describedby="frequency-about"
          onChange={(e) => type(e.target.value)} onBlur={() => setDraft(null)} />
      )}
      {draft !== null && frequency === "custom" ? (
        <p id="frequency-about" className="text-[11px] text-destructive-ink" role="alert">
          Enter a whole number from 1 to {MAX_FREQUENCY_DAYS}.
        </p>
      ) : (
        <p id="frequency-about" className="text-[11px] text-muted-foreground" aria-live="polite">
          {explain(frequency, frequencyDays, hasCloud)}
        </p>
      )}
    </div>
  );
}
