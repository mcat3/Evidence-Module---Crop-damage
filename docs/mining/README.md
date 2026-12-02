# Mining Reports

Mining Reports monitors mining activity from open Sentinel-2 imagery and packages the results as tamper-evident evidence. It compares a baseline and a target acquisition of an AOI. It then:

- classifies every 10 m pixel with a Random Forest
- quantifies hectare change and risk patterns
- tags stockpile mineralogy with a spectral angle mapper
- seals the outputs in a SHA-256 evidence package, with a PDF audit dossier

Mining Reports shares this repository with Agriculture Reports but runs as a separate app, with its own PostGIS, Redis and MinIO. Run every command below from the repository root.

## Where things are

| Path | Contents |
|------|----------|
| `backend/mining/` | FastAPI app, Celery worker, evidence packaging, PDF report |
| `core/models/mining/` | ML pipeline |
| `frontend/` | PSR Labs site, shared with Agriculture Reports. Mining is in `app/mining/`, `components/mining/` and `lib/mining/` |
| `demo/mining/` | Pre-computed Gevra case and its seed script |
| `scripts/mining/` | Command-line tools |
| `docs/mining/` | This guide and the Python requirements files |

## Run the full stack

```bash
docker compose --profile mining up -d --build --wait frontend mining-api mining-worker
```

Keep the service names in that command. Without them, Compose also starts Agriculture Reports.

| Service   | URL                          | Notes                                                   |
|-----------|------------------------------|---------------------------------------------------------|
| Dashboard | http://localhost:3000/mining | Next.js + MapLibre; proxies `/api/mining/*` to the API   |
| API       | http://localhost:8000/docs   | FastAPI (OpenAPI UI)                                    |
| MinIO     | http://localhost:9001        | Object storage console (`MINING_MINIO_ROOT_*` in `.env`) |
| PostGIS   | localhost:5433               | Port 5433 avoids clashing with a local PostgreSQL       |
| Redis     | localhost:6379               | Celery broker; do not share it with Agriculture Reports           |

The API loads the pre-computed Gevra demo case (`demo/mining/gevra_2021_2024`) into PostGIS and MinIO when it starts.

Change ports and credentials with the `MINING_*` values in `.env` (see `.env.example`).

## Dashboard

The icon strip switches between two sections and links to the home page and Agriculture Reports. Job progress, errors and the offline message show in every section.

| Section | Contents |
|---------|----------|
| **Explore** | Create an AOI and find satellite images of it. See [Explore](#explore) |
| **AOIs** (opens first) | A table of every analysis, and every AOI saved in Explore. Search or filter it, and click **Name**, **Dates**, **Cloud cover** or **Created On** to sort it. Click a row to open that AOI |

Explore and open AOIs have sidebars, which can be hidden. An open AOI also has tools on the right of its map. Choose a tool again to close its panel.

An open AOI's **first sidebar** has a card for each analysis of exactly that area, newest first, because one AOI can have many. Each looks like an image in Explore, and shows its land cover, target date, baseline date, satellite and when it was started (UTC). Its name is with its results. Failed and unfinished ones are marked. Areas that only overlap aren't included.

Choose a card to open its **results** in a **second sidebar** beside the cards. It has the whole report: images, key metrics, risk alerts, evidence and downloads, land cover and how it changed, minerals, and the validation audit. For the analysis on the map, **Layers** at the top of the results opens a card beside them, like Explore's filters: basemap, comparison and date shown, imagery, opacity, overlays and legends, with **Reset layers**. To close the results, use **✕** or choose the card again.

- **An AOI saved in Explore** keeps its own map. **Show on map** opens the chosen analysis.
- **An analysis** is on the map, so its card has a **pin**. Choosing another one changes the map too, so the results always match it.

| Screen width | Layout |
|--------------|--------|
| 1700px or more | The cards, results and a tool panel all fit. An analysis starts with its results open |
| 1101–1699px | Opening the results closes the tool panel, and opening a tool closes the results |
| 861–1100px | As above, but the results also replace the cards until you close them |
| 860px or less (phones) | Below the map: the tools, then the cards, then the results |

The sidebars start hidden at 861–1239px.

| Tool | Contents |
|------|----------|
| **Overview** | ID, area, satellites, dates and position, with a GeoJSON download |
| **Scenes** | The AOI's images. Click one to show it on the map, view its details, or download the image shown |
| **Compare** (AOIs with two or more dated images) | **Single** shows one image, **Swipe** (analyses only) puts both dates side by side, and **Timeline** moves through the images by date |

**ML models**, beside Visualization, lists the models that can run on the AOI, each with a description and **ⓘ** for its steps. There's one for now, **Mining activity** (land cover, change, risks and simulated minerals). Choosing a model shows its runs in the sidebar, under its name.

**Run analysis**, above the cards, asks for a name and dates, then saves the result as a new analysis. The open AOI never changes. An AOI saved in Explore starts with its own date range. If those dates are 30 days apart or less, both could use the same image, so the suggested baseline is a year before the target date instead. An analysis starts with the dates it used before. You can change any of these. For each date, the pipeline picks its own Sentinel-2 image from up to 15 days before or after, so it may not use the images in Scenes. AOIs over 150 km² and points can't be analysed, and the sidebar or the form says why. Without a baseline date, change isn't measured and risks aren't checked. The report says so.

**Timeline** has one bar per image, oldest first. The bars are all the same width, and the line below them gives the real number of days since the first image. Hover to preview a date. To choose an image, click, drag, use the arrow keys or press **Play**. The heading always describes the image on the map: it doesn't change until the next image has loaded, and Play waits for it. Shapes found on an analysis's target date, such as new stockpiles, are hidden on the baseline image. An analysis only has its two dates, while an AOI saved in Explore has every image saved with it.

If the site is updated while a tab is open, the tab shows **A new version of PSR Labs is available** within about a minute, or when you return to it. It never refreshes by itself. If refreshing would clear an unsaved AOI in Explore, or an area in Agriculture, it says so and asks first. **Later** hides the message for 15 minutes.

Use **AOIs** at the top, or the browser's Back button, to return to the table. The **⋯** menu copies a link to the AOI. For an AOI saved in Explore, it can also open it there for editing. Opening one of these sends its image IDs to Microsoft's Planetary Computer to get their details. Its cropped images come from our own storage, but a point's images come from Microsoft.

Analyses can't be renamed, because their sealed evidence includes the name. AOIs can't be deleted from the site yet. The map buttons change the background, zoom to the current area, and zoom in and out.

- **Upload:** in **Explore**, the area is searched straight away. **Draw AOI** and **Upload AOI** on the AOIs page also use Explore. If it already has an unsaved AOI, they show that instead, and ask you to save or discard it first. Choose a GeoJSON file (up to 1 MB) with exactly one polygon in longitude and latitude (WGS84). The browser checks the file and uses only the area's outline. Explore sends that outline to our API, which searches Microsoft's Planetary Computer with it. No analysis starts until you run one.
- **Gevra Open-Cast Coal Mine** on the AOIs page is the showcase (2021 vs 2024). Links: `/mining?demo=1` for the showcase, `/mining?job=<id>` for an analysis, and `/mining?aoi=<id>` for an AOI saved in Explore. Add `&tool=overview`, `scenes`, `visualization` or `models` to choose the panel. The default is scenes. Older links with `&tool=report` or `&tool=layers` open the analysis's results, or its Layers card.
- **Split-screen swipe:** choose **Swipe** in Compare to compare baseline and target imagery. In the results' Layers card, choose True-color RGB, False-color SWIR, NDVI or the ML classification raster, then drag the divider. ML land-classification polygons swipe with the comparison. Mineral tags, new stockpiles and low-confidence zones are target-date products, so they show on the target side only.
- **Basemaps:** Esri World Imagery, and OpenFreeMap's Positron style (OpenStreetMap data). Neither needs an API key. Maps need a browser with WebGL 2.
- **Raster placement:** the pipeline renders rasters on a UTM grid, which is rotated relative to lon/lat. The dashboard places each raster through its true corner coordinates (`image_corners_wgs84`) with an affine transform, so imagery and vector polygons stay registered.
- **Report:**
  - the 6 core KPIs, risk alerts, the SAM mineral breakdown, land-cover change and the validation audit
  - **Verify Cryptographic Integrity**, which re-hashes every artifact stored in MinIO
  - PDF dossier and evidence JSON downloads
- **Custom AOI:** to analyse an AOI in the table, open it and choose **Run analysis**. For a new area, draw or upload it in Explore (up to 150 km²), select at least one image and save it. Then choose **Open AOI** and **Run analysis**. A stage tracker follows the Celery worker, and the results open automatically when it finishes (usually a few minutes, mostly spent downloading imagery).

## Explore

Explore finds public satellite images. It doesn't start analyses. To analyse an AOI, save it, open it and choose **Run analysis**. After saving, Explore starts again with nothing selected and its usual filters, ready for the next AOI. Choose **Open AOI** in the message to open the one you saved, or **Saved areas** to change it.

1. Opening Explore searches the part of the map you can see. After you move the map, choose **Search this area** to search again. Click an image to see it on the map.
2. Create an AOI by drawing a rectangle, circle, point or polygon, or by uploading a file. Its size is shown inside it on the map, or just above it if it's too small to fit. It is searched straight away, and again whenever you change the filters.
3. Click images to select them, and click again to deselect them. The **All** and **Selected** tabs appear at the top of the sidebar once there is an AOI. **All** shows the search results, and **Selected** shows your choices, even if they came from another satellite. The map shows one image at a time.
4. Once there is an AOI, the map shows each image **cropped to its outline**. **Save** crops every selected image and stores it as a PNG, then saves the AOI and its filters. The AOI isn't saved until every crop is stored. If an image can't be cropped, remove it or try again. A saved AOI's map, scenes, timeline and downloads all use its crops, and **Export cropped image** downloads one without saving it. A point has no outline to crop to, so its images are shown in full and only their IDs are saved. Reopen it from **Saved areas**, which appears when there is no AOI, or from the AOIs page. **Download** saves the AOI as GeoJSON. **Discard** clears the AOI and selection without asking, but doesn't delete a saved area. Saved areas can't be deleted from the site yet.

To change the dates, choose the first and last day in the calendar, in either order. The default filters are Sentinel-2, the last 12 months, every image and up to 100% cloud. The other satellites are Landsat 8-9, MODIS SR 8-Day 250m, MODIS NBAR Daily, MODIS LST/E 8-Day and Sentinel-1 (RTC). Cloud cover is for the whole image, not just your AOI, and radar (Sentinel-1) has none. A search shows up to 500 of the newest images and says if there are more.

**Frequency** can be All (every image), Daily, Weekly, Monthly or Custom (1 to 365 days). Except for All, it keeps up to one image per period: the one likely to show the most of the area clearly, or the newest if there's a tie. This is an estimate based on how much of the area the image covers and the cloud cover of the whole image. Days and months use UTC dates. Weekly and Custom periods are counted from the start date. Because only one image is kept, it may not cover all of a large area. These searches check up to the newest 3,000 images. If there are more, they leave out the oldest period they reached, because it may be incomplete, and say the search was cut short.

**Crops:** Sentinel-2 crops take a few seconds each, or about 20 seconds for a very large AOI (70 × 70 km). Up to four run on this machine at once, and the rest wait. The API's `X-Cropped-By` header (for previews) and `cropped_by` value (when storing) say `this machine` or `image service`. If cropping on this machine fails, the API log says so. Crops use the satellite's own detail, up to 2,048 pixels on the longest side, so very large AOIs lose some detail. Anything outside the outline, and any gap in the image's data, is transparent. AOIs that reach beyond 85° north or south can't be cropped to. Crops are stored in MinIO's `rasters` bucket under `explore/crops/`, and the same image and AOI are only stored once. Saving stops when they reach about 1 GB in total, because a full Docker disk can crash the databases. Removing an image from a saved AOI doesn't delete its crop, and the site can't delete crops yet.

**What is sent:** the mining API sends the area, dates, satellite and cloud limit to Microsoft's Planetary Computer. Sentinel-2 images are cropped on this machine, reading only the parts of the file it needs from Microsoft's storage. For the other satellites, or if that fails, the AOI's outline and the image ID are sent to Microsoft's image service, which crops the image. Your browser loads previews and map tiles from Microsoft directly. Nothing is sent until you open Explore, or an AOI saved there.

| Endpoint | Purpose |
|----------|---------|
| `GET /api/explore/satellites` | Available satellites |
| `POST /api/explore/search` | Find images by area, dates, satellite, cloud cover and frequency |
| `POST /api/explore/images` | Look up saved images by ID, and their crops if an area is given |
| `POST /api/explore/crops` | Crop an image to an area and store it |
| `POST /api/explore/crops/preview` | The same crop as a PNG, without storing it |
| `GET /api/explore/crops/{key}` | A stored crop |
| `GET` or `POST /api/explore/areas` | List or save AOIs |
| `POST /api/explore/areas/{id}` | Update a saved AOI |

## Visualization

Open a saved AOI or a finished analysis, then choose **Visualization** (the palette icon) to show one of 54 spectral indices, such as NDVI (vegetation), IOI (iron oxide), CMI (clay minerals) or MNDWI (open water). Each index has a small preview made from your own image. Search by name or description, and choose the info icon for its formula and bands. Choose an index again, or close its colour scale, to go back to the usual image. The index stays on when you change date, and works in Swipe and Timeline. **Download image shown** saves it as a PNG when one image is shown.

- **What it works with:** Sentinel-2 images in saved AOIs, and both dates of a finished analysis. AOIs saved as points, and images from other satellites, don't have indices.
- **Colours:** each index has one fixed range, so the same colour means the same value on every date. Values beyond the range get the colour at that end. Anywhere outside the AOI, without data, or where the formula can't be calculated is transparent.
- **Cloud and shadow aren't removed**, and can look like real changes. Some indices only mean something on plants or on water, and their descriptions say so. They're visual guides, not laboratory measurements, and aren't part of an analysis's sealed evidence.
- **Shared formulas:** some indices use the same formula for different purposes: FMI and MSI, MNDWI and NDSI, NDCI and Rededge2, NMDI VEG and NMDI SOIL, and MCARI2 and MTVI2. GEMI, NDDI and SI have several published versions or meanings, so check the formula shown. SI here is sqrt(blue × red), for salinity, not the Shadow Index. NDDI uses NDMI as its water index.
- **How it works:** the API reads only the parts of the band files it needs, removes ESA's reflectance offset and calculates the index on this machine. Nothing is stored, apart from a small temporary cache in memory, and your browser can reuse images for a day. In tests, saved AOIs took about 3 to 5 seconds, and analyses about 5 to 25, because their files are on a slower server. A slow connection can take longer.
- **What is sent:** saved AOIs look up the image in Microsoft's catalogue by ID and read its files from Microsoft's storage. Analyses read theirs from the server they used, usually Amazon's public Sentinel-2 archive. The AOI's outline isn't sent, but which parts of the files are read shows roughly where it is.
- **Offset check:** Visualization and the pipeline use the same rule (see [Caveats](#caveats)). If an older analysis's offset isn't clear, Visualization says so instead of drawing its indices.

| Endpoint | Purpose |
|----------|---------|
| `GET /api/visualize/indices` | Every index, with its formula, range and colours |
| `GET /api/visualize/areas/{id}/{image}/{index}` | An index for a saved AOI's image, as a PNG |
| `GET /api/visualize/jobs/{id}/{baseline or target}/{index}` | An index for one of an analysis's dates |

Use `previews` as the index to get one image with a small preview of each.

## Local development

```bash
pip install -r docs/mining/requirements-pipeline.txt -r docs/mining/requirements-backend.txt
docker compose --profile mining up -d mining-postgis mining-redis mining-minio
uvicorn backend.mining.app.main:app --port 8000
celery -A backend.mining.app.celery_app worker --pool=solo --loglevel=INFO     # --pool=solo on Windows

cd frontend && npm ci && npm run dev                                           # http://localhost:3000/mining
```

Outside Docker, the backend reads `.env.mining` (copy `.env.mining.example`), not `.env`, which belongs to Agriculture Reports. If you change the `MINING_*` values in `.env`, change `.env.mining` to match.

The site reads the mining API's address from `MINING_API_URL` at runtime. It defaults to `http://localhost:8000` in local development and `http://mining-api:8000` in Docker.

## Scripts

| Script | Purpose |
|--------|---------|
| `scripts/mining/run_pipeline.py` | Run the 4-stage ML pipeline from the CLI. Defaults to Gevra, 2021 vs 2024. |
| `scripts/mining/score_ground_truth.py` | Score a class map against ground-truth GeoJSON polygons (confusion matrix, IoU, kappa). |
| `demo/mining/seed_demo.py` | Rebuild the demo showcase from `outputs/gevra`, running the pipeline first if there is no saved output. Pass `--rerun` to always fetch fresh STAC data. **Replaces the saved demo** unless you pass `--dest`. |

## Caveats

- **Simulated hyperspectral data:** the hyperspectral cube is a simulated EnMAP-like product, synthesised from real Sentinel-2 pixels. It is not a measured acquisition.
- **Sentinel-2 offset:** ESA adds 1000 to file values from processing version 04.00, and it must be removed exactly once. Earth Search's label is trusted only when it says the offset was removed. Otherwise, for version 04.00 or later, the image is only used if the darkest 1% of its blue band is below 800, which proves it was removed. Other images are skipped, the next one is tried, and Microsoft's catalogue is the fallback. This skips some usable images, including bright desert ones. If no image can be used, the analysis fails with the reasons. The evidence records how each offset was decided. An image can still be wrong if its label wrongly says the offset was removed, but none of the ones checked were.
- **Impossible values:** an image is also skipped if more than 20% of its clear land pixels (vegetation and bare ground) are zero or below in blue, green or red. The result is a QA check. A failure always gives LOW, and if there isn't enough clear land to measure, the grade can't be HIGH. This is a backup: very bright places can pass even with the offset removed twice.
- **Analyses made before 2026-11-30** don't have these checks. `ac306f1b` is wrong, because its baseline's offset was removed twice. Don't use it or its sealed evidence, which are unchanged. `83363287` is the corrected analysis. It used the same two images, AOI and dates. The images in the other 5 finished analyses were compared with Microsoft's copies, and their offsets were right.
- **Classifier agreement is not accuracy:** the classifier is trained on rule-based pseudo-labels. Its hold-out agreement measures consistency with those rules, not accuracy. Use `scripts/mining/score_ground_truth.py` with surveyed polygons for accuracy figures.
