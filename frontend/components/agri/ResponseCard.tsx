import { Badge, Note } from "@/components/common";
import { errorMessage, type ApiResult, type AssessBody } from "@/lib/agri/api";
import { fmt, signed } from "@/lib/agri/format";
import { Unit } from "./NotMeasured";

export interface AssessResponse extends ApiResult<AssessBody> {
  /** What the user did, such as "Assessment request". */
  context: string;
}

function outcome(body: AssessBody): string {
  if (body.deduplication_status === "OVERLAP_HIT") {
    return body.evidence_package
      ? "Redundant compute avoided: no Sentinel-2/Sentinel-1 scenes fetched, no Open-Meteo calls, no model run — the signed evidence package of the matching job was returned."
      : `Matching job is still ${body.evidence_status}; no second computation was started.`;
  }
  return body.deduplication_status === "FORCED_RECOMPUTE"
    ? "force_recompute=true: deduplication bypassed, a new job supersedes the earlier match."
    : "No overlapping job (≥ 85 % area, ±5 days): a new job was queued for the live satellite + weather pipeline.";
}

/** Shows how the API answered a request, including duplicate detection. */
export default function ResponseCard({ response: { status, body, context } }: { response: AssessResponse }) {
  if (status === 0 || status >= 400) {
    return (
      <Note tone="danger" role="alert" data-testid="response">
        <div className="response-head">
          <strong className="mono">{status || "NO RESPONSE"} REQUEST FAILED</strong>
          <span className="text-secondary-tone text-label-12">{context}</span>
        </div>
        <p>{errorMessage(body)}</p>
      </Note>
    );
  }
  const hit = body.deduplication_status === "OVERLAP_HIT";
  const match = body.match ?? body.superseded_match;
  const matchedFingerprint = body.evidence_package?.package.job.request_fingerprint;
  return (
    <section className={`response material ${hit ? "hit" : "miss"}`} aria-label="API response" data-testid="response">
      <div className="response-head">
        <Badge strong tone={hit ? "success" : "primary"}>HTTP {status}</Badge>
        <strong className="text-heading-20 mono">{body.deduplication_status}</strong>
        <span className="text-secondary-tone text-label-12">{context}</span>
      </div>
      <dl>
        {match && (
          <>
            <dt>Match type</dt><dd><code>{match.match_type}</code></dd>
            <dt>Overlap</dt>
            <dd>
              <strong className="text-heading-20">{fmt(match.overlap_pct_of_request, 2)}%</strong>
              <Unit>of this request · {fmt(match.overlap_pct_of_existing, 2)}% of the matched parcel</Unit>
            </dd>
            <dt>Date offsets</dt>
            <dd>baseline {signed(match.baseline_offset_days)} d · target {signed(match.target_offset_days)} d (tolerance ±5 d)</dd>
          </>
        )}
        <dt>Request fingerprint</dt><dd><code>{body.request_fingerprint}</code></dd>
        {hit && matchedFingerprint && (
          <>
            <dt>Matched job fingerprint</dt>
            <dd>
              <code>{matchedFingerprint}</code>
              <Unit>
                {matchedFingerprint === body.request_fingerprint
                  ? "(identical)" : "(different request — spatial/temporal overlap)"}
              </Unit>
            </dd>
          </>
        )}
        <dt>{hit ? "Matching job ID" : "Job ID"}</dt><dd><code>{body.overlapping_job_id ?? body.job_id}</code></dd>
        {body.integrity && (
          <>
            <dt>Saved package integrity</dt>
            <dd>
              {body.integrity.verified
                ? <Badge strong tone="success" icon="✓">VERIFIED</Badge>
                : <Badge strong tone="danger" icon="✗">FAILED</Badge>}
            </dd>
          </>
        )}
      </dl>
      <p className="text-copy-13">{outcome(body)}</p>
    </section>
  );
}
