import { Badge, Button, Note, type Tone } from "@/components/common";
import type { Job, JobState } from "@/lib/mining/api";

const STAGES = [
  { match: "Queued", label: "Queued for worker" },
  { match: "Stage 1", label: "STAC search & ingestion" },
  { match: "Stage 2", label: "Spectral indices & composites" },
  { match: "Stage 3: Random Forest", label: "Random Forest classification" },
  { match: "Stage 3: change", label: "Change detection & risk patterns" },
  { match: "Stage 3: SAM", label: "SAM hyperspectral tagging" },
  { match: "Stage 4", label: "Validation & uncertainty audit" },
  { match: "Stage 5", label: "Evidence packaging (SHA-256 + PDF)" },
  { match: "Uploading", label: "Publishing to object storage" },
];

const STATE_BADGE: Record<JobState, Tone> = {
  PENDING: "primary", RUNNING: "primary", SUCCESS: "success", FAILED: "danger",
};

function stageIndex(job: Job): number {
  if (job.status === "SUCCESS") return STAGES.length;
  if (!job.stage || job.status === "PENDING") return 0;
  const i = STAGES.findIndex((s) => job.stage!.startsWith(s.match));
  return i < 0 ? 0 : i;
}

/** A running or finished analysis, and how far it has got. */
export default function RunProgress({ run, onOpen, onDismiss }: { run: Job; onOpen: () => void; onDismiss: () => void }) {
  const idx = stageIndex(run);
  const failed = run.status === "FAILED";
  return (
    <section className="panel run">
      <header className="panel-head">
        <h3>{run.site_name}</h3>
        <Badge tone={STATE_BADGE[run.status]}>{run.status}</Badge>
      </header>
      <ol className="stages">
        {STAGES.map((s, i) => {
          const state = failed && i === idx ? "failed" : i < idx ? "done" : i === idx && !failed ? "active" : "todo";
          return (
            <li key={s.label} className={state}>
              <span className="stage-dot" aria-hidden>{state === "done" ? "✓" : state === "failed" ? "✕" : ""}</span>
              {s.label}
            </li>
          );
        })}
      </ol>
      {failed && <Note tone="danger" role="alert">{run.error}</Note>}
      <div className="run-actions">
        {run.status === "SUCCESS" && <Button size="sm" onClick={onOpen}>Open results</Button>}
        {(failed || run.status === "SUCCESS") && <Button variant="outline" size="sm" onClick={onDismiss}>Dismiss</Button>}
      </div>
    </section>
  );
}
