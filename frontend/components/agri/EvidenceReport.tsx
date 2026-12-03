"use client";

import {
  ArrowSquareOut, ChartBar, ClipboardText, CloudRain, DownloadSimple, FileCode, Fingerprint, GridFour, Info, MapTrifold, Planet,
  Plant, Scales, Stack, WarningDiamond,
} from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";

import { Button, Modal } from "@/components/common";
import { Rows, Section } from "@/components/workspace/report";
import Tag from "@/components/workspace/Tag";
import {
  api, dossierUrl, errorMessage, isNotMeasured, type ApiResult, type Envelope, type Evidence, type FeatureRow,
  type VerifyBody,
} from "@/lib/agri/api";
import { FEATURE_GROUPS, METRICS, fmt, signed } from "@/lib/agri/format";
import { Acquisitions, Audit, DamageStats, ParcelDetails, PredictionNotes, Weather } from "./EvidenceDetails";
import { MeasuredValue, NotMeasuredBadge, Unit } from "./NotMeasured";

function Tile({ label, note, children }: { label: string; note: ReactNode; children: ReactNode }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{children}</div>
      <div className="kpi-note">{note}</div>
    </div>
  );
}

/** The key numbers: one box, with lines between them. */
function Summary({ evidence }: { evidence: Evidence }) {
  const prediction = evidence.parcel_prediction;
  const spread = prediction.tree_ensemble_spread_pct;
  const feature = (name: string) => evidence.features.find((row) => row.name === name);
  const rainfall = feature("precip_anomaly_pct");
  const total = feature("precip_cum_mm");
  const truth = evidence.parcel_ground_truth_metrics;
  const threshold = prediction.meets_33pct_loss_threshold;
  return (
    <div className="kpi-grid agri-kpis">
      <Tile label="Parcel crop damage" note={spread ? `Tree spread ${fmt(spread.p10, 1)}–${fmt(spread.p90, 1)}%` : "Prediction withheld"}>
        <MeasuredValue value={prediction.damage_pct} unit="%" digits={1} />
      </Tile>
      <Tile label="Estimated yield loss" note={`Reference yield ${fmt(prediction.reference_yield_t_ha)} t/ha (indicative)`}>
        <MeasuredValue value={prediction.estimated_yield_loss_t_ha} unit="t/ha" digits={3} />
      </Tile>
      <Tile label="≥ 33% loss threshold" note="SDRF/NDRF input subsidy">
        {isNotMeasured(threshold) ? <NotMeasuredBadge value={threshold} />
          : <Tag tone={threshold ? "bad" : "plain"}>{threshold ? "Met" : "Not met"}</Tag>}
      </Tile>
      {rainfall && (
        <Tile label="Rainfall vs 10-yr normal"
          note={total?.status === "MEASURED" ? `${fmt(total.value, 0)} mm in the window` : "Window total not measured"}>
          {rainfall.status === "MEASURED" ? <>{signed(rainfall.value)}<Unit>%</Unit></> : <NotMeasuredBadge value={rainfall} />}
        </Tile>
      )}
      <Tile label="Feature coverage" note={`${evidence.missingness.not_measured} NOT MEASURED (${fmt(100 * (evidence.missingness.missingness_rate
        ?? evidence.missingness.not_measured / evidence.missingness.features_total), 1)}%)`}>
        {evidence.missingness.measured}<Unit>/ {evidence.missingness.features_total}</Unit>
      </Tile>
      <Tile label="Parcel ground-truth error" note={isNotMeasured(truth) ? "No field measurement" : "Vs supplied harvest loss"}>
        {isNotMeasured(truth) ? <NotMeasuredBadge value={truth} /> : <>{fmt(truth.absolute_error_pct_points, 2)}<Unit>pp</Unit></>}
      </Tile>
    </div>
  );
}

/** The 17 features, in their three groups. Missing ones say NOT MEASURED with their reason, never a blank. */
function Features({ features }: { features: FeatureRow[] }) {
  return (
    <div className="feature-groups">
      {FEATURE_GROUPS.map(([group, label]) => {
        const rows = features.filter((row) => row.group === group);
        const missing = rows.filter((row) => row.status === "NOT_MEASURED").length;
        return (
          <div key={group} className="feature-group" role="group" aria-label={label}>
            <p className="feature-group-head">
              <span>{label}</span>
              <span className="muted">{missing ? `${rows.length - missing}/${rows.length} measured` : "All measured"}</span>
            </p>
            <dl className="report-rows">
              {rows.map((row) => (
                <div key={row.name} className="feature-row" data-missing={row.status === "NOT_MEASURED" || undefined}>
                  <dt><span className="feature-index">{row.index}</span> <code>{row.name}</code></dt>
                  <dd>
                    {row.status === "MEASURED" ? <span>{fmt(row.value, 4)}<Unit>{row.unit}</Unit></span> : (
                      <span className="grid gap-1">
                        <NotMeasuredBadge value={row} />
                        {row.detail && <span className="muted">{row.detail}</span>}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </div>
  );
}

/** Calibration metrics, with the simulated-labels notice right beside them (required: see CLAUDE.md), then ground truth. */
function Validation({ evidence }: { evidence: Evidence }) {
  const holdout = evidence.calibration_holdout_metrics;
  const imputed = holdout.request_pattern_metrics.imputed_features;
  const truth = evidence.parcel_ground_truth_metrics;
  const value = (v: number | undefined) => (v == null ? "—" : fmt(v));
  return (
    <>
      <div className="report-summary" data-testid="simulation-notice">
        <p><Tag tone="warn">Simulated labels</Tag></p>
        <p><strong>Calibration simulation notice: these metrics are NOT real-world field accuracy.</strong></p>
        <p className="muted">Label provenance: <code>{holdout.label_provenance}</code>. {(holdout.limitations ?? []).join(" ")}</p>
      </div>
      <p className="feature-group-head"><code>calibration_holdout_metrics</code></p>
      <table className="metric-table" aria-label="Held-out evaluation">
        <thead>
          <tr><th scope="col">Metric</th><th scope="col">All 17 measured</th><th scope="col">This request</th></tr>
        </thead>
        <tbody>
          {METRICS.map(([key, label]) => (
            <tr key={key}>
              <th scope="row">{label}</th>
              <td>{value(holdout.complete_feature_metrics[key])}</td>
              <td>{value(holdout.request_pattern_metrics[key])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fineprint">
        &ldquo;This request&rdquo; uses this assessment&apos;s missing features
        ({imputed.length ? `imputed: ${imputed.join(", ")}` : "no imputation"}). {holdout.split.method}. Held-out
        locations: {holdout.split.test_locations.join(", ")}
        {holdout.split.test_fraction_of_locations != null && ` (${fmt(holdout.split.test_fraction_of_locations * 100, 0)}% of locations)`}.
        {holdout.split.train_locations?.length ? ` Training locations: ${holdout.split.train_locations.join(", ")}.` : ""}
        {holdout.definitions.units && ` Units: ${holdout.definitions.units}.`} NRMSE: {holdout.definitions.nrmse}. MBE: {holdout.definitions.mbe}.
      </p>
      {holdout.metrics_by_missingness_pattern && (
        <details className="weather-table">
          <summary>Metrics for every missingness pattern ({Object.keys(holdout.metrics_by_missingness_pattern).length})</summary>
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Metrics for every missingness pattern, scrolls sideways">
          <table className="metric-table pattern-table" aria-label="Metrics for every missingness pattern">
            <thead>
              <tr><th scope="col">Pattern</th>{METRICS.map(([key, label]) => <th key={key} scope="col">{label.replace(/ \(.*\)/, "")}</th>)}</tr>
            </thead>
            <tbody>
              {Object.entries(holdout.metrics_by_missingness_pattern).map(([name, m]) => (
                <tr key={name}>
                  <th scope="row"><code>{name}</code></th>
                  {METRICS.map(([key]) => <td key={key}>{value(m[key])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          <p className="fineprint">MAE, RMSE and MBE in percentage points; NRMSE in %.</p>
        </details>
      )}
      <p className="feature-group-head"><code>parcel_ground_truth_metrics</code></p>
      {isNotMeasured(truth) ? (
        <div className="grid gap-1">
          <NotMeasuredBadge value={truth} />
          {truth.detail && <p className="muted">{truth.detail}</p>}
          <p className="muted">
            Supply <code>ground_truth_loss_pct</code> from a post-harvest crop-cutting experiment to compute it.
          </p>
        </div>
      ) : (
        <Rows rows={[
          ["Ground-truth loss (supplied)", `${fmt(truth.ground_truth_loss_pct)}%`],
          ["Predicted loss", `${fmt(truth.predicted_loss_pct)}%`],
          ["Absolute error", `${fmt(truth.absolute_error_pct_points)} pp`],
          ...(truth.signed_error_pct_points != null
            ? [["Signed error (predicted − truth)", `${fmt(truth.signed_error_pct_points)} pp`] as [string, ReactNode]] : []),
          ["RMSE / R² / NRMSE", <NotMeasuredBadge key="nm" value={truth.rmse_r2_nrmse} />],
        ]} />
      )}
    </>
  );
}

/** Checks kept by job until the page is refreshed, because closing the results removes this panel. */
const checked = new Map<string, ApiResult<VerifyBody>>();

function VerifyResult({ result: { status, body } }: { result: ApiResult<VerifyBody> }) {
  if (!body.checks) {
    return (
      <div className="verify-line" data-ok="false">
        <Tag tone="bad">Error</Tag>
        <div><strong>Verification could not run</strong><span>HTTP {status || "no response"}: {errorMessage(body)}</span></div>
      </div>
    );
  }
  return (
    <>
      <div className="verify-line" data-ok={!!body.verified}>
        <Tag tone={body.verified ? "good" : "bad"}>{body.verified ? "VERIFIED" : "VERIFICATION FAILED"}</Tag>
        <div>
          <strong>{body.verified ? "SHA-256 and signature match" : "Integrity check failed"}</strong>
          <span>HTTP {status} · checked {body.checked_at}</span>
        </div>
      </div>
      <ul className="check-list">
        {Object.entries(body.checks).map(([name, passed]) => (
          <li key={name}><code>{name}</code><Tag tone={passed ? "good" : "bad"}>{passed ? "Passed" : "Failed"}</Tag></li>
        ))}
      </ul>
      <p className="fineprint">Recomputed SHA-256 <code>{body.recomputed_sha256}</code></p>
      <p className="fineprint">Database SHA-256 <code>{body.database_sha256}</code></p>
    </>
  );
}

function download(envelope: Envelope) {
  const { job_id } = envelope.package.job;
  const href = URL.createObjectURL(new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" }));
  const link = Object.assign(document.createElement("a"), { href, download: `agriculture-reports-evidence-${job_id}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function Integrity({ envelope }: { envelope: Envelope }) {
  const { job_id } = envelope.package.job;
  const [verifying, setVerifying] = useState(false);
  const [result, setResult] = useState<ApiResult<VerifyBody> | null>(() => checked.get(job_id) ?? null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const hash = envelope.integrity?.package_sha256;

  const verify = async () => {
    checked.delete(job_id); // an old result must not look like this check's
    setResult(null);
    setVerifying(true);
    const next = await api.verify(job_id);
    checked.set(job_id, next);
    setResult(next);
    setVerifying(false);
  };

  return (
    <div className="integrity">
      {hash && (
        <div className="hash-row">
          <span className="hash-label">Evidence package SHA-256</span>
          <code className="hash mono" title={hash}><span className="mono">{hash}</span></code>
        </div>
      )}
      <Button block variant="outline" onClick={verify} loading={verifying} icon={<Fingerprint aria-hidden />}>
        Verify integrity
      </Button>
      <div aria-live="polite" className="verify-result" data-testid="verification">{result && <VerifyResult result={result} />}</div>
      <div className="downloads">
        <a className="download" href={dossierUrl(job_id)} target="_blank" rel="noopener noreferrer">
          <ClipboardText aria-hidden />
          <span className="dl-text"><strong>HTML Evidence Dossier</strong><small>Printable, opens in a new tab</small></span>
          <ArrowSquareOut aria-hidden />
        </a>
        <button type="button" className="download" aria-haspopup="dialog" onClick={() => setJsonOpen(true)}>
          <FileCode aria-hidden />
          <span className="dl-text"><strong>Inspect JSON</strong><small>The signed evidence package</small></span>
        </button>
        <button type="button" className="download" onClick={() => download(envelope)}>
          <FileCode aria-hidden />
          <span className="dl-text"><strong>Download JSON</strong><small>agriculture-reports-evidence-{job_id.slice(0, 8)}….json</small></span>
          <DownloadSimple aria-hidden />
        </button>
      </div>
      <Modal open={jsonOpen} title="JSON evidence package" onClose={() => setJsonOpen(false)}
        actions={<Button size="sm" variant="outline" onClick={() => download(envelope)}>Download</Button>}>
        {jsonOpen && <pre>{JSON.stringify(envelope, null, 2)}</pre>}
      </Modal>
    </div>
  );
}

/**
 * The whole evidence report, in the results sidebar and on the Export A4 page. Flat sections with thin lines, like
 * Mining's results. Render with `key={job_id}` so nothing carries over to another job.
 */
export default function EvidenceReport({ envelope, printed }: { envelope: Envelope; printed?: boolean }) {
  const { evidence, job } = envelope.package;
  const missing = evidence.missingness.not_measured;
  return (
    <article className="report" data-testid={printed ? undefined : "evidence"} data-job={job.job_id}>
      <div className="report-tags">
        <Tag tone="info">{job.source === "demo_seed" ? "Demo" : "Live"}</Tag>
        <Tag>Sentinel-2 · Sentinel-1 · Open-Meteo</Tag>
        <Tag>{job.crop_type} (declared)</Tag>
      </div>
      {/* The dossier's header: what this package is, when it was made, and whether it was intact when served. */}
      <div className="report-summary dossier-head">
        {evidence.case?.title && <p><strong>{evidence.case.title}</strong></p>}
        <p className="muted">
          {[envelope.package.package_type, evidence.schema_version].filter(Boolean).join(" · ")}
          {evidence.generated_at && ` · generated ${evidence.generated_at.replace("T", " ").replace("+00:00", " UTC")}`}
        </p>
        {envelope.verification && (
          <p className="flex flex-wrap items-center gap-2">
            Package integrity
            <Tag tone={envelope.verification.verified ? "good" : "bad"}>
              {envelope.verification.verified ? "VERIFIED" : "VERIFICATION FAILED"}
            </Tag>
            <span className="muted">
              SHA-256 recomputed and compared with the database record
              {envelope.integrity?.signature && <>; HMAC key <code>{envelope.integrity.signature.key_id}</code></>}.
            </span>
          </p>
        )}
      </div>
      <Section title="Key metrics" icon={ChartBar}>
        <Summary evidence={evidence} />
        <PredictionNotes evidence={evidence} />
      </Section>
      <Section title="Parcel & land cover" icon={MapTrifold}>
        <ParcelDetails evidence={evidence} crop={job.crop_type} aoi={envelope.package.canonical_aoi} />
      </Section>
      <Section title="Pixel-level damage" icon={GridFour}>
        <DamageStats damage={evidence.pixel_level_damage} />
      </Section>
      <Section title="17-feature evidence vector" icon={Stack}
        aside={missing ? <Tag tone="missing">{missing} NOT MEASURED</Tag> : "All measured"}>
        <Features features={evidence.features} />
        <p className="fineprint">
          NOT MEASURED features are imputed with per-crop calibration medians <em>for inference only</em> and are never
          reported as values.
        </p>
      </Section>
      <Section title="NOT MEASURED audit" icon={WarningDiamond}>
        <Audit evidence={evidence} />
      </Section>
      <Section title="Sensor acquisitions" icon={Planet}>
        <Acquisitions evidence={evidence} aoi={envelope.package.canonical_aoi} />
      </Section>
      <Section title="Weather & soil timeline" icon={CloudRain}>
        <Weather evidence={evidence} />
      </Section>
      <Section title="Model validation" icon={Scales}>
        <Validation evidence={evidence} />
      </Section>
      {!printed && (
        <Section title="Evidence & integrity" icon={Fingerprint}>
          <Integrity envelope={envelope} />
        </Section>
      )}
      <Section title="Assessment & package seal" icon={Plant}>
        <Rows rows={[
          ["Job", <span key="id"><code>{job.job_id}</code> · source {job.source}</span>],
          ...(job.supersedes_job_id ? [["Supersedes", <code key="sup">{job.supersedes_job_id}</code>] as [string, ReactNode]] : []),
          ["Crop (declared)", job.crop_type],
          ["Baseline → target", `${job.baseline_date} → ${job.target_date}`],
          ["Area", `${fmt(job.aoi_area_ha, 2)} ha`],
          ["request_fingerprint", <code key="fp">{job.request_fingerprint}</code>],
          ...(envelope.integrity ? [["package_sha256", <code key="sha">{envelope.integrity.package_sha256}</code>] as [string, ReactNode]] : []),
          ...(envelope.integrity?.signature ? [[
            `Signature (${envelope.integrity.signature.algorithm}, ${envelope.integrity.signature.key_id})`,
            <code key="sig">{envelope.integrity.signature.value}</code>,
          ] as [string, ReactNode]] : []),
          ...(evidence.payload_sha256 ? [["Evidence payload_sha256", <code key="payload">{evidence.payload_sha256}</code>] as [string, ReactNode]] : []),
          ...(envelope.integrity?.canonicalization ? [["Canonicalization", envelope.integrity.canonicalization] as [string, ReactNode]] : []),
        ]} />
      </Section>
      <Section title="Disclosures" icon={Info}>
        <ul className="disclosures fineprint">
          {evidence.disclosures.map((text) => <li key={text}>{text}</li>)}
        </ul>
      </Section>
    </article>
  );
}
