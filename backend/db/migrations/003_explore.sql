-- 003: Explore for Agriculture (backend/api/explore.py). Idempotent.

-- Parcels saved in Explore, with the images chosen for them. `geom` is stored exactly as assessment_jobs stores an
-- outline (the canonical MultiPolygon), so md5(ST_AsGeoJSON(geom, 9)) gives the same `aoi_key` as its assessments.
CREATE TABLE IF NOT EXISTS explore_areas (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    geom            geometry(MultiPolygon, 4326) NOT NULL,
    satellite       TEXT NOT NULL,
    start_date      DATE NOT NULL,
    end_date        DATE NOT NULL,
    max_cloud       INTEGER NOT NULL,
    frequency       TEXT NOT NULL DEFAULT 'all',
    frequency_days  INTEGER,
    images          JSONB NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_explore_areas_geom ON explore_areas USING GIST (geom);

-- The images the user chose for an assessment, which the pipeline reads instead of picking its own:
-- {"sentinel-2": {"baseline": id, "target": id}, "sentinel-1": {...}}. Null when the pipeline picked them all.
ALTER TABLE assessment_jobs ADD COLUMN IF NOT EXISTS chosen_scenes JSONB;
