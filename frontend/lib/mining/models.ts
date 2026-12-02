import type { JobSummary } from "./api";

/**
 * The models that can be run on an AOI, shown as cards in the ML models window (the user's request, 2026-12-02). Adding
 * one here adds its card, but it also needs its own processing in the backend, results and report: never list a model
 * that can't run. Steps must match what its code does.
 */
export interface Model {
  id: string;
  name: string;
  title: string;
  about: string;
  steps: readonly (readonly [name: string, about: string])[];
  /** Shown under the steps. */
  notes: readonly string[];
}

export const MODELS: readonly Model[] = [{
  id: "mining-activity",
  name: "Mining activity",
  title: "Land cover, change and minerals",
  about: "Maps pits, stockpiles, vegetation, water and roads, measures what changed between two dates, and flags risks.",
  // Keep the same as `core/models/mining/`.
  steps: [
    ["Land cover", "labels each 10 m pixel as vegetation, pit, overburden or stockpile, water, or roads and buildings, with a Random Forest."],
    ["Change", "measures how much each type grew or shrank, and finds new stockpiles."],
    ["Risks", "flags pit growth, new stockpiles, and vegetation loss, including near water."],
    ["Minerals", "estimates what pits and stockpiles are made of. It uses simulated hyperspectral data, so it isn't a measurement."],
    ["Evidence", "checks the images and the model's confidence, then seals everything in a PDF and a data file."],
  ],
  notes: [
    "Change and Risks need a baseline date.",
    "The model learns from rules, not surveyed sites, so its confidence isn't a measure of accuracy.",
  ],
}];

export const DEFAULT_MODEL = MODELS[0];

export const modelById = (id: string) => MODELS.find((model) => model.id === id) ?? DEFAULT_MODEL;

/** Which model made a run. Every analysis so far is Mining activity, because it's the only model the API can run. */
export const modelOf = (_run: JobSummary) => DEFAULT_MODEL.id;

export function searchModels(models: readonly Model[], search: string): Model[] {
  const text = search.trim().toLowerCase();
  return models.filter(({ name, title, about }) => `${name} ${title} ${about}`.toLowerCase().includes(text));
}
