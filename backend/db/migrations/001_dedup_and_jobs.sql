-- 001: allow re-computation of an identical request (force_recompute) and record dedup context.
-- Idempotent: safe to run on every start-up.

-- A fingerprint may now map to several jobs (the newest COMPLETED one is the cache hit).
ALTER TABLE assessment_jobs DROP CONSTRAINT IF EXISTS assessment_jobs_request_fingerprint_key;
CREATE INDEX IF NOT EXISTS idx_assessment_jobs_fingerprint ON assessment_jobs (request_fingerprint, created_at DESC);

ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS ground_truth_loss_pct DOUBLE PRECISION;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS reference_yield_t_ha DOUBLE PRECISION;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS force_recompute BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS supersedes_job_id UUID;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS aoi_area_ha DOUBLE PRECISION;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'api';
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

-- dedup_events gains the reverse coverage ratio and the request's job (for MISS / forced runs).
ALTER TABLE dedup_events ADD COLUMN IF NOT EXISTS overlap_ratio_of_existing DOUBLE PRECISION;
ALTER TABLE dedup_events ADD COLUMN IF NOT EXISTS created_job_id UUID;
ALTER TABLE dedup_events DROP CONSTRAINT IF EXISTS dedup_events_match_type_check;
ALTER TABLE dedup_events ADD CONSTRAINT dedup_events_match_type_check
    CHECK (match_type IN ('EXACT_FINGERPRINT', 'SPATIOTEMPORAL_OVERLAP', 'OVERLAP_HIT', 'MISS', 'FORCED_RECOMPUTE'));
