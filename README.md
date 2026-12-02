# Agriculture Reports — Satellite & Weather Crop-Loss Evidence Service

Agriculture Reports turns free satellite imagery and weather reanalysis into **auditable crop-loss evidence** for a farm parcel: a signed JSON evidence package and a printable HTML dossier. You can draw a parcel, or pick a pre-loaded case. Agriculture Reports then:

- fuses **Sentinel-2 optical**, **Sentinel-1 C-band SAR** and **Open-Meteo weather/soil** data into a fixed **17-feature vector**
- estimates **% crop damage** and **yield loss (t/ha)** with a Random Forest, and reports its **held-out MAE / RMSE / NRMSE / R² / MBE**
- **detects duplicate requests** (SHA-256 fingerprint + PostGIS overlap ≥ 85 % within ±5 days), so the same parcel is never computed twice
- never emits a silent `null` or a misleading `0.0`. Every missing band, cloud-covered pixel group or absent ground truth is reported as **`"NOT_MEASURED"`** with a machine-readable reason code.

Everything runs locally on free data sources. **No paid API keys are needed.**

---

## Dashboard & Demo Preview

**Duplicate AOI detection.** The Beed demo parcel was re-submitted 15 m east (cyan dashed outline). The API answers `200 OVERLAP_HIT` with `SPATIOTEMPORAL_OVERLAP` at 92.5 % and returns the signed, verified evidence, so no satellite or weather data is fetched again.

![Agriculture Reports dashboard: duplicate AOI detection returning 200 OVERLAP_HIT at 92.5 % overlap](docs/agri/screenshots/ui_duplicate_detection.png)

**Urban negative control.** The original brief's coordinate is Beed town centre (99.75 % built-up in ESA WorldCover). The platform withholds every damage estimate with `AOI_NOT_CROPLAND` instead of scoring rooftops.

![Agriculture Reports dashboard: urban negative control withholding the estimate with AOI_NOT_CROPLAND](docs/agri/screenshots/ui_negative_control.png)

**HTML Evidence Dossier.** This is the standalone, printable report served at `GET /api/v1/evidence/{job_id}/html`. It contains:
- headline cards and the pixel-level damage map
- the 17-feature table with amber NOT MEASURED badges and the audit table
- sensor acquisitions and the weather-stress timeline
- the model validation disclosure
- the SHA-256 / HMAC footer

<p align="center">
  <img src="docs/agri/screenshots/dossier_beed.png" alt="Agriculture Reports HTML Evidence Dossier for the Beed soybean parcel" width="720">
</p>

<sub>Basemap imagery in the dashboard screenshots: Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community.</sub>

---

## Contents
1. [Quick start](#1-quick-start)
2. [Interview demo script](#2-interview-demo-script)
3. [Architecture](#3-architecture)
4. [The 17-feature vector](#4-the-17-feature-vector)
5. [Zero silent nulls: the `NOT_MEASURED` contract](#5-zero-silent-nulls-the-not_measured-contract)
6. [Deduplication](#6-deduplication)
7. [Tamper-evident evidence packages](#7-tamper-evident-evidence-packages)
8. [Model and honest evaluation](#8-model-and-honest-evaluation)
9. [Case study: Beed, Marathwada, Kharif 2023](#9-case-study-beed-marathwada-kharif-2023)
10. [API reference](#10-api-reference)
11. [Testing](#11-testing)
12. [Repository layout and configuration](#12-repository-layout-and-configuration)
13. [Data sources and attribution](#13-data-sources-and-attribution)
14. [Limitations](#14-limitations)

---

## 1. Quick start

**Prerequisites:** Docker Desktop (Compose v2) and internet access. Satellite and weather data are fetched from public APIs at run time.

```bash
cp .env.example .env                                    # local-dev settings; adjust ports if needed

# 1. Build the Python 3.12 ML/geospatial pipeline image and train the model (~15 s).
#    The calibration dataset is committed; the model artifact is not (it is ~23 MB).
docker compose --profile pipeline build agri-pipeline
docker compose --profile pipeline run --rm agri-pipeline train

# 2. Start everything: PostGIS, Redis, MinIO, API, worker, frontend.
docker compose up -d --build --wait

# 3. Open the UI.
open http://localhost:3000/agriculture                         # Windows: start http://localhost:3000/agriculture
```

On start-up the API applies the database migrations and **seeds the two pre-computed demo cases** as signed, completed jobs, so the demo loads instantly with no satellite calls.

| Service | Host port | Notes |
|---|---|---|
| PSR Labs site (Next.js) | **3000** | `/agriculture` and `/mining`; proxies `/api/agri/*` and `/api/mining/*` to each app's API |
| Previous agriculture dashboard (nginx + static SPA) | **3001** | kept until the new one is approved |
| FastAPI | **8001** | Swagger UI at http://localhost:8001/docs |
| PostGIS 16 / 3.4 | **5434** | avoids a local Postgres on 5432 and other stacks on 5433 |
| Redis 7 (Celery broker) | **6380** | |
| MinIO (S3) API / console | **9010 / 9011** | buckets `agriproof-evidence`, `agriproof-rasters` |

All host ports can be overridden in `.env`. To check the stack from the host: `python -m scripts.verify_stack` (needs `pip install -r docs/agri/requirements-backend.txt`).

### Mining stack (optional)

The Mining Reports app runs separately, with its own PostGIS, Redis and MinIO. It does not need the Agriculture Reports services or model. Full guide: [docs/mining/README.md](docs/mining/README.md).

```bash
# Start only mining
docker compose --profile mining up -d --build --wait frontend mining-api mining-worker
# Stop mining and keep its data (the site keeps running and shows mining as offline)
docker compose --profile mining stop mining-api mining-worker mining-postgis mining-redis mining-minio
```

On start-up the API creates its tables and buckets and loads the Gevra demo. Open the dashboard at http://localhost:3000/mining, or Swagger UI at http://localhost:8000/docs.

| Service | Host port |
|---|---|
| PSR Labs site (shared with Agriculture Reports) | **3000** |
| API | **8000** |
| PostGIS | **5433** |
| Redis | **6379** |
| MinIO API / console | **9000 / 9001** |

Change ports and credentials with the `MINING_*` values in `.env`. `.env.mining` is only for running the mining backend outside Docker.

---

## 2. Interview demo script

1. **Load Demo Parcel (Beed Kharif Soybean 2023).** This loads a 4 ha cropland square at 18.96744 N, 75.74274 E. The request goes through the real `POST /api/v1/assess`, hits the seeded job (`200 OVERLAP_HIT`, `EXACT_FINGERPRINT`), and renders:
   - **17.6 % damage** (0.176 t/ha against an indicative 1.0 t/ha soybean yield)
   - **−36.55 % rainfall** versus the 2013–2022 normal
   - **15 / 17 features measured.** `ndvi_delta` and `evi_delta` are `NOT_MEASURED` (`BASELINE_NOT_MEASURED`), because every July monsoon scene was too cloudy: the best was 54.5 % clear against the 60 % minimum.
   - Sentinel-1 SAR sees through the cloud: **`sar_vh_delta = +2.92 dB`** between 7 July and 17 September, same orbit.
2. **Test Duplicate AOI Detection** (mode "shift 15 m east"). This re-submits the parcel moved 15 m. You get `200 OVERLAP_HIT` with `SPATIOTEMPORAL_OVERLAP` at **92.5 %** (185 m × 200 m / 200 m × 200 m). The card shows two different request fingerprints and states the compute that was avoided. The "exact resubmit" mode shows `EXACT_FINGERPRINT` at 100 %.
3. **Urban Negative Control (Beed Town).** 18.989 N, 75.760 E is the town centre: ESA WorldCover marks 399 of 400 pixels as built-up. The platform **refuses to estimate damage** (`AOI_NOT_CROPLAND`), and the dossier flags 8 features as outside the calibration range (for example VV = +9.6 dB, typical urban double-bounce).
4. **Verify integrity** re-hashes the stored package and checks it against the database record and the HMAC signature. **Inspect JSON** and **Download JSON** expose the full signed package. **Open HTML dossier** and **Print dossier** show the standalone report.
5. **Draw your own parcel** with the polygon or rectangle tool, pick crop and dates, and **Run assessment**. A new parcel is a `202 MISS`: the Celery worker runs the live pipeline (typically 40–90 s), and the UI polls until the evidence is ready. *Job history* lists every job, including a live run 500 m east of the demo parcel.

Shareable links: `http://localhost:3000/agriculture?demo=beed`, `?demo=beed&dup=1`, `?demo=town`, `?job=<job_id>`.

---

## 3. Architecture

```mermaid
flowchart LR
    UI["Frontend :3001<br/>Leaflet + Geoman<br/>(nginx, same-origin /api proxy)"]
    API["FastAPI :8001<br/>/api/v1/*"]
    PG[("PostGIS :5434<br/>assessment_jobs<br/>dedup_events")]
    R[("Redis :6380<br/>Celery broker")]
    W["Celery worker<br/>core.models.agri.pipelines.assessment.assess"]
    S3[("MinIO :9010<br/>signed evidence.json<br/>evidence.html")]
    EXT["Free data APIs<br/>Earth Search STAC (S2)<br/>Planetary Computer (S1 RTC, S2, WorldCover)<br/>Open-Meteo archive"]

    UI -->|POST /assess, GET /evidence| API
    API -->|"fingerprint + ST_Intersection overlap<br/>(advisory-locked)"| PG
    API -->|MISS: enqueue| R --> W
    W --> EXT
    W -->|"validate → sign → store"| S3
    W -->|COMPLETED + package_sha256| PG
    API -->|"read + verify (SHA-256 vs DB, HMAC)"| S3
```

**Request lifecycle**

1. `POST /api/v1/assess` canonicalises the AOI and computes the SHA-256 fingerprint. Under a PostgreSQL advisory lock it runs the exact and spatial/temporal match query.
2. **Hit:** `200 OVERLAP_HIT`, returning the matched job's signed package (verified on read). No computation happens.
3. **Miss:** a `PENDING` job row is inserted, the change is committed, the job is queued, and `202 MISS` is returned.
4. The worker runs `core.models.agri.pipelines.assessment.assess.run_assessment`:
   - WorldCover land-cover check
   - Sentinel-2 baseline and target scenes (AOI-level cloud screening)
   - Sentinel-1 RTC baseline and target (same relative orbit)
   - Open-Meteo window plus 10-year climatology
   - 17 features, Random Forest, pixel-level damage map
5. The payload passes the `EvidencePayload` zero-silent-nulls validation. It is then wrapped in an envelope, hashed with SHA-256, signed with HMAC, and stored in MinIO with the rendered dossier. The hash is written to PostGIS and the job is marked `COMPLETED`.

**Design choices**
- **GEE-shaped ingestion.** `GEECompatibleStacIngestor` (`core/models/agri/pipelines/ingestion/base.py`) mirrors Earth Engine's `filterBounds → filterDate → select → updateMask → reduceRegion` as a Strategy/Template-method. Earth Search, Planetary Computer and a future GEE backend are interchangeable strategies; Sentinel-2 falls back to Planetary Computer automatically on API or read failures.
- **One analysis grid.** Every raster (S2 at 10/20 m, S1 at 10 m, WorldCover) is warped onto a single 10 m UTM grid derived from the AOI. Baseline and target pixels therefore align exactly, and per-pixel deltas are meaningful.
- **Two Python environments.** The API and worker run in `agriproof-app` (Python 3.12, rasterio/GDAL wheels). The host `.venv` is only for `scripts/verify_stack.py`.

---

## 4. The 17-feature vector

The order is fixed (`core/models/agri/pipelines/feature_extraction/features.py: FEATURE_NAMES`). Parcel values are means over valid AOI pixels. SAR is averaged in linear power, then converted to dB.

| # | Feature | Definition | Source |
|---|---|---|---|
| 1 | `ndvi_target` | (B08 − B04) / (B08 + B04) at target | Sentinel-2 L2A |
| 2 | `ndvi_delta` | ndvi_target − ndvi_baseline | Sentinel-2 L2A |
| 3 | `evi_target` | 2.5 (B08 − B04) / (B08 + 6 B04 − 7.5 B02 + 1) | Sentinel-2 L2A |
| 4 | `evi_delta` | evi_target − evi_baseline | Sentinel-2 L2A |
| 5 | `ndwi_target` | (B03 − B08) / (B03 + B08) | Sentinel-2 L2A |
| 6 | `rendvi_target` | (B08 − B05) / (B08 + B05) | Sentinel-2 L2A |
| 7 | `bsi_target` | ((B11 + B04) − (B08 + B02)) / ((B11 + B04) + (B08 + B02)) | Sentinel-2 L2A |
| 8 | `sar_vv_db` | mean VV γ⁰ (dB) at target | Sentinel-1 RTC |
| 9 | `sar_vh_db` | mean VH γ⁰ (dB) at target | Sentinel-1 RTC |
| 10 | `sar_vh_vv_ratio` | VH − VV (dB) | Sentinel-1 RTC |
| 11 | `sar_vh_delta` | VH_target − VH_baseline (dB), same relative orbit preferred | Sentinel-1 RTC |
| 12 | `precip_cum_mm` | Σ daily precipitation, baseline → target | Open-Meteo (ERA5) |
| 13 | `precip_anomaly_pct` | (cum − 10-yr normal of the same window) / max(normal, 10 mm) × 100 | Open-Meteo (ERA5) |
| 14 | `gdd_cum` | Σ max(0, (Tmax + Tmin)/2 − 10 °C) | Open-Meteo (ERA5) |
| 15 | `heat_stress_days` | days with Tmax > 35 °C | Open-Meteo (ERA5) |
| 16 | `vpd_mean_kpa` | mean hourly vapour-pressure deficit | Open-Meteo (ERA5) |
| 17 | `soil_moisture_root_m3` | mean hourly soil moisture, 7–28 cm | Open-Meteo (ERA5-Land) |

**Scene selection.**
- **Optical:** the closest scene within ±16 days where ≥ 60 % of AOI pixels are clear (Sentinel-2 SCL classes 4/5/6). Tile-level cloud cover is only a coarse pre-filter, because monsoon tiles are often 90 %+ cloudy while a small parcel is clear. One candidate per overpass date. The clear-sky threshold is deliberately strict.
- **SAR:** the closest pass within ±12 days with ≥ 80 % valid AOI pixels. The baseline is restricted to the target's relative orbit when possible.

**Gotcha found and fixed:** Earth Search items flagged `earthsearch:boa_offset_applied: true` still advertise `offset: −0.1` in `raster:bands`. Applying it a second time drives the red band negative, giving NDVI > 1. The adapter trusts the flag, and a regression test covers it.

---

## 5. Zero silent nulls: the `NOT_MEASURED` contract

Any value that might be missing is a `MeasuredValue[T]` (`backend/schemas/evidence.py`):

```json
{"status": "MEASURED",     "value": 0.764, "unit": "index"}
{"status": "NOT_MEASURED", "value": null,  "reason": "CLOUD_OCCLUDED", "detail": "best AOI clear fraction 0.55 ... < required 0.60"}
```

Validation rejects:
- a `MEASURED` value that is `null` or NaN
- a `NOT_MEASURED` value that carries a number (silent `0.0` substitution)
- a `NOT_MEASURED` value without a known reason code

`EvidencePayload` also walks the whole document and rejects any bare `null`. The HTML template has no code path that prints `None`, `null` or `NaN`, and a test enforces this.

| Reason code | Meaning |
|---|---|
| `CLOUD_OCCLUDED` | no optical scene in the window reached the 60 % clear-AOI threshold (the best fraction is recorded) |
| `BASELINE_NOT_MEASURED` | a delta feature whose baseline epoch is missing |
| `NO_OPTICAL_SCENE_IN_WINDOW` / `NO_SAR_OVERPASS_IN_WINDOW` | no acquisition at all in the search window |
| `STAC_API_UNAVAILABLE` / `ASSET_READ_FAILED` / `AOI_NO_VALID_PIXELS` | API or raster failures |
| `WEATHER_API_UNAVAILABLE` / `INCOMPLETE_WEATHER_RECORD` / `INSUFFICIENT_CLIMATOLOGY_HISTORY` | weather gaps (> 10 % of days missing, < 10 complete historical windows) |
| `AOI_NOT_CROPLAND` / `LANDCOVER_UNAVAILABLE` / `NON_CROPLAND_PIXEL` | land-cover gate (parcel-level < 50 % cropland, or pixel-level) |
| `INSUFFICIENT_FEATURE_COVERAGE` | > 50 % of features missing, so the prediction is withheld |
| `NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED` | no post-harvest yield supplied, so the parcel error cannot be computed |

**Inference with missing data.** NOT_MEASURED features are imputed with per-crop training medians **for inference only**. The model was trained on a masked copy of the data that uses realistic missingness patterns, and each payload lists the imputed features. It also reports held-out metrics **recomputed for that exact missingness pattern**.

---

## 6. Deduplication

**Fingerprint** (`backend/services/fingerprint.py`). The AOI is canonicalised so that geometrically identical requests hash identically:
1. Accept a Geometry, Feature or single-feature FeatureCollection; convert to MultiPolygon.
2. Snap coordinates to 6 decimals (about 0.11 m) and drop repeated vertices.
3. Enforce RFC 7946 winding: exterior rings counter-clockwise, holes clockwise.
4. Rotate each ring to start at its lexicographically smallest vertex, then sort rings and polygons.
5. Serialise as JSON with sorted keys and no whitespace.

```
request_fingerprint = SHA256( canonical_geojson | baseline_date | target_date | crop_type )
```

**Match query** (`backend/services/dedup.py`). A request matches an existing non-FAILED job with the same crop, ground-truth input and reference yield when **either** condition holds:

```sql
j.request_fingerprint = :fp                                                    -- EXACT_FINGERPRINT
OR (     j.geom && req.g AND ST_Intersects(j.geom, req.g)                      -- GIST pre-filter
     AND ST_Area(ST_Intersection(j.geom, req.g)::geography)
         / ST_Area(req.g::geography) >= 0.85                                   -- ellipsoidal areas
     AND abs(j.baseline_date - :b) <= 5 AND abs(j.target_date - :t) <= 5 )      -- SPATIOTEMPORAL_OVERLAP
```

Ranking: exact match first, then COMPLETED jobs, then highest overlap, then smallest date offset.

| Outcome | HTTP | Body |
|---|---|---|
| Match, `force_recompute=false` | **200** | `deduplication_status: "OVERLAP_HIT"`, `match.match_type`, `overlap_pct`, `overlapping_job_id`, `request_fingerprint`, verified `evidence_package` |
| No match | **202** | `deduplication_status: "MISS"`; job queued |
| `force_recompute=true` | **202** | `FORCED_RECOMPUTE`; the new job records `supersedes_job_id` |

- **Concurrency.** Check-and-insert runs under `pg_advisory_xact_lock`. A test fires 4 identical requests at once and gets exactly one `MISS`.
- **In-flight jobs.** `PENDING`/`RUNNING` jobs are valid matches, so in-flight work is never duplicated. `FAILED` jobs are never matched.
- **Audit.** Every decision is written to `dedup_events`, with both coverage ratios (of the request and of the existing parcel) and the date offset.

---

## 7. Tamper-evident evidence packages

```json
{
  "package":   { "package_type": "agriculture.evidence_package.v1", "job": {...}, "canonical_aoi": {...},
                 "summary": {...}, "evidence": { "features": [...17...], "not_measured_audit": [...],
                 "calibration_holdout_metrics": {...}, "parcel_ground_truth_metrics": {...}, ... } },
  "integrity": { "package_sha256": "<SHA-256 of canonical JSON of package>",
                 "signature": { "algorithm": "HMAC-SHA256", "key_id": "local-dev", "value": "..." } }
}
```

The digest is stored in MinIO **and** in `assessment_jobs.package_sha256`. Every read re-verifies three things:
- recomputed hash = embedded hash
- recomputed hash = database hash
- the HMAC is valid

An edited object fails even if the attacker also recomputes the embedded hash. The API then returns **409 `INTEGRITY_CHECK_FAILED`**, and the dossier shows a red "✗ VERIFICATION FAILED" banner.

> ⚠ The default `SIGNING_KEY` (`local-dev`) is public. Set a private `SIGNING_KEY` / `SIGNING_KEY_ID` in `.env` before using packages outside a demo.

---

## 8. Model and honest evaluation

- **Model:** one `RandomForestRegressor(n_estimators=200, random_state=42)` per crop (soybean, cotton, wheat, sugarcane), trained on exactly the 17-feature vector.
- **Target:** % yield loss. It is converted to t/ha with an indicative reference yield that the requester can override.

**Calibration data: read this before quoting any metric.** No public parcel-level yield-loss labels exist for these crops and districts, so `core/models/agri/pipelines/training/calibration.py` builds an honest hybrid:
- **Real:** Open-Meteo ERA5/ERA5-Land weather for **15 Indian agricultural districts × 10 seasons** (2014–2023), computed with the same feature code used at inference. **Beed is excluded**, so the demo parcel is out-of-sample.
- **Simulated:** yield-loss labels from documented agronomic response curves (drought deficit, flood/lodging, heat), including irrigation and unobservable field noise.
- **Simulated:** optical and SAR responses, anchored to the real Sentinel-2/1 values observed on the Beed parcel.

**Split:** a spatial hold-out of 20 % of locations, one district from each of 3 agro-climatic regions (Guntur, Karnal, Ujjain), never seen in training.

| Crop | MAE (pp) | RMSE (pp) | NRMSE | R² | MBE (pp) | R² if all optical missing |
|---|---|---|---|---|---|---|
| Soybean | 3.40 | 5.01 | 7.05 % | 0.855 | −0.59 | 0.544 |
| Cotton | 3.26 | 4.67 | 6.40 % | 0.856 | −0.79 | 0.430 |
| Sugarcane | 3.10 | 4.28 | 7.69 % | 0.787 | +0.02 | 0.653 |
| Wheat | 4.07 | 5.53 | 6.00 % | 0.948 | +0.32 | 0.884 |
| *Pooled* | 3.46 | 4.89 | 5.20 % | 0.916 | −0.26 | |

pp = percentage points of yield loss.
- NRMSE = RMSE / (max − min) of held-out labels.
- MBE = mean(prediction − truth). A positive MBE means systematic over-estimation, i.e. over-payment risk.

These numbers measure **how well the model inverts the agronomic prior across unseen districts, not real-world field accuracy**. Every JSON payload and HTML dossier carries two separate blocks:
- `calibration_holdout_metrics`: the numbers above, plus the request-specific missingness-pattern metrics, and an explicit **simulation notice**
- `parcel_ground_truth_metrics`: `NOT_MEASURED / NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED`, shown with an amber badge unless `ground_truth_loss_pct` is supplied. Even then, RMSE/R² stay `NOT_MEASURED` for a single parcel.

The full model card is at `core/models/agri/data/model_card.json`.

---

## 9. Case study: Beed, Marathwada, Kharif 2023

The case compares July 2023 (baseline anchor 15 July) with September 2023 (target anchor 15 September), for declared Kharif soybean. Monsoon rainfall over the parcel was about 37 % below its 10-year normal for that window. The window also includes August 2023, an exceptionally dry month across Maharashtra.

| | `beed` (main demo) | `beed_town` (negative control) |
|---|---|---|
| AOI | 200 m square at 18.96744 N, 75.74274 E | 200 m square at 18.989 N, 75.760 E |
| WorldCover | 100 % cropland | 99.75 % built-up |
| Optical target | S2B 11 Sep 2023, 100 % clear | S2B 1 Sep 2023 |
| Optical baseline | **`CLOUD_OCCLUDED`** (best 54.5 % on 30 Jul) | **`CLOUD_OCCLUDED`** |
| SAR | 7 Jul → 17 Sep, orbit 63: VV −9.02, VH −15.41, ΔVH **+2.92 dB** | VV **+9.6 dB** (urban double-bounce) |
| Weather | 249 mm, **−36.55 %** vs 2013–2022, 0 heat days, soil moisture 0.306 m³/m³ | 277 mm, −32.68 % |
| Result | **17.6 % damage** (tree spread 11.8–23.9 %), 0.176 t/ha, below the 33 % SDRF/NDRF threshold | **withheld: `AOI_NOT_CROPLAND`** |

The coordinate in the original brief (18.989 N, 75.760 E) turned out to be the centre of Beed town. It is kept as a negative control. The main demo uses the nearest 200 m square that is 100 % WorldCover cropland and at least 3 km away. It is **not a surveyed field boundary**, and the soybean crop type is declared, not verified.

Regenerate the demo cases with live data:
```bash
docker compose --profile pipeline run --rm agri-pipeline assess --demo beed
docker compose --profile pipeline run --rm agri-pipeline assess --demo beed_town
```

---

## 10. API reference

| Method & path | Purpose |
|---|---|
| `POST /api/v1/assess` | Body: `{aoi, baseline_date, target_date, crop_type, force_recompute?, ground_truth_loss_pct?, reference_yield_t_ha?}`. Returns 200 `OVERLAP_HIT` or 202 `MISS`/`FORCED_RECOMPUTE`; 422 on an invalid AOI or dates. |
| `GET /api/v1/jobs?limit=25` | Job history (centroid, crop, dates, status, source) |
| `GET /api/v1/jobs/{job_id}` | Job status |
| `GET /api/v1/evidence/{job_id}/json` | Signed package plus `verification`. 202 while pending, 409 if FAILED or tampered. Header `X-AgriProof-Package-SHA256`. |
| `GET /api/v1/evidence/{job_id}/html` | Standalone printable HTML Evidence Dossier, rendered live from the verified package |
| `GET /api/v1/evidence/{job_id}/verify` | Re-run the integrity check only |
| `GET /api/v1/demo/cases` | Pre-computed demo requests |
| `GET /health` | PostGIS, Redis, MinIO and model artifact status (503 if any is down) |

Validation: `crop_type` must be one of `soybean | cotton | wheat | sugarcane`; the window must be ≤ 366 days and start on or after April 2017; the AOI must be 0.05–500 ha, valid, WGS84.

Example:
```bash
curl -s localhost:8001/api/v1/assess -H 'Content-Type: application/json' -d '{
  "aoi": {"type":"Polygon","coordinates":[[[75.7418,18.9665],[75.7437,18.9665],[75.7437,18.9683],[75.7418,18.9683],[75.7418,18.9665]]]},
  "baseline_date": "2023-07-15", "target_date": "2023-09-15", "crop_type": "soybean"}'
```

---

## 11. Testing

```bash
# Backend: 54 tests, real PostGIS/Redis/MinIO, separate agriproof_test DB and test bucket,
# eager Celery, offline pipeline runner
docker compose run --rm --no-deps agri-api python -m pytest -q backend/tests

# ML pipeline: 14 offline tests
docker compose --profile pipeline run --rm --entrypoint python agri-pipeline -m pytest -q core/models/agri/tests

# Both dashboards: browser tests. Start both apps first. New jobs get stand-in replies, so none are started
cd frontend && npm ci && npx playwright install chromium && npm run test:e2e
```

**Coverage:**
- **Canonicalisation:** invariance to ring start, winding, wrapper type and sub-precision noise; invalid geometries rejected.
- **Overlap and dates:** 95 %, 90 % and 100 % overlaps hit; 80 % and disjoint parcels miss; ±5-day dates hit and ±6 miss; a different crop or ground truth misses.
- **Edge cases:** small-inside-large parcels, FAILED-job exclusion, preference for COMPLETED jobs, force-recompute lineage, the dedup audit trail, the 4-thread concurrency race, and area limits.
- **End-to-end:** submit, eager worker, signed package, JSON and HTML. A duplicate never triggers a second pipeline run.
- **Tampering:** a tamperer who also recomputes the embedded hash is still caught by the database hash and the HMAC.
- **Zero silent nulls:**
  - rejection of silent `0.0` and `null` substitutions
  - a **SAR-missing** scenario, rebuilt through the pipeline's own `sar_features` and re-scored by the trained model, showing 4 amber `NO_SAR_OVERPASS_IN_WINDOW` rows in both JSON and HTML
  - the ground-truth block switching to measured values only when ground truth is supplied
  - no `None`, `null` or `NaN` text in any dossier
- **Pipeline:** spectral index formulas, weather features and gaps, metric definitions (MBE sign, NRMSE), the spatial split, and the BOA-offset regression.

---

## 12. Repository layout and configuration

```
backend/            FastAPI app, Celery worker, dedup/fingerprint/packaging/render services,
                    Jinja2 templates, SQL migrations, tests
backend/mining/     Mining Reports backend (from solaris-mining): its own FastAPI app, Celery worker,
                    evidence packaging, PDF report and Dockerfile. Separate from the Agriculture Reports app;
                    runs with the `mining` profile (see Quick start)
core/models/agri/   Agriculture Reports ML package: CLI, Dockerfile and tests, plus:
  common/           shared by every stage: AOI/grid, NOT_MEASURED types, demo cases
  pipelines/        one folder per stage, in run order:
    ingestion/           S2, S1, WorldCover and Open-Meteo adapters
    feature_extraction/  17-feature extractor
    training/            calibration dataset builder, per-crop RF regressor (also loads the model)
    assessment/          assessment orchestrator (`run_assessment`)
  data/             committed: cached district weather, calibration_dataset.csv, model_card.json
  artifacts/        git-ignored: agriproof_rf.joblib (run `train`)
core/models/mining/ Mining Reports pipeline (from solaris-mining): ingestion, spectral indices,
                    land-cover model, mineral tagging, validation; used by backend/mining
frontend/           PSR Labs site for both apps (Next.js, TypeScript):
  app/              pages (/, /agriculture, /mining), API proxies, styles
  components/       ui/ (shadcn/ui), common.tsx (shared by both apps), agri/, mining/
  lib/              API clients, formatting, proxy
  e2e/              browser tests (Playwright)
  legacy-agri/      previous agriculture dashboard (static SPA + nginx), kept until the new one is approved
demo/agri/          pre-computed assessment payloads for `beed` and `beed_town`
demo/mining/        pre-computed Gevra coal mine case and its seed script; loaded by backend/mining
docs/agri/          Agriculture Reports requirements-backend.txt (API + worker), requirements-pipeline.txt, screenshots
docs/mining/        Mining Reports guide, requirements-backend.txt (API + worker), requirements-pipeline.txt
                    (its project spec is backend/mining/CLAUDE.md)
infra/postgis/      base schema (initdb)
scripts/            host-side stack verification
scripts/mining/     Mining Reports CLI tools: run the pipeline, score it against ground truth
docker-compose.yml  project `solaris`: the shared `frontend`, agri-* services (+ `pipeline` profile) and mining-* services (`mining` profile)
```

Key environment variables (see `.env.example`):

| Variable | Purpose |
|---|---|
| `POSTGIS_HOST_PORT`, `REDIS_HOST_PORT`, `MINIO_API_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT`, `API_PORT`, `SOLARIS_FRONTEND_PORT`, `FRONTEND_PORT` | host ports |
| `SIGNING_KEY`, `SIGNING_KEY_ID` | HMAC key for evidence packages |
| `DEDUP_MIN_OVERLAP_RATIO` (0.85), `DEDUP_DATE_TOLERANCE_DAYS` (5) | dedup policy |
| `SEED_DEMO_ON_STARTUP` (true) | seed `demo/agri` on API start |

---

## 13. Data sources and attribution

| Data | Provider / access | Licence |
|---|---|---|
| Sentinel-2 L2A | Element 84 Earth Search STAC (primary), Microsoft Planetary Computer (fallback) | Copernicus Sentinel data, free and open |
| Sentinel-1 RTC | Microsoft Planetary Computer `sentinel-1-rtc` | Copernicus Sentinel data (RTC product terms on Planetary Computer) |
| ESA WorldCover 2021 v200 | Microsoft Planetary Computer `esa-worldcover` | CC BY 4.0 © ESA WorldCover project |
| Weather and soil | Open-Meteo historical archive (ERA5 / ERA5-Land) | CC BY 4.0, Open-Meteo.com; Copernicus Climate Change Service |
| Basemaps (UI only) | Esri World Imagery; OpenFreeMap (Positron style); OpenStreetMap tiles (previous dashboard only) | Esri terms of use with attribution; OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors (ODbL); OSM tile usage policy |

---

## 14. Limitations

- **The model is calibrated on simulated labels** (see §8). Before any operational use, replace or augment the calibration set with crop-cutting-experiment or insurer claim data, and report `parcel_ground_truth_metrics` across many parcels.
- **The crop type is declared, not verified.** WorldCover only confirms cropland.
- **Reference yields are indicative crop-level defaults,** not district statistics. Pass `reference_yield_t_ha` for real use.
- **The monsoon limits optical coverage.** Kharif baselines are often `CLOUD_OCCLUDED`; SAR and weather carry the signal and the imputation is disclosed.
- **Demo AOIs are 200 m squares, not cadastral field boundaries.**
- **The default signing key is public** (see §7).
