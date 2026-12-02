

import { MagnifyingGlassPlus } from "@phosphor-icons/react";
import { Button, Note, Spinner } from "@/components/common";
import RunCard from "./RunCard";
import type { ReactNode } from "react";
import type { Model } from "@/lib/mining/models";
import type { Runs } from "./useAoiResults";

/** The first sidebar of an open AOI: a card for every analysis of exactly the same area. Results open in the second. */
export default function RunsPanel({ name, menu, size, model, modelName, list, onMap, chosen, onChoose, unavailable, onAnalyse }: {
  name: string; size: string;
  /** More actions for this AOI. */
  menu: ReactNode;
  /** The model whose runs are listed, and which Run analysis runs. Chosen in the ML models window. Null while models load. */
  model: Model | null;
  /** Its name, or what to say instead: it's loading, or no longer installed. */
  modelName: string;
  /** Its runs only. */
  list: Runs;
  /** The analysis on the map. Null for a saved AOI. */
  onMap: string | null;
  /** The run whose results are open. */
  chosen: string | null;
  onChoose: (id: string) => void;
  /** Why this AOI can't be analysed. Null if it can. */
  unavailable: string | null;
  /** Opens the form. Gets the button, so focus can go back to it. */
  onAnalyse: (button: HTMLElement) => void;
}) {
  const { runs, error, retry } = list;
  return (
    <section className="section" aria-label="Analyses">
      {/* Above the area's name, with no icon (the user's choice, 2026-12-02). */}
      <p className="runs-model"><span className="sr-only">Model: </span>{modelName}</p>
      <div className="explore-area runs-head">
        <span>
          <span className="runs-name"><h2>{name}</h2>{menu}</span>
          <span className="tabular-nums">{size}</span>
        </span>
        {!unavailable && model && (
          // Labelled, because it's the only way to start an analysis, and grey, not blue (both the user's choice).
          <Button variant="secondary" size="sm" icon={<MagnifyingGlassPlus aria-hidden />} aria-haspopup="dialog" onClick={(e) => onAnalyse(e.currentTarget)}>
            Run analysis
          </Button>
        )}
      </div>
      {unavailable && <p className="muted">{unavailable}</p>}
      {error ? (
        <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={retry}>Try again</Button>}>
          This area&apos;s analyses couldn&apos;t be loaded. {error}
        </Note>
      ) : !runs ? <p className="muted index-busy" role="status"><Spinner /> Loading analyses…</p>
        : runs.length === 0 ? (
          !unavailable && <p className="muted">This exact area hasn&apos;t been analysed with {model?.name ?? "this model"} yet.</p>
        ) : (
          <>
            <p className="job-count">{runs.length} {model ? `${model.name} ` : ""}{runs.length === 1 ? "analysis" : "analyses"} of this area. Choose one to see its results. Start times are in UTC.</p>
            <ul className="image-list" aria-label="Analyses of this area">
              {runs.map((run) => (
                <RunCard key={run.id} run={run} onMap={run.id === onMap} chosen={run.id === chosen} onOpen={() => onChoose(run.id)} />
              ))}
            </ul>
          </>
        )}
    </section>
  );
}
