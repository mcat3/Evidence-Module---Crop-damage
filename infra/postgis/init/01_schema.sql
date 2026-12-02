-- Agriculture Reports initial schema. Runs once, on first boot of an empty PostGIS volume.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- One row per assessment request. Geometry is stored in WGS84; overlap ratios are
-- computed on geography (or a projected cast) at query time in backend/services/dedup.py.
CREATE TABLE IF NOT EXISTS assessment_jobs (
    job_id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_fingerprint  CHAR(64)     NOT NULL UNIQUE,      -- SHA-256 hex
    geom                 geometry(MultiPolygon, 4326) NOT NULL,
    canonical_geojson    JSONB        NOT NULL,
    baseline_date        DATE         NOT NULL,
    target_date          DATE         NOT NULL,
    crop_type            TEXT         NOT NULL,
    status               TEXT         NOT NULL DEFAULT 'PENDING'
                         CHECK (status IN ('PENDING','RUNNING','COMPLETED','FAILED')),
    error_message        TEXT,
    evidence_json_uri    TEXT,                               -- s3://agriproof-evidence/...
    evidence_html_uri    TEXT,
    package_sha256       CHAR(64),                           -- signature of the evidence package
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_dates CHECK (target_date > baseline_date)
);

CREATE INDEX IF NOT EXISTS idx_assessment_jobs_geom   ON assessment_jobs USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_assessment_jobs_dates  ON assessment_jobs (baseline_date, target_date);
CREATE INDEX IF NOT EXISTS idx_assessment_jobs_crop   ON assessment_jobs (crop_type);

-- Audit trail of dedup decisions (exact fingerprint hits and spatial/temporal overlap hits).
CREATE TABLE IF NOT EXISTS dedup_events (
    event_id             BIGSERIAL PRIMARY KEY,
    request_fingerprint  CHAR(64)     NOT NULL,
    matched_job_id       UUID         REFERENCES assessment_jobs(job_id) ON DELETE CASCADE,
    match_type           TEXT         NOT NULL CHECK (match_type IN ('EXACT_FINGERPRINT','OVERLAP_HIT','MISS')),
    overlap_ratio        DOUBLE PRECISION,
    date_offset_days     INTEGER,
    force_recompute      BOOLEAN      NOT NULL DEFAULT FALSE,
    created_at           TIMESTAMPTZ  NOT NULL DEFAULT now()
);
