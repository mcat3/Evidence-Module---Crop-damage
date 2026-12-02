"use client";

import { Brain, Info, MagnifyingGlass } from "@phosphor-icons/react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button, Note, Spinner } from "@/components/common";
import { MAX_KM2 } from "@/lib/mining/analysis";
import { hasFullView, modelInputs, searchModels, type Model } from "@/lib/mining/models";

/** What a model does, step by step. Also used in the Run analysis form. */
export function ModelSteps({ model }: { model: Model }) {
  return (
    <>
      <ul className="grid gap-1.5 text-muted-foreground">
        {model.steps.map(([name, about]) => <li key={name}><span className="font-medium text-foreground">{name}</span> {about}</li>)}
      </ul>
      {model.notes.map((note) => <p key={note} className="text-muted-foreground">{note}</p>)}
      <p className="text-muted-foreground">{modelInputs(model, MAX_KM2)}</p>
    </>
  );
}

function ModelRow({ model, picture, chosen, onChoose }: { model: Model; picture: string | null; chosen: boolean; onChoose: () => void }) {
  return (
    <li className="index-row" data-shown={chosen}>
      <button type="button" className="index-open" aria-pressed={chosen} onClick={onChoose} aria-label={`${model.name}, ${model.title}`}>
        <span className="index-preview model-preview" style={picture ? { backgroundImage: `url("${picture}")` } : undefined}>
          {!picture && <Brain aria-hidden />}
        </span>
        <span className="index-text">
          <strong>{model.name}</strong>
          <span>{model.title}</span>
          <small>{model.about}</small>
        </span>
      </button>
      <Popover>
        <PopoverTrigger className="index-info tool-button" aria-label={`About ${model.name}`} title={`About ${model.name}`}>
          <Info aria-hidden />
        </PopoverTrigger>
        <PopoverContent align="end" className="grid w-80 gap-2 p-4 text-xs" aria-label={`About ${model.name}`}>
          <strong className="font-medium">{model.title}</strong>
          <ModelSteps model={model} />
        </PopoverContent>
      </Popover>
    </li>
  );
}

/**
 * The ML models window, laid out like Visualization. Choosing a model shows its runs in the left sidebar, where it can be run.
 * `picture` is the land cover of the analysis on the map, if there is one.
 */
export default function ModelsPanel({ models, error, onRetry, picture, chosen, onChoose }: {
  /** The installed models (`useModels`). Null while they load, or after an error. */
  models: readonly Model[] | null; error: string | null; onRetry: () => void;
  picture: string | null; chosen: string; onChoose: (model: Model) => void;
}) {
  const [search, setSearch] = useState("");
  if (!models) {
    return error ? (
      <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}>
        The models couldn&apos;t be loaded. {error}
      </Note>
    ) : <p className="muted index-busy" role="status"><Spinner /> Loading models…</p>;
  }
  const found = searchModels(models, search);
  return (
    <>
      <label className="index-search">
        <MagnifyingGlass aria-hidden />
        <input type="search" aria-label="Search models" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <p className="muted">
        {search.trim() ? `${found.length} of ${models.length}` : models.length} {models.length === 1 ? "model" : "models"} that can run on
        this AOI. Choose one to see its runs in the sidebar, and to run it.
      </p>
      <ul className="index-list" aria-label="Models">
        {found.map((model) => (
          <ModelRow key={model.id} model={model} picture={hasFullView(model.id) ? picture : null} chosen={model.id === chosen} onChoose={() => onChoose(model)} />
        ))}
      </ul>
      {!found.length && <p className="muted">No models match your search.</p>}
    </>
  );
}
