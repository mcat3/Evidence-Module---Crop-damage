"use client";

import { X } from "lucide-react";
import { useEffect, useRef } from "react";

import { Button, Note, Spinner } from "@/components/common";
import { showDay } from "@/lib/mining/aois";
import type { Job, JobResult, JobState } from "@/lib/mining/api";
import { fixed } from "@/lib/mining/format";
import IconButton from "../IconButton";
import KpiGrid from "../report/KpiGrid";
import RiskAlerts from "../report/RiskAlerts";
import { runDates } from "./RunCard";
import { useRun } from "./useAoiResults";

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

/** The second sidebar of an open AOI: one run's results, beside the cards. Use the run's ID as the key. */
export default function ResultsSidebar({ id, status, job, takeFocus, onOpen, onReport, onClose }: {
  id: string;
  /** From the list of runs, so the results load when it finishes. */
  status: JobState | undefined;
  /** The analysis on the map. Null for a saved AOI. */
  job: Job | null;
  /** True if the user chose this run, so focus should move here. */
  takeFocus: boolean;
  /** Shows the run on the map. */
  onOpen: () => void;
  onReport: () => void;
  onClose: () => void;
}) {
  const onMap = job?.id === id;
  const found = useRun(onMap ? null : id, status ?? "");
  const run = onMap ? job : found.run;
  // Not the close button, because focusing that would show its tooltip.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (takeFocus) heading.current?.focus(); // on phones, this also scrolls to the results
  }, [takeFocus, onMap]);

  return (
    <section id="results-sidebar" className="sidebar results-sidebar" aria-label="Results">
      <header className="sidebar-head">
        <h3 ref={heading} tabIndex={-1} className="outline-none">Results</h3>
        <div className="sidebar-tools">
          <IconButton label="Close results" onClick={onClose}><X aria-hidden /></IconButton>
        </div>
      </header>
      <div className="sidebar-body">
        {run ? <Results run={run} onMap={onMap} onOpen={onOpen} onReport={onReport} />
          : found.error ? (
            <Note tone="danger" role="alert" action={<Button variant="outline" size="sm" onClick={found.retry}>Try again</Button>}>
              These results couldn&apos;t be loaded. {found.error}
            </Note>
          ) : <p className="muted index-busy" role="status"><Spinner /> Loading results…</p>}
      </div>
    </section>
  );
}
