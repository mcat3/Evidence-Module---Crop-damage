"use client";

import type { Polygon } from "geojson";
import { useState } from "react";

import { Button, Checkbox, Input, Note } from "@/components/common";
import DatePicker from "@/components/DatePicker";
import { todayIso } from "@/lib/dates";
import { MAX_KM2, S2_START } from "@/lib/mining/analysis";
import { api, type Job } from "@/lib/mining/api";
import { fixed, polygonAreaKm2, shiftYears } from "@/lib/mining/format";
import { useInBrowser } from "@/lib/useInBrowser";

/** Sets an analysis's name and dates, then starts it. Used in New, and for an open AOI. */
export default function AnalysisForm({ aoi, name: firstName, target: firstTarget, baseline: firstBaseline, submitLabel, onBusy, onSubmitted }: {
  aoi: Polygon | null;
  /** What the form starts with. A null baseline means there's nothing to compare with. */
  name: string; target: string; baseline: string | null;
  submitLabel: string;
  onBusy?: (busy: boolean) => void;
  onSubmitted: (job: Job) => void;
}) {
  const inBrowser = useInBrowser();
  const today = todayIso();
  const [name, setName] = useState(firstName);
  const [target, setTarget] = useState(firstTarget);
  const [baseline, setBaseline] = useState(firstBaseline ?? shiftYears(firstTarget, -2));
  const [useBaseline, setUseBaseline] = useState(firstBaseline !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const km2 = aoi ? polygonAreaKm2(aoi) : 0;
  const problems: string[] = [];
  if (km2 > MAX_KM2) problems.push(`AOI is ${fixed(km2)} km²; the limit is ${MAX_KM2} km²`);
  if (target > today) problems.push("Target date cannot be in the future");
  if (target < S2_START) problems.push(`Sentinel-2 L2A starts ${S2_START}`);
  if (useBaseline && baseline >= target) problems.push("Baseline must be before the target date");
  if (useBaseline && baseline < S2_START) problems.push(`Baseline predates Sentinel-2 L2A (${S2_START})`);

  const submit = async () => {
    if (!aoi || busy) return;
    setBusy(true);
    onBusy?.(true);
    setError(null);
    try {
      onSubmitted(await api.createJob({
        aoi_geojson: aoi, target_date: target, baseline_date: useBaseline ? baseline : null, site_name: name.trim() || "Custom AOI",
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy?.(false);
    }
  };

  return (
    <form className="grid gap-2.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Input label="Site name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
      <Checkbox checked={useBaseline} onChange={setUseBaseline}>Compare with a baseline date</Checkbox>
      {/* These can start from today's date, which can't be in the page's ready-made HTML. */}
      {inBrowser && (
        <div className="grid grid-cols-2 gap-2.5">
          <DatePicker label="Baseline date" value={baseline} min={S2_START} disabled={!useBaseline} onChange={setBaseline} />
          <DatePicker label="Target date" value={target} min={S2_START} onChange={setTarget} />
        </div>
      )}
      {problems.map((p) => <p key={p} className="text-xs text-destructive-ink">{p}</p>)}
      {error && <Note tone="danger" role="alert">{error}</Note>}
      <Button type="submit" block loading={busy} disabled={!aoi || problems.length > 0}>{submitLabel}</Button>
    </form>
  );
}
