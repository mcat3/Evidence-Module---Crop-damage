import { ScanSearch } from "lucide-react";

import { Button, Note, Spinner } from "@/components/common";
import IconButton from "../IconButton";
import RunCard from "./RunCard";
import type { Runs } from "./useAoiResults";

/** The first sidebar of an open AOI: a card for every analysis of exactly the same area. Results open in the second. */
export default function RunsPanel({ name, size, list, onMap, chosen, onChoose, onAnalyse }: {
  name: string; size: string;
  list: Runs;
  /** The analysis on the map. Null for a saved AOI. */
  onMap: string | null;
  /** The run whose results are open. */
  chosen: string | null;
  onChoose: (id: string) => void;
  /** Opens the Analysis panel. */
  onAnalyse: () => void;
}) {
  const { runs, error, retry } = list;
  return (
    <section className="section" aria-label="Analyses">
      <div className="explore-area">
        <span>
          <strong>{name}</strong>
          <span className="tabular-nums">{size}</span>
        </span>
        <div role="group" aria-label="AOI actions">
          <IconButton label="Analyse this AOI" onClick={onAnalyse}><ScanSearch aria-hidden /></IconButton>
        </div>
      </div>
      {error ? (
        <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={retry}>Try again</Button>}>
          This area&apos;s analyses couldn&apos;t be loaded. {error}
        </Note>
      ) : !runs ? <p className="muted index-busy" role="status"><Spinner /> Loading analyses…</p>
        : runs.length === 0 ? (
          <div className="results-empty">
            <p className="muted">This exact area hasn&apos;t been analysed yet.</p>
            <Button variant="outline" size="sm" icon={<ScanSearch aria-hidden />} onClick={onAnalyse}>Open Analysis</Button>
          </div>
        ) : (
          <>
            <p className="job-count">{runs.length} {runs.length === 1 ? "analysis" : "analyses"} of this area. Choose one to see its results. Start times are in UTC.</p>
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
