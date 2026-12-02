# PROJECT: AgriProof — Satellite & Weather Crop-Loss Evidence Service

## 1. CORE OBJECTIVE & RESUME ALIGNMENT
Build a standalone, production-grade **FastAPI + PostGIS** geospatial service that converts multi-sensor satellite imagery and meteorological/soil datasets into auditable **Crop-Loss & Yield-Damage Evidence** (HTML audit report + structured JSON payload).

The architecture must strictly implement these core engineering pillars:
1. **17-Feature Geospatial & Agro-Meteorological Vector:** Fuses optical vegetation indices (Sentinel-2), C-band SAR radar backscatter (Sentinel-1), and weather/soil telemetry (Open-Meteo / NASA POWER).
2. **Random Forest Regressor & Honest Evaluation:** Predicts pixel-level and parcel-level % crop damage and estimated yield loss (`t/ha`), reporting held-out **MAE, RMSE, and NRMSE** with explicit disclosure when field-level ground-truth yield labels are unavailable for a requested AOI.
3. **SHA-256 Request Fingerprinting & PostGIS Deduplication:** Computes deterministic SHA-256 fingerprints and runs PostGIS spatial/temporal overlap queries (`ST_Intersects` + `ST_Area` overlap ratio + date window matching) to detect redundant requests and prevent duplicate compute.
4. **Explicit `"NOT_MEASURED"` Rendering (Zero Silent Nulls):** Every missing sensor band, cloud-occluded pixel group, or absent ground-truth metric is explicitly surfaced as `"NOT_MEASURED"` with a machine-readable reason code in both JSON and HTML outputs—never silent `null`s or misleading `0.0` values.

---

## 2. ZERO-COST INFRASTRUCTURE & DATA SOURCES
- **Local Docker Stack (`docker-compose.yml`):**
  - `postgis/postgis:16-3.4` (exposed on host port `5434` to avoid conflicts with local Postgres `5432` or other Docker stacks on `5433`)
  - `redis:7-alpine` (async job queue)
  - `chainguard/minio` (S3-compatible storage for rasters, HTML reports, and JSON evidence packages)
- **Free Data Ingestion Adapters (Zero Paid Keys Required):**
  - **Optical (Sentinel-2 L2A):** Element84 Earth Search STAC API (`https://element84.com`) with Microsoft Planetary Computer STAC fallback.
  - **SAR Radar (Sentinel-1 RTC / GRD):** Microsoft Planetary Computer STAC API (`sentinel-1-rtc` collection) for `VV` and `VH` backscatter. (Gracefully degrades to `"NOT_MEASURED"` if no SAR overpass exists in the window).
  - **Weather & Soil Data:** Open-Meteo Historical Weather & Soil API (`https://open-meteo.com`) — 100% free, no API key required, provides daily precipitation, temperature, vapor pressure deficit (VPD), soil moisture (`0-7cm` & `7-28cm`), and soil temperature.
  - **GEE Ingestion Interface:** Structure the ingestion layer using a clean Strategy/Adapter pattern (`GEECompatibleStacIngestor`) so the data contract mirrors Google Earth Engine feature extraction while executing immediately via free STAC APIs.

---

## 3. THE 17-FEATURE ENGINEERING VECTOR (`/core/models/agri/pipelines/feature_extraction/features.py`)
Every valid parcel/pixel sample must construct an exact, reproducible **17-feature vector** in strict order:

### Group A: Optical Vegetation & Moisture Indices (Sentinel-2 — 7 Features)
1. `ndvi_target`: Normalized Difference Vegetation Index `(B08 - B04) / (B08 + B04)` at target date
2. `ndvi_delta`: `ndvi_target - ndvi_baseline` (crop vigor drop)
3. `evi_target`: Enhanced Vegetation Index `2.5 * (B08 - B04) / (B08 + 6*B04 - 7.5*B02 + 1)`
4. `evi_delta`: `evi_target - evi_baseline`
5. `ndwi_target`: Normalized Difference Water Index `(B03 - B08) / (B03 + B08)` (canopy water stress)
6. `rendvi_target`: Red-Edge NDVI `(B08 - B05) / (B08 + B05)` (chlorophyll sensitivity)
7. `bsi_target`: Bare Soil Index `((B11 + B04) - (B08 + B02)) / ((B11 + B04) + (B08 + B02))` (exposed soil from lodging/washout)

### Group B: SAR Radar Backscatter Features (Sentinel-1 — 4 Features)
8. `sar_vv_db`: Mean `VV` backscatter in decibels (surface roughness / lodging)
9. `sar_vh_db`: Mean `VH` backscatter in decibels (volumetric canopy structure)
10. `sar_vh_vv_ratio`: Cross-polarization ratio `VH - VV` (in dB)
11. `sar_vh_delta`: `sar_vh_target - sar_vh_baseline` (structural crop flattening/flood damage)

### Group C: Weather & Soil Stress Features (Open-Meteo — 6 Features)
12. `precip_cum_mm`: Cumulative rainfall (mm) between baseline and target dates
13. `precip_anomaly_pct`: Deviation % from 10-year historical normal for the same window (drought/flood signal)
14. `gdd_cum`: Cumulative Growing Degree Days (base 10°C)
15. `heat_stress_days`: Count of days with `T_max > 35.0°C`
16. `vpd_mean_kpa`: Mean Vapor Pressure Deficit (atmospheric drought stress)
17. `soil_moisture_root_m3`: Mean root-zone soil moisture (`7-28cm`, $m^3/m^3$)

*Note: If any sensor group (e.g., SAR) is unavailable for a specific date window, record its features as `"NOT_MEASURED"` in the audit log and use a trained fallback imputation mask for inference while surfacing the exact missingness rate in the final evidence report.*

---

## 4. DEDUPLICATION, ML MODEL & EXPLICIT "NOT_MEASURED" CONTRACT

### A. SHA-256 Fingerprinting & PostGIS Overlap Check (`/backend/services/dedup.py`)
- Normalize the input GeoJSON polygon (snap coordinates to 6 decimal places, enforce valid winding order) and compute:
  `request_fingerprint = SHA256(canonical_geojson + baseline_date + target_date + crop_type)`
- Before running a new pipeline job, execute a PostGIS spatial/temporal query:
  - Check exact `request_fingerprint` match, OR
  - Check spatial overlap `ST_Area(ST_Intersection(geom, existing_geom)) / ST_Area(geom) >= 0.85` AND date window overlap within `±5 days`.
- If a match is found (and `force_recompute=False`), return HTTP `200` with `"deduplication_status": "OVERLAP_HIT"`, the overlapping job ID, overlap %, and cached evidence package.

### B. Random Forest Regressor & Comprehensive Held-Out Validation (`/core/models/agri/pipelines/training/regressor.py`)
- Train a `RandomForestRegressor` (`n_estimators=200`, `random_state=42`) on a curated agronomic calibration dataset (modeling drought, flood/lodging, and heat-wave yield loss curves across Indian Kharif/Rabi crops: Soybean, Cotton, Wheat, Sugarcane) fused with real Sentinel-2/Open-Meteo observations.
- Compute and store held-out validation metrics on a 20% spatially stratified test split:
  - **MAE** (Mean Absolute Error in % yield loss)
  - **RMSE** (Root Mean Squared Error)
  - **NRMSE** (Normalized RMSE %)
  - **R² Score** (Coefficient of Determination — variance explained)
  - **Mean Bias Error (MBE)** (Detects systematic over- or under-estimation of insurance payouts)
- **Explicit Disclosure Rule in HTML & JSON Renderers:** Both the JSON payload and Jinja2 HTML report must explicitly render two distinct metric blocks:
  1. `calibration_holdout_metrics`: Held-out MAE, RMSE, NRMSE, R², and MBE from the reference validation set.
  2. `parcel_ground_truth_metrics`: Explicitly flagged with `"status": "NOT_MEASURED"` (`"reason": "NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED"`) and rendered with a visible amber `NOT MEASURED` badge in the HTML report unless actual post-harvest ground-truth yield data is supplied—preventing silent nulls downstream.

### C. Zero Silent Nulls Policy (`/backend/schemas/evidence.py`)
- Create a custom Pydantic type `MeasuredValue[T]` that serializes missing data strictly as:
  `{"status": "NOT_MEASURED", "value": null, "reason": "<EXPLICIT_REASON_CODE>"}`
- Never allow raw `None` or silent `0` substitution in final evidence JSONs or HTML tables.

---

## 5. DELIVERABLES & INTERVIEW DEMO SHOWCASE
1. **FastAPI + Celery Backend (`/backend`):**
   - `POST /api/v1/assess`: Submit AOI GeoJSON + dates + crop type (runs SHA-256 + PostGIS overlap check first).
   - `GET /api/v1/evidence/{job_id}/json`: Returns full tamper-evident JSON with SHA-256 package signature, 17-feature summary, `"NOT_MEASURED"` audit table, and MAE/RMSE/NRMSE disclosure.
   - `GET /api/v1/evidence/{job_id}/html`: Renders a clean, standalone, printable **HTML Evidence Dossier** (via Jinja2) featuring parcel maps, 17-feature breakdown table with highlighted `"NOT_MEASURED"` badges, weather stress timeline, model validation disclosure, and SHA-256 fingerprint footer.
2. **Pre-Cached Interview Demo Case (`/demo/agri`):**
   - Pre-compute a real agricultural parcel case study: **Marathwada Drought & Kharif Soybean Stress (Beed District, Maharashtra — `Lat: 18.989, Lon: 75.760`, July 2023 vs. September 2023)** using real Sentinel-2 + Open-Meteo data.
   - Include a lightweight Next.js or clean single-page interactive UI (`http://localhost:3001`) with a **"Load Demo Parcel (Marathwada Soybean)"** button, interactive map, overlap-check tester button ("Test Duplicate AOI Detection"), and instant HTML/JSON evidence viewer.

---

## 6. EXECUTION MILESTONES FOR CLAUDE CODE
- **Milestone 1:** Scaffold repository (`/backend`, `/core/models/agri`, `/frontend`, `/demo`, `docker-compose.yml` with PostGIS on port `5434`) and verify Docker health.
- **Milestone 2:** Build `/core/models/agri` (17-feature extractor for Sentinel-2 + Sentinel-1 + Open-Meteo, Random Forest Regressor, held-out MAE/RMSE/NRMSE evaluator, and `"NOT_MEASURED"` tracker) and run CLI verification on the Beed, Maharashtra parcel.
- **Milestone 3:** Build FastAPI + PostGIS SHA-256 deduplication engine + Jinja2 HTML/JSON evidence renderers + automated tests proving: (a) duplicate/overlapping AOI detection works, and (b) missing SAR/ground-truth renders explicitly as `"NOT_MEASURED"`.
- **Milestone 4:** Build the clean frontend UI on port `3001` with 1-click Demo Load, Duplicate Overlap Demo button, and live HTML/JSON report preview, plus a complete `README.md`.

---

## 7. LOCAL DEV NOTES (added during Milestone 1)
- Compose project `solaris`: AgriProof services are `agri-*`, mining services are `mining-*`. Service names are also the hostnames containers use.
- Host ports (defaults in `docker-compose.yml`, overridable in `.env`): PostGIS `5434`, Redis `6380`, MinIO API `9010` / console `9011`, FastAPI `8001`, shared site `3000`, previous agri dashboard `3001`. Redis/MinIO/API are shifted off their usual ports because the mining (TerraProof) stack uses `6379`, `9000-9001`, `8000`, `5433`. That stack is the `mining` profile in `docker-compose.yml` (`backend/mining`, `MINING_*` variables); it must not share Redis with AgriProof.
- MinIO image is `cgr.dev/chainguard/minio` (distroless, no shell) so it has no in-container healthcheck; health is probed from the host (`/minio/health/live`, `scripts/verify_stack.py`).
- Python venv: `.venv` (Python 3.14). Verify stack: `.venv/Scripts/python -m scripts.verify_stack`; tests: `.venv/Scripts/python -m pytest backend/tests`.
- DB schema is bootstrapped by `infra/postgis/init/01_schema.sql` on first volume init only — schema changes later need `docker compose down -v` or a migration.
- **ML pipeline runs in Docker (Python 3.12)**, not the 3.14 venv: image `agriproof-pipeline` (`core/models/agri/Dockerfile`, compose profile `pipeline`). Commands: `docker compose --profile pipeline run --rm agri-pipeline {features|build-calibration|train|assess} [--demo beed|beed_town]`; tests: `docker compose --profile pipeline run --rm --entrypoint python agri-pipeline -m pytest -q core/models/agri/tests`. On Git Bash prefix with `MSYS_NO_PATHCONV=1`. The host `.venv` (Python 3.14) is now only for `scripts.verify_stack`; the API and worker run in the `agriproof-app` image (`backend/Dockerfile`).
- **Demo coordinate:** the §5 coordinate (18.989 N, 75.760 E) is Beed *town* (WorldCover: 399/400 px built-up). Default demo `beed` uses the nearest 100%-cropland 200 m square ≥ 3 km away (18.96744 N, 75.74274 E); `beed_town` is kept as a negative control that must return `AOI_NOT_CROPLAND`.
- **Calibration labels are SIMULATED** (real Open-Meteo weather for 15 districts, Beed excluded; simulated yield-loss labels + optical/SAR responses). Every renderer must keep that disclosure next to `calibration_holdout_metrics`.
- **Earth Search gotcha:** items with `earthsearch:boa_offset_applied: true` already have the −1000 DN offset removed even though `raster:bands` still says `offset: -0.1`; applying it again gives NDVI > 1. When the flag is `false` or missing, it's often wrong too. Mining handles this, but agri doesn't yet: see `docs/agri/TASKS.md`.
- **Backend (Milestone 3):** `docker compose up -d --wait agri-api agri-worker` → API on `http://localhost:8001` (docs at `/docs`). On start-up the API applies `infra/postgis/init/01_schema.sql` + `backend/db/migrations/*.sql` (idempotent) and seeds `demo/agri/*/assessment.json` as signed COMPLETED jobs (`source='demo_seed'`). Tests: `docker compose run --rm --no-deps agri-api python -m pytest -q backend/tests`. They use a separate `agriproof_test` DB and the `agriproof-test-evidence` bucket, eager Celery, and an offline pipeline runner (`backend/worker/tasks.py: PIPELINE_RUNNER`).
- **Dedup policy decisions beyond §4A:** a match also requires the same `crop_type`, `ground_truth_loss_pct` and `reference_yield_t_ha`. FAILED jobs never match, PENDING/RUNNING jobs do (so in-flight work is never duplicated), and COMPLETED jobs are preferred. Both exact and spatial matches return `deduplication_status: "OVERLAP_HIT"` with `match.match_type` set to `EXACT_FINGERPRINT` or `SPATIOTEMPORAL_OVERLAP`. Check-and-insert is serialised by a transaction-scoped advisory lock. The fingerprint is no longer UNIQUE (a `force_recompute` job shares it and records `supersedes_job_id`).
- **Evidence packages:** SHA-256 over canonical JSON, stored in MinIO and in `assessment_jobs.package_sha256`, plus HMAC-SHA256 with `SIGNING_KEY`. The default key `local-dev` is public, so set a real `SIGNING_KEY` before any non-demo use. Tampering returns 409 `INTEGRITY_CHECK_FAILED`, and the dossier shows a red banner.
- **Frontend:** `frontend/` is one Next.js + TypeScript site for both apps (host `3000`): `/agri`, `/mining` and a home page. Its server proxies `/api/agri/*` to `agri-api` (`/api/v1/*`, and `/api/agri/health` to `/health`) and `/api/mining/*` to `mining-api` (`/api/*`), so there is no CORS. It must keep working when either app is off. Fonts and map libraries (including MapLibre's worker) are bundled, so no code loads from a CDN at runtime. Map tiles, and the Streets map's style, fonts and icons, do come from outside. Show API data as React text, never `dangerouslySetInnerHTML`; MapLibre treats `setHTML` and credits as HTML, so use `setText` or `setDOMContent`, and escape credits. Nest each app's CSS under `.agri-app` or `.mining-app`. Agri links: `/agri?demo=beed`, `?demo=beed&dup=1`, `?demo=town`, `?job=<id>`. Tests: `npm run test:e2e` in `frontend/` (both apps must be running).
- **Updates:** open tabs keep running old code after a deploy. Each build gets an ID (`next.config.ts`), and `components/UpdateNotice.tsx` compares the tab's ID with `/api/version`. It offers a refresh, but never refreshes by itself. Anything a refresh would clear must call `useUnsavedWork` (`lib/unsaved.ts`), so the user is asked first. Tabs can be out of date, so the API must still accept what the previous version of the page sends.
- **Maps:** MapLibre GL JS, which replaced Leaflet on 2026-11-30 at the user's request. Streets is OpenFreeMap's Positron style and Satellite is Esri. Neither needs a key. Shared code is in `frontend/lib/map/` and `frontend/components/map/`.
  - Never call `setStyle`, because it removes our layers. `showBasemap` adds backgrounds under them, and `SLOTS` sets the drawing order. Our layers must still work when OpenFreeMap is down.
  - Mining's swipe uses a second map (`useBaselineMap.ts`) on top of the main one. Anything on the main map that must show on the left needs a copy there. Keep its solid background, or target images could show under the Baseline label.
  - Terra Draw only draws new shapes. `AreaHandles.tsx` does the editing (only Agri has it now), because Terra Draw rejects holes and coordinates with more than 9 decimals, and uploads can have both.
  - MapLibre's CSS isn't in a layer, so it overrides `@layer components`. Without the `position: absolute` rule in `globals.css`, maps have no height.
  - Agri's Satellite has no Esri labels, because their dashed borders could look like evidence. Zoom levels are one lower than Leaflet's.
  - Shapes are drawn on a canvas, so browser tests use `layersOn`, `imagesOn` and `boxOnMap` from `e2e/helpers.ts`. Also look at the maps after changing how they're drawn.
  - `public/basemap-streets.png` is a saved picture of Positron, used as the Streets preview.
- **Browser tab:** every page's tab is named "PSR", with our own black Sputnik icon (`public/sputnik.svg`), at the user's request (2026-12-01). The site itself is still called Solaris. Browsers keep icons for a long time, so use a new filename if it changes.
- **Design:** shadcn/ui on Tailwind CSS, with a light theme and the Inter font (the user chose this on 2026-11-30, replacing an earlier Geist-style design). The colours are in `frontend/app/globals.css`. `components/ui` holds the official shadcn components: add more with `npx shadcn@latest add <name>`, then check any new packages. Every dropdown and date field uses shadcn in both apps (the user's choice, 2026-12-01), so never use the browser's own `<select>` or `type="date"`. Use `Select` from `components/common.tsx`, `components/DatePicker.tsx` for one date, and Explore's `DateRangePicker` for a range. Both pickers use `components/DateCalendar.tsx`, whose month and year lists are also shadcn Selects. Keep those lists `relative`, or the Previous and Next bar blocks clicks on them. Keep `DateCalendar`'s own `Root` too: shadcn's is made again on every update, which replaces the whole calendar and closes its lists. Pages are built ahead of time, so only show anything based on today's date after a click, such as in a dialog. Otherwise, React reports an error from the day after the build. `DatePicker` focuses the chosen day itself (`focusDay`), because dialogs undo the calendar's own focus, which breaks the arrow keys. Our only change there is in `slider.tsx`, which names the handle for screen readers. `components/common.tsx` wraps them for both apps. Put app CSS in `@layer components` so Tailwind classes win over it. Menus, popovers and dialogs open outside `.agri-app` and `.mining-app`, so style their contents with Tailwind classes. Use theme colours, except for colours that show data. Mining's layout is modelled on Pixxel's Aurora Explore page: never use Pixxel's name, logo, images or code, and never add buttons that do nothing. In Explore, every mining control must be in the sidebar. Borders also match Aurora's, in both apps: `--border` for dividers, `--input` for fields and buttons, and `--hairline` (0.5px) for buttons, fields, menus, and mining's AOI table and toolbar lines. Main dividers and panel edges stay 1px. Use `--control`, not `--input`, for switches that are off, empty checkboxes and progress dots, so they stay easy to see. Playwright's `deviceScaleFactor` rounds half pixels up, so check them with `--force-device-scale-factor=2`. Text and icon sizes were measured from Aurora on 2026-11-30, at the user's request. Text is mostly 12/16px, with 11/14px buttons and 14/20px titles. Icons use `--icon-sm` (12px, beside details), `--icon` (15px, in buttons and menus) or `--icon-lg` (16px, in the icon strip, map buttons and close buttons), except for the 10px ticks on images. Buttons in the icon strip and on the map are 32px, and other icon buttons are 24px. In Explore, the top bar shows only the section's name, with no buttons, and mining has no Online label, only a message when it's offline (the user's choice).
- **AOIs (mining):** modelled on Aurora's AOIs pages at the user's request (2026-11-30), replacing the Analyses, Layers and Report sections. Code: `frontend/components/mining/aois/` and `lib/mining/aois.ts`.
  - `/mining` is the AOIs page: a table of analyses and AOIs saved in Explore. It's the default page. `?job=<id>` or `?aoi=<id>` opens one, with `&tool=overview|scenes|visualization` (the default is scenes). Older links with `tool=report` or `tool=layers` open the analysis's results (and its Layers card), and must keep working. Keep old `?job=` links and Back and Forward working.
  - An open AOI has two sidebars in Explore's style (the user's requests, 2026-12-01). The first (`aois/RunsPanel.tsx`, `RunCard.tsx`) has a card for each analysis of the area, because one AOI can have many. They use the same card as Explore's images (`components/mining/ImageCard.tsx`, the user's request), so use it for new ones too, and change it in one place. Their rows are the target date, baseline, satellite or status, and start time, and each must fit on one line: the user had the name and cloud cover removed, so don't add them back. Choosing one opens its results in the second (`ResultsSidebar.tsx`), and the cards stay. It has the whole report (`report/JobReport.tsx`, the user's request), and there's no separate Report. Nothing in it can be cut off, except the hash and checksums, which are shortened on purpose. The Layers button in its header (only for a finished analysis on the map) opens `LayerPanel.tsx`, a floating card like Explore's filters, with every layer setting (the user's request, 2026-12-02). There's no Layers button on the right any more, so don't add it back. Use its flat sections, thin lines, `Rows` and `ShareBars`, not heavy boxes or large bold text. The last integrity check is kept in `IntegrityPanel`, because closing the results removes it. A saved AOI keeps its own map. With an analysis on the map, choosing another changes the map too, so results never sit beside another analysis's map. The cards are kept while that loads, because they all have the same outline (`fits` in `useAoiResults.ts`). Never show one AOI's results while another's load, or show an error as "not analysed".
  - From 1700px wide (`BOTH_WIDTH`), the results and a tool panel fit together, and an analysis starts with its results open. Below that, opening one closes the other. At 861-1100px, the results replace the cards until they're closed. On phones, everything is stacked. Opening the results refits the map if all of the AOI was in view, and otherwise keeps the user's zoom. Focus moves to the Results heading, not its close button, or that button's tooltip appears.
  - Saved AOIs and analyses aren't linked in the database, so they're matched by outline (`SAME_OUTLINE` in `db.py`), rounded to 9 decimals because `JOB_COLUMNS` rounds outlines too. Areas that only overlap must never match. Browser tests have no other analyses unless they add some (`noOtherAnalyses` in `e2e/helpers.ts`).
  - The sidebars start hidden on screens 861–1239px wide, and are below the map on phones. Swipe starts in the middle of the part of the map that can be seen.
  - An open AOI's tools float over the map, and it shows one image until the user chooses Swipe or Timeline in Compare.
  - Run analysis is a labelled, grey (`secondary`) button at the top of the runs sidebar (the user's choices, 2026-12-02). It's the only way to start an analysis: the user had the New section, and the Report and Analysis buttons on the right, removed on 2026-12-01, so don't add them back. It opens `aois/AnalysisDialog.tsx` (form: `AnalysisForm.tsx`), which uses the open AOI's outline. Its "What it does" must match `core/models/mining/`, and must say that the minerals are simulated. Draw AOI and Upload AOI open Explore, but never replace an unsaved AOI there (`makeRoom`). After saving, Explore clears everything, including its filters, ready for the next AOI (the user's request, 2026-12-02). Only the "Saved" message is left, and its **Open AOI** leads to Run analysis, and the save form says if the AOI can't be analysed. It always creates a new analysis and never changes the open one. Saved AOIs start with their own date range, but `suggestDates` (`lib/mining/analysis.ts`) keeps the suggested dates more than 30 days apart: the pipeline searches 15 days either side of each date, so closer dates could both use the same image. Keep `WINDOW_DAYS` the same as `window_days` in `ingestion.py`. It picks its own images, so never say it uses the ones in Scenes. Don't show the AOI's size there: the browser's estimate differs slightly from the pipeline's.
  - Timeline (`aois/Timeline.tsx`) is modelled on Subframe's Cue scrubber, but the code is our own. Its date must always match the image on the map: the old image and date stay until the next one has loaded (`useLoaded`), and Play waits. Nearby images load early but stay transparent. Hide target-date shapes on the baseline image, because they weren't there yet.
  - The map stays loaded behind the table, but is `inert`. Panels stay mounted while hidden, so things such as searches are kept. Replies are ignored if the user has gone elsewhere (`visit` in `Dashboard.tsx`).
  - There's no Load demo button (the user had it removed on 2026-12-01). The Gevra demo is still in the table, and `?demo=1` links still work.
  - Sorting is done by clicking the table's headings. There's no Display menu, grouping or hidden columns, unlike Aurora: the user had them removed on 2026-12-01, so don't add them back. AOIs with no cloud value always go last.
  - The AOI table's rows use 12/16px text, like its headers. Aurora's are 14/20px, but the user asked for matching sizes on 2026-12-01.
  - Analyses can't be renamed, because the sealed evidence includes the name. There are no Project or Created By columns, because we don't store them.
- **Visualization (mining):** 54 spectral indices, modelled on Aurora's Visualization presets at the user's request (2026-11-30). Code: `backend/mining/app/{indices,visualize}.py`, and `Visualization`, `IndexLegend` and `useIndices` in `frontend/components/mining/aois/`. Aurora's Custom tab isn't built.
  - Indices work for a saved AOI's Sentinel-2 images (polygons only) and an analysis's two dates. They're calculated on this machine when asked for, and nothing is stored. They must never change an analysis or its sealed evidence. Clients send IDs; addresses and outlines come from the database.
  - **The offset matters most.** ESA adds 1000 to file values from processing version 04.00. If it's left in, or removed twice, every index is wrong but still looks believable. Microsoft's files still have it. Earth Search's usually don't, but its `boa_offset_applied` label can be wrong when it isn't True. The rule is in `core/models/mining/radiometry.py`, and the pipeline and Visualization must both use it. If the offset isn't clear, skip the image or show nothing: never guess. Bright deserts mean that high values don't prove the offset is there, so don't "fix" the rule by treating them that way.
  - Formulas come from published sources, and descriptions are our own: never copy Aurora's. `formula` is shown to the user and decides which bands are read, so keep it the same as `calculate`, and add a hand-worked value to `test_visualize.py`.
  - Each index has one fixed range, so colours can be compared between dates. Never stretch each image separately. Use one colour that gets darker, or two with grey at zero, never a rainbow. After changing a range, look at real images.
  - The map and scale must always match: no scale is shown while loading, after an error, or for images that can't have one. Image addresses include `VERSION`, so browsers never reuse an image drawn with an old scale. All the previews are one image, in the list's order. Each fills its square by cropping, never stretching (the user's request, 2026-12-01): `preview_frame` picks the part from the outline, so only that part is read (reading all of a long area took 6 times as long in one test). If data is missing there, one small read finds a better part. Anything outside the outline stays transparent. Don't enlarge them in CSS instead, because that blurs long areas.
  - Links can contain keys, so only log error types. Keep the limits on calculations, reads and the band cache.
- **Explore (mining):** `backend/mining/app/explore.py`, `frontend/components/mining/explore/` and `map/ExploreLayers.tsx`. It searches Microsoft's Planetary Computer for images from six public satellites. Our API does the searches, and the browser loads previews and map tiles straight from Microsoft. The API builds those links itself, so never fetch a URL sent by a client. It makes no requests until the user opens Explore, and it must never start an analysis. Its AOI can be any size or a point, even though those over 150 km² and points can't be analysed. Saved AOIs are in the `explore_areas` table, which stores image IDs. Their images are cropped to the AOI's exact outline before saving (the user's request, 2026-11-30) and kept in MinIO (`rasters` bucket, `explore/crops/`). An AOI is only saved once every crop is stored; points are the exception. The page crops first, to show progress. `ensure_crops` crops anything it missed (up to 24 images), so a tab opened before an update can still save without losing work. With an AOI, never show the full image, even while its crop loads. A crop must be transparent outside the outline and use EPSG:3857, so it lines up on the map. MapLibre's image sources can't carry a credit, so `CroppedImage` adds one separately. Sentinel-2 is cropped on this machine (`backend/mining/app/cropper.py`), with Microsoft's image service as the fallback. The other satellites still use the service; test each one before moving it. Because the fallback hides failures, check for `X-Cropped-By: this machine` on a real image after changing the cropper. Image links contain temporary access keys, so only log error types. Keep reading the file's smaller copies for large areas, the limit of four crops at once, the storage address check, and the 1 GB limit (`MAX_CROPS_BYTES`). Raise `CROP_VERSION` if old crops shouldn't be reused. The API applies the frequency filter before the 500-image limit, so don't move it to the browser. Show "—" for values the catalogue doesn't have. Browser tests must use stand-in replies. After changing how images are drawn, look at a real one: overexposed images still return 200.
- **Previous agri dashboard:** `frontend/legacy-agri/` (static SPA + nginx, host `3001`) stays until the user approves `/agri`. Do not add features to it.
- Fresh-clone order: build the pipeline image and run `train` before `docker compose up`, because the API healthcheck (and therefore the frontend) needs the model artifact.
