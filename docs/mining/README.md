# TerraProof

TerraProof monitors mining activity from open Sentinel-2 imagery and packages the results as tamper-evident evidence. It compares a baseline and a target acquisition of an AOI. It then:

- classifies every 10 m pixel with a Random Forest
- quantifies hectare change and risk patterns
- tags stockpile mineralogy with a spectral angle mapper
- seals the outputs in a SHA-256 evidence package, with a PDF audit dossier

TerraProof shares this repository with AgriProof but runs as a separate app, with its own PostGIS, Redis and MinIO. Run every command below from the repository root.

## Where things are

| Path | Contents |
|------|----------|
| `backend/mining/` | FastAPI app, Celery worker, evidence packaging, PDF report |
| `core/models/mining/` | ML pipeline |
| `frontend/mining/` | Next.js dashboard |
| `demo/mining/` | Pre-computed Gevra case and its seed script |
| `scripts/mining/` | Command-line tools |
| `docs/mining/` | This guide and the Python requirements files |

## Run the full stack

```bash
docker compose --profile mining up -d --build --wait mining-frontend mining-worker
```

Keep the service names in that command. Without them, Compose also starts AgriProof.

| Service   | URL                          | Notes                                                   |
|-----------|------------------------------|---------------------------------------------------------|
| Dashboard | http://localhost:3000        | Next.js + Leaflet; proxies `/api/*` to the API          |
| API       | http://localhost:8000/docs   | FastAPI (OpenAPI UI)                                    |
| MinIO     | http://localhost:9001        | Object storage console (`MINING_MINIO_ROOT_*` in `.env`) |
| PostGIS   | localhost:5433               | Port 5433 avoids clashing with a local PostgreSQL       |
| Redis     | localhost:6379               | Celery broker; do not share it with AgriProof           |

The API loads the pre-computed Gevra demo case (`demo/mining/gevra_2021_2024`) into PostGIS and MinIO when it starts.

Change ports and credentials with the `MINING_*` values in `.env` (see `.env.example`).

## Dashboard

- **Load Pre-Computed Demo (Gevra Mine 2021 vs 2024)** in the top bar opens the showcase instantly. Use `/?demo=1` to deep-link to it, or `/?job=<id>` for any job.
- **Case-study switcher:** opens completed live analyses or starts a new custom AOI.
- **Split-screen swipe:** compares baseline and target imagery. Turn on True-color RGB, False-color SWIR, NDVI or the ML classification raster, then drag the divider. ML land-classification polygons swipe with the comparison. Mineral tags, new stockpiles and low-confidence zones are target-date products, so they show on the target side only.
- **Basemaps:** Esri World Imagery and OpenStreetMap. Neither needs an API key.
- **Raster placement:** the pipeline renders rasters on a UTM grid, which is rotated relative to lon/lat. The dashboard places each raster through its true corner coordinates (`image_corners_wgs84`) with an affine transform, so imagery and vector polygons stay registered.
- **Sidebar:**
  - the 6 core KPIs, risk alerts, the SAM mineral breakdown, land-cover change and the validation audit
  - **Verify Cryptographic Integrity**, which re-hashes every artifact stored in MinIO
  - PDF dossier and evidence JSON downloads
- **Custom AOI:** draw a rectangle or polygon (Leaflet-Geoman), choose the dates and run a live job. A stage tracker follows the Celery worker, and the results open automatically when it finishes (usually a few minutes, mostly spent downloading imagery).

## Local development

```bash
pip install -r docs/mining/requirements-pipeline.txt -r docs/mining/requirements-backend.txt
docker compose --profile mining up -d mining-postgis mining-redis mining-minio
uvicorn backend.mining.app.main:app --port 8000
celery -A backend.mining.app.celery_app worker --pool=solo --loglevel=INFO     # --pool=solo on Windows

cd frontend/mining && npm install && npm run dev                               # http://localhost:3000
```

Outside Docker, the backend reads `.env.mining` (copy `.env.mining.example`), not `.env`, which belongs to AgriProof. If you change the `MINING_*` values in `.env`, change `.env.mining` to match.

The dashboard reads the API address from `API_INTERNAL_URL` at runtime. It defaults to `http://localhost:8000` in local development and `http://mining-api:8000` in Docker.

## Scripts

| Script | Purpose |
|--------|---------|
| `scripts/mining/run_pipeline.py` | Run the 4-stage ML pipeline from the CLI. Defaults to Gevra, 2021 vs 2024. |
| `scripts/mining/score_ground_truth.py` | Score a class map against ground-truth GeoJSON polygons (confusion matrix, IoU, kappa). |
| `demo/mining/seed_demo.py` | Rebuild the demo showcase from `outputs/gevra`, running the pipeline first if there is no saved output. Pass `--rerun` to always fetch fresh STAC data. **Replaces the saved demo** unless you pass `--dest`. |

## Caveats

- **Simulated hyperspectral data:** the hyperspectral cube is a simulated EnMAP-like product, synthesised from real Sentinel-2 pixels. It is not a measured acquisition.
- **Classifier agreement is not accuracy:** the classifier is trained on rule-based pseudo-labels. Its hold-out agreement measures consistency with those rules, not accuracy. Use `scripts/mining/score_ground_truth.py` with surveyed polygons for accuracy figures.
