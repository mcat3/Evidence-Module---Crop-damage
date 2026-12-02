import { DownloadSimple, File } from "@phosphor-icons/react";

import { artifactUrl, type Artifact, type Job } from "@/lib/mining/api";
import { bytes, fixed, shortHash } from "@/lib/mining/format";
import type { Model } from "@/lib/mining/models";
import { Rows, Section } from "@/components/workspace/report";
import Tag from "@/components/workspace/Tag";

/** What every model's result has (`build_result` in core/plugins/contract.py). */
interface ModelResult {
  kpis?: Record<string, unknown>;
  artifacts?: Record<string, Artifact>;
}

function value(found: unknown, unit: string): string {
  if (found === null || found === undefined) return "Not measured";
  if (typeof found === "number") {
    return `${Number.isInteger(found) ? found.toLocaleString() : fixed(found)}${unit ? (unit === "%" ? "%" : ` ${unit}`) : ""}`;
  }
  return typeof found === "object" ? JSON.stringify(found) : String(found);
}

/**
 * The results of a model this site has no full report for (`hasFullView`): the numbers its manifest declares, and its
 * files. `model` is null if it has since been removed; its numbers are then shown by their keys.
 */
export default function ModelResults({ job, model }: { job: Job; model: Model | null }) {
  const result = (job.result ?? {}) as ModelResult;
  const kpis = result.kpis ?? {};
  const declared = model?.kpis ?? [];
  const known = new Set(declared.map(({ id }) => id));
  const rows: [string, string][] = [
    ...declared.map(({ id, label, unit }): [string, string] => [label, value(kpis[id], unit)]),
    ...Object.entries(kpis).filter(([id]) => !known.has(id)).map(([id, found]): [string, string] => [id, value(found, "")]),
  ];
  const files = Object.entries(result.artifacts ?? {}).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className="report">
      <div className="report-tags">
        <Tag>{model ? `${model.name} ${model.version}` : `${job.model_id ?? "Unknown model"} · not installed`}</Tag>
      </div>

      <Section title="Key metrics">
        {rows.length ? <Rows rows={rows} /> : <p className="muted">This model didn&apos;t report any numbers.</p>}
      </Section>

      <Section title="Evidence" aside="SHA-256">
        {job.evidence_sha256 && <Rows rows={[["Evidence package", <span key="hash" className="mono">{shortHash(job.evidence_sha256, 16)}</span>]]} />}
        <div className="downloads">
          {files.map(([name, file]) => (
            <a key={name} className="download" href={artifactUrl(job.id, name, true)} download>
              <File aria-hidden />
              <span className="dl-text">
                <strong>{name}</strong>
                <small>{bytes(file.bytes)} · SHA-256 {file.sha256.slice(0, 10)}…</small>
              </span>
              <DownloadSimple aria-hidden />
            </a>
          ))}
        </div>
        <p className="fineprint">
          These files can be downloaded and their SHA-256 checked, but this site can only verify the evidence of models it
          has a full report for.
        </p>
      </Section>
    </div>
  );
}
