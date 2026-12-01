"use client";

import { ChevronLeft, ScanSearch } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button, Note, Spinner } from "@/components/common";
import { showDay } from "@/lib/mining/aois";
import type { Job, JobResult } from "@/lib/mining/api";
import { fixed } from "@/lib/mining/format";
import IconButton from "../IconButton";
import KpiGrid from "../report/KpiGrid";
import RiskAlerts from "../report/RiskAlerts";
import RunCard, { runDates } from "./RunCard";
import { useRun, type Runs } from "./useAoiResults";

/** How much of the target image each type of land covers. */
function LandCover({ result }: { result: JobResult }) {
  const areas = result.land_cover_area_ha.target;
  const total = Object.values(areas).reduce((sum, area) => sum + area, 0);
  return (
    <ul className="cover-list">
      {Object.entries(result.class_legend).map(([id, { name, rgb }]) => {
        const area = areas[name] ?? 0;
        const share = total ? (area / total) * 100 : 0;
        return (
          <li key={id}>
            <span>{name}</span>
            <span className="cover-value">{fixed(area)} ha · {fixed(share)}%</span>
            <span className="cover-bar"><span style={{ width: `${share}%`, background: `rgb(${rgb.join(",")})` }} /></span>
          </li>
        );
      })}
    </ul>
  );
}

/** A summary of one run. */
function Results({ run, onMap, onOpen, onReport }: {
  run: Job; onMap: boolean; onOpen: () => void; onReport: () => void;
}) {
  const result = run.status === "SUCCESS" ? run.result : null;
  return (
    <>
      <div className="results-head">
        <h3>{run.site_name}</h3>
        <p className="muted">{runDates(run)}</p>
      </div>
      {(!onMap || result) && (
        <div className="results-actions">
          {!onMap && <Button variant="outline" size="sm" onClick={onOpen}>Show on map</Button>}
          {result && <Button variant="outline" size="sm" onClick={onReport}>Full report</Button>}
        </div>
      )}
      {result ? (
        <>
          <section aria-label="Key metrics"><KpiGrid result={result} /></section>
          <section className="results-group">
            <h3>Risk alerts</h3>
            {result.change_detection ? <RiskAlerts flags={result.risk_flags} />
              : <p className="muted">Risks weren&apos;t checked, because this analysis has no baseline date.</p>}
          </section>
          <section className="results-group">
            <h3>Land cover on {showDay(result.scenes.target.acquired)}</h3>
            <LandCover result={result} />
          </section>
        </>
      ) : run.status === "FAILED" ? (
        <>
          <p className="muted">This analysis failed, so it has no results.</p>
          {run.error && !onMap && <Note tone="danger">{run.error}</Note>}
        </>
      ) : <p className="muted">The results will appear here when the analysis finishes.</p>}
    </>
  );
}

/**
 * The sidebar of an open AOI: a card for every analysis of exactly the same area. Choosing one opens its results here.
 * Use the AOI's ID as the key, so another AOI starts again.
 */
export default function AoiResultsPanel({ name, size, job, list, onOpen, onReport, onAnalyse }: {
  name: string; size: string;
  /** The analysis on the map, whose results are shown first. Null for a saved AOI, which starts with the cards. */
  job: Job | null;
  list: Runs;
  /** Shows a run on the map. */
  onOpen: (id: string) => void;
  onReport: (id: string) => void;
  /** Opens the Analysis panel. */
  onAnalyse: () => void;
}) {
  const { runs, error, retry } = list;
  /** The run whose results are open. Null shows the cards. */
  const [chosen, setChosen] = useState<string | null>(job?.id ?? null);
  const onMap = !!job && chosen === job.id;
  const found = useRun(onMap ? null : chosen, runs?.find(({ id }) => id === chosen)?.status ?? "");
  const run = onMap ? job : found.run;

  // Moves focus with the screen: to Back, then to the card it came from.
  const root = useRef<HTMLDivElement>(null);
  const moved = useRef<string | null>(null);
  useEffect(() => {
    if (!moved.current) return;
    const card = `[data-run="${CSS.escape(moved.current)}"]`;
    if (chosen) root.current?.closest(".sidebar-body")?.scrollTo({ top: 0 });
    root.current?.querySelector<HTMLElement>(chosen ? "[data-back]" : card)?.focus();
  }, [chosen]);

  const choose = (id: string) => {
    // With a run on the map, another one's results would be beside the wrong map. So this opens both.
    if (job && id !== job.id) return onOpen(id);
    moved.current = id;
    setChosen(id);
  };
  const back = () => {
    moved.current = chosen;
    setChosen(null);
  };

  return (
    <div ref={root} className="section">
      <div className="explore-area">
        {chosen ? (
          <button type="button" className="results-back" data-back onClick={back}>
            <ChevronLeft aria-hidden /> All analyses{runs?.length ? ` (${runs.length})` : ""}
          </button>
        ) : (
          <span>
            <strong>{name}</strong>
            <span className="tabular-nums">{size}</span>
          </span>
        )}
        <div role="group" aria-label="Results actions">
          <IconButton label="Analyse this AOI" onClick={onAnalyse}><ScanSearch aria-hidden /></IconButton>
        </div>
      </div>

      {chosen ? (
        run ? <Results run={run} onMap={onMap} onOpen={() => onOpen(run.id)} onReport={() => onReport(run.id)} />
          : found.error ? (
            <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={found.retry}>Try again</Button>}>
              These results couldn&apos;t be loaded. {found.error}
            </Note>
          ) : <p className="muted index-busy" role="status"><Spinner /> Loading results…</p>
      ) : error ? (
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
            <p className="job-count">{runs.length} {runs.length === 1 ? "analysis" : "analyses"} of this area. Choose one to see its results.</p>
            <ul className="image-list" aria-label="Analyses of this area">
              {runs.map((each) => <RunCard key={each.id} run={each} onMap={each.id === job?.id} onOpen={() => choose(each.id)} />)}
            </ul>
          </>
        )}
    </div>
  );
}
