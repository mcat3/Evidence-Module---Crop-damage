-- 002: what each stage of a live run did and how long it took (core/telemetry.py), saved as the run goes.
-- Null for jobs from before it was recorded, demo seeds and jobs that never ran. Idempotent.
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS telemetry JSONB;
