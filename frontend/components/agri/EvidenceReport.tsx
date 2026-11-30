"use client";

import { useRef, useState } from "react";

import { Badge, Button, Modal, Note, Table } from "@/components/common";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  api, dossierUrl, errorMessage, isNotMeasured, type ApiResult, type Envelope, type Evidence, type FeatureRow, type Metrics,
  type VerifyBody,
} from "@/lib/agri/api";
import { FEATURE_GROUPS, METRICS, fmt, signed } from "@/lib/agri/format";
import { MeasuredValue, NotMeasuredBadge, Unit } from "./NotMeasured";

function Card({ label, note, children }: { label: string; note: string; children: React.ReactNode }) {
  return (
    <div className="card material">
      <div className="text-label-12 text-secondary-tone">{label}</div>
      <div className="card-value">{children}</div>
      <div className="text-label-12 text-secondary-tone">{note}</div>
    </div>
  );
}

function SummaryCards({ evidence }: { evidence: Evidence }) {
  const prediction = evidence.parcel_prediction;
  const spread = prediction.tree_ensemble_spread_pct;
  const feature = (name: string) => evidence.features.find((row) => row.name === name);
  const rainfall = feature("precip_anomaly_pct");
  const total = feature("precip_cum_mm");
  const truth = evidence.parcel_ground_truth_metrics;
  return (
    <div className="cards">
      <Card label="Parcel crop damage"
        note={spread ? `tree spread ${fmt(spread.p10, 1)}–${fmt(spread.p90, 1)}%` : "prediction withheld"}>
        <MeasuredValue value={prediction.damage_pct} unit="%" digits={1} />
      </Card>
      <Card label="Estimated yield loss" note={`ref. yield ${fmt(prediction.reference_yield_t_ha)} t/ha (indicative)`}>
        <MeasuredValue value={prediction.estimated_yield_loss_t_ha} unit="t/ha" digits={3} />
      </Card>
      <Card label="≥ 33% loss threshold" note="SDRF/NDRF input subsidy">
        {isNotMeasured(prediction.meets_33pct_loss_threshold)
          ? <NotMeasuredBadge value={prediction.meets_33pct_loss_threshold} />
          : prediction.meets_33pct_loss_threshold ? "yes" : "no"}
      </Card>
      {rainfall && (
        <Card label="Rainfall vs 10-yr normal"
          note={total?.status === "MEASURED" ? `${fmt(total.value, 0)} mm in window` : "window total not measured"}>
          {rainfall.status === "MEASURED"
            ? <>{signed(rainfall.value)}<Unit>%</Unit></> : <NotMeasuredBadge value={rainfall} />}
        </Card>
      )}
      <Card label="Feature coverage" note={`${evidence.missingness.not_measured} NOT MEASURED`}>
        {evidence.missingness.measured}<Unit>/ {evidence.missingness.features_total}</Unit>
      </Card>
      <Card label="Parcel ground-truth error" note={isNotMeasured(truth) ? "no field measurement" : "vs supplied harvest loss"}>
        {isNotMeasured(truth)
          ? <NotMeasuredBadge value={truth} /> : <>{fmt(truth.absolute_error_pct_points, 2)}<Unit>pp</Unit></>}
      </Card>
    </div>
  );
}

function FeatureTable({ features }: { features: FeatureRow[] }) {
  return (
    <Table label="17-feature evidence vector">
      <TableHeader>
        <TableRow>
          <TableHead scope="col" className="num">#</TableHead><TableHead scope="col">Feature</TableHead>
          <TableHead scope="col" className="num">Value</TableHead><TableHead scope="col">Status</TableHead>
        </TableRow>
      </TableHeader>
      {FEATURE_GROUPS.map(([group, label]) => {
        const rows = features.filter((row) => row.group === group);
        const missing = rows.filter((row) => row.status === "NOT_MEASURED").length;
        return (
          <TableBody key={group}>
            <TableRow className="group-row">
              <TableHead colSpan={4} scope="rowgroup">
                {label} ({rows.length})
                <Unit>{missing ? `${rows.length - missing}/${rows.length} measured · ${missing} NOT MEASURED` : "all measured"}</Unit>
              </TableHead>
            </TableRow>
            {rows.map((row) => (
              <TableRow key={row.name} className={row.status === "NOT_MEASURED" ? "not-measured-row" : undefined}>
                <TableCell className="num">{row.index}</TableCell>
                <TableCell><code>{row.name}</code></TableCell>
                <TableCell className="num">{row.status === "MEASURED" ? <>{fmt(row.value, 4)}<Unit>{row.unit}</Unit></> : "—"}</TableCell>
                <TableCell>
                  {row.status === "MEASURED" ? <span className="text-secondary-tone">measured</span> : (
                    <>
                      <NotMeasuredBadge value={row} />
                      {row.detail && <p className="text-secondary-tone">{row.detail}</p>}
                    </>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        );
      })}
    </Table>
  );
}

function MetricsRow({ name, note, metrics }: { name: string; note?: string; metrics: Metrics }) {
  return (
    <TableRow>
      <TableCell>{name}{note && <p className="text-secondary-tone">{note}</p>}</TableCell>
      {METRICS.map(([key]) => {
        const value = metrics[key];
        return <TableCell key={key} className="num">{value == null ? "—" : fmt(value)}</TableCell>;
      })}
    </TableRow>
  );
}

function Validation({ evidence }: { evidence: Evidence }) {
  const holdout = evidence.calibration_holdout_metrics;
  const imputed = holdout.request_pattern_metrics.imputed_features;
  const truth = evidence.parcel_ground_truth_metrics;
  return (
    <>
      <h3 className="text-heading-16">Model validation disclosure</h3>
      {/* Required wherever calibration_holdout_metrics is shown (see CLAUDE.md). */}
      <Note tone="warning" data-testid="simulation-notice">
        <strong>⚠ Calibration simulation notice — these metrics are NOT real-world field accuracy.</strong>
        <p>Label provenance: {holdout.label_provenance}. {(holdout.limitations ?? []).join(" ")}</p>
      </Note>
      <h4 className="text-label-13"><code>calibration_holdout_metrics</code></h4>
      <Table label="Held-out evaluation">
        <TableHeader>
          <TableRow>
            <TableHead scope="col">Held-out evaluation</TableHead>
            {METRICS.map(([key, label]) => <TableHead key={key} scope="col" className="num">{label}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          <MetricsRow name="All 17 features measured" metrics={holdout.complete_feature_metrics} />
          <MetricsRow name="This request's missingness pattern" metrics={holdout.request_pattern_metrics}
            note={imputed.length ? `imputed: ${imputed.join(", ")}` : "no imputation"} />
        </TableBody>
      </Table>
      <p className="text-copy-13 text-secondary-tone">
        {holdout.split.method}. Held-out districts: {holdout.split.test_locations.join(", ")}.
        {" "}NRMSE = {holdout.definitions.nrmse}. MBE = {holdout.definitions.mbe}.
      </p>
      <h4 className="text-label-13"><code>parcel_ground_truth_metrics</code></h4>
      {isNotMeasured(truth) ? (
        <Note tone="warning">
          <NotMeasuredBadge value={truth} />
          {truth.detail && <p>{truth.detail}</p>}
        </Note>
      ) : (
        <Table label="Ground-truth comparison">
          <TableBody>
            <TableRow><TableHead scope="row">Ground-truth loss (supplied)</TableHead><TableCell className="num">{fmt(truth.ground_truth_loss_pct)}%</TableCell></TableRow>
            <TableRow><TableHead scope="row">Predicted loss</TableHead><TableCell className="num">{fmt(truth.predicted_loss_pct)}%</TableCell></TableRow>
            <TableRow><TableHead scope="row">Absolute error</TableHead><TableCell className="num">{fmt(truth.absolute_error_pct_points)} pp</TableCell></TableRow>
            <TableRow className="not-measured-row">
              <TableHead scope="row">RMSE / R² / NRMSE</TableHead><TableCell><NotMeasuredBadge value={truth.rmse_r2_nrmse} /></TableCell>
            </TableRow>
          </TableBody>
        </Table>
      )}
    </>
  );
}

function VerifyResult({ result: { status, body } }: { result: ApiResult<VerifyBody> }) {
  if (!body.checks) {
    return <Note tone="danger">Verification could not run (HTTP {status || "no response"}): {errorMessage(body)}</Note>;
  }
  return (
    <Note tone={body.verified ? "success" : "danger"}>
      <p>
        {body.verified
          ? <Badge strong tone="success" icon="✓">VERIFIED</Badge>
          : <Badge strong tone="danger" icon="✗">VERIFICATION FAILED</Badge>}
        <Unit>HTTP {status} · checked {body.checked_at}</Unit>
      </p>
      <ul className="check-list">
        {Object.entries(body.checks).map(([name, passed]) => (
          <li key={name}><span aria-hidden>{passed ? "✓" : "✗"}</span> <code>{name}</code>: {passed ? "passed" : "failed"}</li>
        ))}
      </ul>
      <p className="text-label-12">Recomputed SHA-256 <code>{body.recomputed_sha256}</code></p>
      <p className="text-label-12">Database SHA-256 <code>{body.database_sha256}</code></p>
    </Note>
  );
}

/** Render with `key={job_id}` so the verification result never carries over to another job. */
export default function EvidenceReport({ envelope }: { envelope: Envelope }) {
  const { evidence, job } = envelope.package;
  const frame = useRef<HTMLIFrameElement>(null);
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<ApiResult<VerifyBody> | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const url = dossierUrl(job.job_id);
  const title = evidence.case?.title;

  const verify = async () => {
    setVerifying(true);
    setVerification(await api.verify(job.job_id));
    setVerifying(false);
  };

  const openDossier = () => window.open(url, "_blank", "noopener");

  const print = () => {
    try {
      const target = frame.current!.contentWindow!;
      target.focus();
      target.print();
    } catch {
      openDossier();
    }
  };

  const download = () => {
    const href = URL.createObjectURL(new Blob([JSON.stringify(envelope, null, 2)], { type: "application/json" }));
    const link = Object.assign(document.createElement("a"), { href, download: `agriproof-evidence-${job.job_id}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  return (
    <article className="evidence" data-testid="evidence" data-job={job.job_id}>
      <header className="evidence-head">
        <h2 className="text-heading-24">{title && !title.startsWith("AgriProof") ? title : "Crop-loss assessment"}</h2>
        <p className="text-copy-13 text-secondary-tone">
          Job <code>{job.job_id}</code> · {job.crop_type} (declared) · {job.baseline_date} → {job.target_date}
          {" "}· {fmt(job.aoi_area_ha, 2)} ha · source {job.source}
        </p>
        <div className="actions">
          <Button size="sm" onClick={verify} loading={verifying}>Verify integrity</Button>
          <Button size="sm" variant="outline" onClick={openDossier}>Open HTML dossier ↗</Button>
          <Button size="sm" variant="outline" onClick={print}>Print dossier</Button>
          <Button size="sm" variant="outline" onClick={() => setJsonOpen(true)}>Inspect JSON</Button>
          <Button size="sm" variant="outline" onClick={download}>Download JSON</Button>
        </div>
      </header>
      <div aria-live="polite" data-testid="verification">{verification && <VerifyResult result={verification} />}</div>

      <SummaryCards evidence={evidence} />

      <h3 className="text-heading-16">17-feature evidence vector</h3>
      <FeatureTable features={evidence.features} />
      <p className="text-copy-13 text-secondary-tone">
        NOT MEASURED features are imputed with per-crop calibration medians <em>for inference only</em> and are never
        reported as values.
      </p>

      <Validation evidence={evidence} />

      <h3 className="text-heading-16">Disclosures</h3>
      <ul className="disclosures text-copy-13 text-secondary-tone">
        {evidence.disclosures.map((text) => <li key={text}>{text}</li>)}
      </ul>

      <details className="dossier" open>
        <summary className="text-heading-14">Live HTML Evidence Dossier preview</summary>
        <iframe ref={frame} src={url} title="HTML Evidence Dossier" />
      </details>

      <Modal open={jsonOpen} title="JSON evidence package" onClose={() => setJsonOpen(false)}
        actions={<Button size="sm" variant="outline" onClick={download}>Download</Button>}>
        {jsonOpen && <pre>{JSON.stringify(envelope, null, 2)}</pre>}
      </Modal>
    </article>
  );
}
