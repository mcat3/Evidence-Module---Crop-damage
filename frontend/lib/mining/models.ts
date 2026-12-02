import { useCallback, useEffect, useState } from "react";

import { request } from "./api";

/**
 * A model that can run on an AOI, as the API describes it (`GET /api/models`, from each model's manifest in
 * `core/plugins`). Only installed models are listed, so this never shows a model that can't run. A model's text comes
 * with it, so adding or removing one doesn't change this site.
 */
export interface Model {
  id: string;
  version: string;
  name: string;
  title: string;
  about: string;
  steps: readonly (readonly [name: string, about: string])[];
  /** Shown under the steps. */
  notes: readonly string[];
  /** "required": it can't run without a baseline date. "none": it doesn't use one. */
  baseline: "required" | "optional" | "none";
  /** Its own limit. The app's limit (`MAX_KM2`) still applies. */
  max_area_km2: number | null;
  /** The satellite whose images it uses, and how many days either side of each date it searches. */
  satellite: string | null;
  window_days: number | null;
  /** The numbers it reports, as keys of its result's `kpis`. */
  kpis: readonly { id: string; label: string; unit: string }[];
}

/** The built-in model. Runs from before models could be added don't say which made them, and are all this one. */
export const DEFAULT_MODEL_ID = "mining-activity";

/**
 * Models whose runs this site can put on the map and report in full (`JobReport`, `LayerPanel`). Any other model's run
 * shows its outline on the map and the numbers and files its manifest declares (`ModelResults`).
 */
const FULL_VIEWS: ReadonlySet<string> = new Set([DEFAULT_MODEL_ID]);
export const hasFullView = (modelId: string) => FULL_VIEWS.has(modelId);

/** Which model made a run. */
export const modelOf = (run: { model_id?: string | null }) => run.model_id ?? DEFAULT_MODEL_ID;

/** Models only change when the API restarts, so one list is shared by the whole page. Cleared after an error. */
let listed: Promise<Model[]> | null = null;
function fetchModels(): Promise<Model[]> {
  if (!listed) {
    listed = request<Model[]>("/models");
    listed.catch(() => { listed = null; });
  }
  return listed;
}

/** The installed models. Null while they load, or if they couldn't be loaded. */
export function useModels() {
  const [models, setModels] = useState<Model[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setError(null);
    fetchModels().then(
      (found) => { if (current) setModels(found); },
      (e: Error) => { if (current) setError(e.message); });
    return () => { current = false; };
  }, [attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { models, error, retry };
}

/** The sentence about images and area size under a model's steps. */
export function modelInputs(model: Model, appLimit: number): string {
  const limit = Math.min(appLimit, model.max_area_km2 ?? appLimit);
  const images = model.satellite
    ? `It uses ${model.satellite} images${model.window_days ? ` from up to ${model.window_days} days before or after each date` : ""}, for`
    : "It works on";
  return `${images} areas up to ${limit} km².`;
}

export function searchModels(models: readonly Model[], search: string): Model[] {
  const text = search.trim().toLowerCase();
  return models.filter(({ name, title, about }) => `${name} ${title} ${about}`.toLowerCase().includes(text));
}
