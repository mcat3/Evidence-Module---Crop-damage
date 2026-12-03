"use client";

import type { Polygon } from "geojson";
import { useState } from "react";

import { Button, Checkbox, Input } from "@/components/common";
import DatePicker from "@/components/DatePicker";
import { todayIso } from "@/lib/dates";
import { useToast } from "@/lib/notify";
import { MAX_KM2, S2_START } from "@/lib/mining/analysis";
import { api, type Job } from "@/lib/mining/api";
import { fixed, polygonAreaKm2, shiftYears } from "@/lib/mining/format";
import type { Model } from "@/lib/mining/models";

/** Sets an analysis's name and dates, then starts it. Only shown after a click, so it can use today's date. */
export default function AnalysisForm({ model, aoi, name: firstName, target: firstTarget, baseline: firstBaseline, onBusy, onSubmitted }: {
  /** The model that will run. Its own rules about the baseline and area apply. */
  model: Model;
  aoi: Polygon;
  /** What the form starts with. A null baseline means there's nothing to compare with. */
  name: string; target: string; baseline: string | null;
  onBusy: (busy: boolean) => void;
  onSubmitted: (job: Job) => void;
}) {
  const today = todayIso();
  const [name, setName] = useState(firstName);
  const [target, setTarget] = useState(firstTarget);
  const [baseline, setBaseline] = useState(firstBaseline ?? shiftYears(firstTarget, -2));
  const [baselineChoice, setUseBaseline] = useState(firstBaseline !== null);
  const useBaseline = model.baseline === "required" || (model.baseline === "optional" && baselineChoice);
  const limit = Math.min(MAX_KM2, model.max_area_km2 ?? MAX_KM2);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useToast(error); // the form stays open, so it can be sent again

  const km2 = polygonAreaKm2(aoi);
  const problems: string[] = [];
  if (km2 > limit) problems.push(`AOI is ${fixed(km2)} km²; the limit is ${limit} km²`);
  if (target > today) problems.push("Target date cannot be in the future");
  if (target < S2_START) problems.push(`Sentinel-2 L2A starts ${S2_START}`);
  if (useBaseline && baseline >= target) problems.push("Baseline must be before the target date");
  if (useBaseline && baseline < S2_START) problems.push(`Baseline predates Sentinel-2 L2A (${S2_START})`);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    onBusy(true);
    setError(null);
    try {
      onSubmitted(await api.createJob({
        aoi_geojson: aoi, target_date: target, baseline_date: useBaseline ? baseline : null, site_name: name.trim() || "Custom AOI",
        model_id: model.id,
      }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      onBusy(false);
    }
  };

  return (
    <form className="grid gap-2.5" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Input label="Site name" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
      {model.baseline === "optional" && <Checkbox checked={useBaseline} onChange={setUseBaseline}>Compare with a baseline date</Checkbox>}
      <div className="grid grid-cols-2 gap-2.5">
        {model.baseline !== "none" && (
          <DatePicker label="Baseline date" value={baseline} min={S2_START} disabled={!useBaseline} onChange={setBaseline} />
        )}
        <DatePicker label="Target date" value={target} min={S2_START} onChange={setTarget} />
      </div>
      {problems.map((p) => <p key={p} className="text-xs text-destructive-ink">{p}</p>)}
      <Button type="submit" block loading={busy} disabled={problems.length > 0}>Run analysis</Button>
    </form>
  );
}
