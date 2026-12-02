import { X } from "@phosphor-icons/react";

import IconButton from "@/components/workspace/IconButton";
import { Rows } from "@/components/workspace/report";
import Tag from "@/components/workspace/Tag";
import { errorMessage, type ApiResult, type AssessBody } from "@/lib/agri/api";
import { fmt, signed } from "@/lib/agri/format";

export interface AssessResponse extends ApiResult<AssessBody> {
  /** What the user did, such as "Assessment request". */
  context: string;
}

function outcome(body: AssessBody): string {
  if (body.deduplication_status === "OVERLAP_HIT") {
    return body.evidence_package
      ? "Redundant compute avoided: no Sentinel-2/Sentinel-1 scenes fetched, no Open-Meteo calls, no model run. The signed evidence package of the matching job was returned."
      : `Matching job is still ${body.evidence_status}; no second computation was started.`;
  }
  return body.deduplication_status === "FORCED_RECOMPUTE"
    ? "force_recompute=true: deduplication bypassed, a new job supersedes the earlier match."
    : "No overlapping job (≥ 85% area, ±5 days): a new job was queued for the live satellite + weather pipeline.";
}

/**
 * How the API answered a request, including duplicate detection. A compact card at the top of the runs sidebar, in the
 * results' black and white, with red only for a failure.
 */
export default function ResponseCard({ response: { status, body, context }, onClose }: {
  response: AssessResponse; onClose: () => void;
}) {
  const close = <IconButton label="Dismiss" onClick={onClose}><X aria-hidden /></IconButton>;
  if (status === 0 || status >= 400) {
    return (
      <section className="response" role="alert" aria-label="API response" data-testid="response" data-ok="false">
        <header>
          <Tag tone="bad">{status || "NO RESPONSE"} REQUEST FAILED</Tag>
          {close}
        </header>
        <p className="muted">{context}</p>
        <p>{errorMessage(body)}</p>
      </section>
    );
  }
  const hit = body.deduplication_status === "OVERLAP_HIT";
  const match = body.match ?? body.superseded_match;
  const matchedFingerprint = body.evidence_package?.package.job.request_fingerprint;
  return (
    <section className="response" aria-label="API response" data-testid="response" data-ok="true">
      <header>
        <Tag tone="plain">HTTP {status}</Tag>
        <strong className="mono">{body.deduplication_status}</strong>
        {close}
      </header>
      <p className="muted">{context}</p>
      <Rows rows={[
        ...(match ? [
          ["Match type", <code key="type">{match.match_type}</code>],
          ["Overlap", `${fmt(match.overlap_pct_of_request, 2)}% of this request · ${fmt(match.overlap_pct_of_existing, 2)}% of the matched parcel`],
          ["Date offsets", `Baseline ${signed(match.baseline_offset_days)} d · target ${signed(match.target_offset_days)} d (±5 d)`],
        ] as [string, React.ReactNode][] : []),
        ["Request fingerprint", <code key="fp">{body.request_fingerprint}</code>],
        ...(hit && matchedFingerprint ? [[
          "Matched job fingerprint",
          <span key="mfp"><code>{matchedFingerprint}</code> {matchedFingerprint === body.request_fingerprint
            ? "(identical)" : "(different request: spatial/temporal overlap)"}</span>,
        ]] as [string, React.ReactNode][] : []),
        [hit ? "Matching job ID" : "Job ID", <code key="id">{body.overlapping_job_id ?? body.job_id}</code>],
        ...(body.integrity ? [[
          "Saved package integrity",
          <Tag key="int" tone={body.integrity.verified ? "good" : "bad"}>{body.integrity.verified ? "VERIFIED" : "FAILED"}</Tag>,
        ]] as [string, React.ReactNode][] : []),
      ]} />
      <p className="fineprint">{outcome(body)}</p>
    </section>
  );
}
