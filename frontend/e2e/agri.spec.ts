import type { Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";

import { boxOnMap, choose, chooseDate, drawRectangle, expect, layersOn, overflowsSideways, test, toasts } from "./helpers";

const evidence = (page: Page) => page.getByTestId("evidence");
const response = (page: Page) => page.getByTestId("response");
const map = (page: Page) => page.locator(".agri-map");
const sidebarRun = (page: Page) => page.locator("#agri-sidebar").getByRole("button", { name: "Run assessment" });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Run assessment" });
const table = (page: Page) => page.locator(".parcel-table");
const BEED = "Beed Kharif soybean 2023";

interface Job { job_id: string; status: string; aoi_key: string; case_id?: string; aoi_area_ha: number; [key: string]: unknown }

async function loadBeed(page: Page): Promise<string> {
  await page.goto("/agriculture?demo=beed");
  await expect(evidence(page)).toBeVisible();
  return (await evidence(page).getAttribute("data-job"))!;
}

const allJobs = async (page: Page): Promise<Job[]> => (await page.request.get("/api/agri/jobs?limit=500")).json();

/** Answers new assessments with an error and records what was sent, so no job is started. */
async function captureAssess(page: Page) {
  const sent: { aoi: { type: string; coordinates: number[][][] }; [key: string]: unknown }[] = [];
  await page.route("**/api/agri/assess", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: [{ loc: ["body", "aoi"], msg: "stand-in reply" }] } });
  });
  return sent;
}

/** Opens Run assessment from the sidebar, then sends the form as it is. */
async function runAssessment(page: Page) {
  await sidebarRun(page).click();
  await dialog(page).getByRole("button", { name: "Run assessment" }).click();
  await expect(dialog(page)).toBeHidden();
}

async function openMenu(page: Page, name = BEED) {
  await page.locator("#agri-sidebar").getByRole("button", { name: `More for ${name}` }).click();
}

test("the Beed demo shows all the evidence and its warnings", async ({ page }) => {
  const job = await loadBeed(page);
  await expect(response(page)).toContainText("HTTP 200");
  await expect(response(page)).toContainText("OVERLAP_HIT");
  await expect(evidence(page).locator(".feature-row")).toHaveCount(17);
  await expect(page.getByTestId("simulation-notice")).toContainText("NOT real-world field accuracy");
  await expect(page.getByTestId("simulation-notice")).toContainText("SIMULATED");
  await expect(evidence(page).getByText("NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED").first()).toBeVisible();
  await expect(evidence(page).locator(".feature-row[data-missing]").first()).toContainText("NOT MEASURED");
  await expect(page.getByRole("table", { name: "Held-out evaluation" }).locator("tbody tr")).toHaveCount(6);
  await expect(page.locator(".disclosures li").first()).toBeVisible();
  const pixels = () => map(page).evaluate((el) => (el as HTMLElement & { maplibre?: MapLibreMap }).maplibre
    ?.querySourceFeatures("damage").length ?? 0);
  await expect.poll(pixels).toBeGreaterThan(100);
  await expect(page.locator(".damage-legend")).toContainText("NOT MEASURED");
  await expect(page).toHaveURL(new RegExp(`job=${job}`));
  // The run on the map has a pin, and its card is chosen.
  await expect(page.locator(`[data-run="${job}"]`)).toHaveAttribute("aria-current", "true");
  await expect(page.locator(`[data-run="${job}"]`)).toHaveAttribute("aria-pressed", "true");
  // The site header is gone: the icon strip has the app links, like Mining's.
  await expect(page.locator(".site-header")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Apps" }).getByRole("link", { name: "Agriculture" })).toHaveAttribute("aria-current", "page");
});

test("the results have the dossier's detail: land cover, images, audit and weather", async ({ page }) => {
  await loadBeed(page);
  const section = (name: string) => evidence(page).getByRole("region", { name });
  await expect(section("Parcel & land cover")).toContainText("Cropland 100%");
  await expect(section("Parcel & land cover")).toContainText("ESA WorldCover");
  await expect(section("Pixel-level damage")).toContainText("Pixels predicted");
  await expect(section("NOT MEASURED audit").locator(".audit-list li")).toHaveCount(2);
  await expect(section("NOT MEASURED audit")).toContainText("ndvi_delta");
  const sentinel1 = section("Sensor acquisitions").getByRole("group", { name: /Sentinel-1/ });
  await expect(sentinel1).toContainText("S1A_IW_GRDH");
  await expect(section("Sensor acquisitions").getByRole("group", { name: /Sentinel-2/ })).toContainText("NOT MEASURED");
  const weather = section("Weather & soil timeline");
  await expect(weather.locator(".weather-chart")).toHaveCount(4);
  await expect(weather.locator(".weather-chart").nth(1)).toContainText("35 °C heat-stress threshold");
  const rain = weather.locator(".weather-chart").first();
  await rain.locator("svg").scrollIntoViewIfNeeded();
  const box = (await rain.locator("svg").boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await expect(rain.locator("figcaption")).toContainText(/\d{4}: [\d.]+ mm/);
  await weather.getByText(/^Daily values/).click();
  await expect(weather.getByRole("table", { name: "Daily weather and soil values" }).locator("tbody tr")).toHaveCount(63);
  // The parcel cut out of the Satellite basemap: Esri's tiles, clipped to the outline, credited, and never called evidence.
  const crop = section("Parcel & land cover").locator(".basemap-crop-figure");
  await expect(crop).toContainText("date unknown · not evidence");
  await expect(crop).toContainText("Imagery © Esri");
  await expect(crop.locator("image").first()).toHaveAttribute("href", /arcgisonline\.com\/ArcGIS\/rest\/services\/World_Imagery/);
  expect(await crop.locator("svg [clip-path]").count()).toBe(1);
  await expect(page.locator("#agri-sidebar .run-row svg.basemap-crop").first()).toBeVisible();
  // The dossier's header, damage map, validation detail and package seal.
  await expect(evidence(page).locator(".dossier-head")).toContainText(/(agriproof|agriculture)\.evidence_package\.v1/); // the demo was signed before the rename
  await expect(evidence(page).locator(".dossier-head")).toContainText("VERIFIED");
  await expect(section("Pixel-level damage").locator(".damage-map svg > rect")).toHaveCount(400);
  await expect(section("Parcel & land cover").getByRole("link", { name: /OpenStreetMap/ })).toHaveAttribute("href", /openstreetmap\.org/);
  await section("Model validation").getByText(/^Metrics for every missingness pattern/).click();
  await expect(section("Model validation").getByRole("table", { name: "Metrics for every missingness pattern" }).locator("tbody tr")).toHaveCount(6);
  await expect(section("Model validation")).toContainText("crop-cutting experiment");
  const seal = section("Assessment & package seal");
  for (const text of ["request_fingerprint", "package_sha256", "Signature (HMAC-SHA256", "payload_sha256", "Canonicalization"]) {
    await expect(seal).toContainText(text);
  }
  await page.goto("/agriculture?demo=town");
  await expect(evidence(page).getByRole("region", { name: "Parcel & land cover" })).toContainText("Not cropland");
});

test("each Sentinel-2 image says how its offset was decided", async ({ page }) => {
  await page.route("**/api/agri/evidence/*/json", async (route) => {
    const body = await (await route.fetch()).json();
    body.package.evidence.provenance.sentinel2.target.radiometry = {
      scale: 0.0001, offset: 0, decided_by: "image file", catalogue_label: false, darkest_blue_p1: 312,
      impossible_reflectance_pct: 0, impossible_reflectance_limit_pct: 20,
    };
    await route.fulfill({ json: body });
  });
  await loadBeed(page);
  const sentinel2 = evidence(page).getByRole("region", { name: "Sensor acquisitions" }).getByRole("group", { name: /Sentinel-2/ });
  await expect(sentinel2).toContainText("Offset 0 (image file) · impossible 0% (limit 20%)");
  await expect(evidence(page).getByRole("region", { name: "Sensor acquisitions" })).toContainText("removed exactly once");
});

test("the town demo withholds the damage estimate", async ({ page }) => {
  await page.goto("/agriculture?demo=town");
  await expect(evidence(page).locator(".kpi").first()).toContainText("AOI_NOT_CROPLAND");
  await expect(page.locator(".damage-legend")).toHaveCount(0);
});

test("the table groups assessments by outline, names the demos, and sorts", async ({ page }) => {
  const jobs = await allJobs(page);
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  const sameOutline = jobs.filter((j) => j.aoi_key === beed.aoi_key).length;
  const extra = { ...beed, job_id: "00000000-0000-4000-8000-000000000001", case_id: undefined, case_title: undefined, status: "FAILED", created_at: "2020-01-01T00:00:00Z" };
  await page.route("**/api/agri/jobs?limit=500", (route) => route.fulfill({ json: [...jobs, extra] }));
  await page.goto("/agriculture");
  const row = table(page).locator(".aoi-row").filter({ hasText: BEED });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Demo");
  await expect(row.locator('[data-column="runs"]')).toHaveText(String(sameOutline + 1));
  await expect(table(page).locator(".aoi-row").filter({ hasText: "Beed town centre" })).toContainText("Negative control");
  await expect(table(page).locator(".aoi-row")).toHaveCount(new Set(jobs.map((j) => j.aoi_key)).size);

  await table(page).getByRole("button", { name: "Area" }).click();
  await expect(table(page).getByRole("columnheader", { name: "Area" })).toHaveAttribute("aria-sort", "descending");
  const largest = Math.max(...jobs.map((j) => j.aoi_area_ha));
  await expect(table(page).locator('.aoi-row [data-column="area"]').first()).toHaveText(`${Number(largest.toFixed(2))} ha`);

  await page.getByRole("searchbox", { name: "Search parcels" }).fill("town");
  await expect(table(page).locator(".aoi-row")).toHaveCount(1);
  await page.getByRole("searchbox", { name: "Search parcels" }).fill("");

  // Opening a parcel shows its newest finished assessment, not the failed stand-in, and lists every run as a card.
  await row.locator(".aoi-open").click();
  await expect(page.locator("#agri-sidebar .run-row")).toHaveCount(sameOutline + 1);
  await expect(evidence(page)).toBeVisible();
  await expect(evidence(page)).not.toHaveAttribute("data-job", extra.job_id);
});

test("a job opens from its link and its card, and Back and Forward follow", async ({ page }) => {
  const jobs = await allJobs(page);
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  const other = jobs.find((j) => j.aoi_key === beed.aoi_key && j.job_id !== beed.job_id && j.status === "COMPLETED");
  await page.goto(`/agriculture?job=${beed.job_id}`);
  await expect(evidence(page)).toHaveAttribute("data-job", beed.job_id);
  if (other) {
    await page.locator(`[data-run="${other.job_id}"]`).click();
    await expect(evidence(page)).toHaveAttribute("data-job", other.job_id);
    await expect(page).toHaveURL(new RegExp(`job=${other.job_id}`));
  }
  await page.getByRole("tab", { name: "Parcels" }).click();
  await expect(table(page)).toBeVisible();
  await expect(page).toHaveURL(/\/agriculture$/);
  await page.goBack();
  await expect(evidence(page)).toBeVisible();
  await page.goForward();
  await expect(table(page)).toBeVisible();
  await page.goto(`/agriculture?job=00000000-0000-4000-8000-00000000dead`);
  await expect(toasts(page).getByRole("alert")).toContainText("wasn't found");
});

test("integrity, JSON and download work", async ({ page }) => {
  const job = await loadBeed(page);
  await page.getByRole("button", { name: "Verify integrity" }).click();
  await expect(page.getByTestId("verification")).toContainText("VERIFIED");
  await expect(page.getByTestId("verification").locator("li").filter({ hasText: "hmac_signature_valid" })).toContainText("Passed");
  await page.getByRole("button", { name: /^Inspect JSON/ }).click();
  const json = page.getByRole("dialog", { name: "JSON evidence package" });
  await expect(json).toContainText(job);
  await page.keyboard.press("Escape");
  await expect(json).toBeHidden();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download JSON/ }).click();
  expect((await download).suggestedFilename()).toBe(`agriculture-reports-evidence-${job}.json`);
  await expect(page.getByRole("link", { name: /HTML Evidence Dossier/ })).toHaveAttribute("href", `/api/agri/evidence/${job}/html`);
});

test("Export A4 previews the evidence and prints only the sheet", async ({ page }) => {
  const job = await loadBeed(page);
  await page.getByRole("button", { name: "Export A4 (PDF)" }).click();
  const sheet = page.getByRole("dialog", { name: "Export preview" });
  await expect(sheet.locator(".agri-app.a4-sheet")).toContainText("Crop-loss evidence");
  await expect(sheet.locator(".a4-sheet")).toContainText(job);
  await expect(sheet.locator(".a4-sheet .feature-row")).toHaveCount(17);
  await expect(sheet).toContainText(/about \d+ pages?/);
  await page.evaluate(() => {
    const w = window as unknown as { printed: string[] };
    w.printed = [];
    window.print = () => { w.printed.push(`${document.documentElement.dataset.print}|${document.title}`); window.dispatchEvent(new Event("afterprint")); };
  });
  await sheet.getByRole("button", { name: "Print / Save PDF" }).click();
  const printed = await page.evaluate(() => (window as unknown as { printed: string[] }).printed);
  expect(printed).toEqual([expect.stringMatching(new RegExp(`^results\\|${BEED} results`))]);
  await expect(sheet).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.dataset.print)).toBeUndefined();
});

test("duplicate detection works for shifted and exact copies, from the parcel's menu", async ({ page }) => {
  await loadBeed(page);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "Test duplicate: shifted 15 m east" }).click();
  await expect(response(page)).toContainText("AOI shifted 15 m east");
  await expect(response(page)).toContainText("SPATIOTEMPORAL_OVERLAP");
  await expect.poll(() => boxOnMap(map(page), "duplicate")).not.toBeNull();
  await openMenu(page);
  await page.getByRole("menuitem", { name: "Test duplicate: exact resubmit" }).click();
  await expect(response(page)).toContainText("exact resubmission");
  await expect(response(page)).toContainText("EXACT_FINGERPRINT");
  await page.goto("/agriculture?demo=beed&dup=1");
  await expect(response(page)).toContainText("AOI shifted 15 m east");
});

test("a drawn area is submitted with the form values", async ({ page }) => {
  const sent = await captureAssess(page);
  await page.goto("/agriculture");
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await expect(page).toHaveURL(/draw=1/);
  await expect(sidebarRun(page)).toBeDisabled();
  await page.getByRole("button", { name: "Draw rectangle" }).click();
  await drawRectangle(page, map(page), [0.45, 0.4], [0.6, 0.6]);
  await expect(page.getByTestId("aoi-hint")).toContainText("Parcel ready");
  await sidebarRun(page).click();
  await choose(page, dialog(page).getByRole("combobox", { name: "Crop" }), "Cotton (Kharif)");
  await chooseDate(page, dialog(page), "Baseline date", "2023-08-01");
  await dialog(page).getByLabel("Force recompute").check();
  await dialog(page).getByRole("button", { name: "Run assessment" }).click();
  await expect(toasts(page).getByRole("alert")).toContainText("The request failed (HTTP 422).");
  await expect(toasts(page).getByRole("alert")).toContainText("aoi: stand-in reply");
  await expect(response(page)).toHaveCount(0); // a toast, not a card
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    crop_type: "cotton", baseline_date: "2023-08-01", target_date: "2023-09-15", force_recompute: true, aoi: { type: "Polygon" },
  });
  expect(sent[0].aoi.coordinates[0]).toHaveLength(5);
  // Removing the area means there's nothing to assess.
  await page.getByRole("button", { name: "Remove area" }).click();
  await expect.poll(() => boxOnMap(map(page), "aoi")).toBeNull();
  await expect(sidebarRun(page)).toBeDisabled();
});

test("an open parcel can't be edited, but a copy of its outline can", async ({ page }) => {
  await loadBeed(page);
  await expect(page.getByRole("button", { name: "Edit area" })).toHaveCount(0);
  const original = (await (await page.request.get("/api/agri/demo/cases")).json())
    .find((c: { case_id: string }) => c.case_id === "beed_soybean_2023").request.aoi;
  const ring: number[][] = (original.geometry ?? original).coordinates[0];
  const sent = await captureAssess(page);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "Edit outline as new parcel" }).click();
  await expect(page).toHaveURL(/draw=1/);
  await expect(page.getByRole("button", { name: "Edit area" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(800); // let the zoom animation finish
  const corner = map(page).locator(".area-corner").first();
  const box = (await corner.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y + 24, { steps: 8 });
  await page.mouse.up();
  await runAssessment(page);
  await expect(toasts(page).getByRole("alert")).toContainText("stand-in reply");
  const moved = sent[0].aoi.coordinates[0].filter(([lon, lat]) =>
    !ring.some(([a, b]) => Math.abs(a - lon) < 1e-6 && Math.abs(b - lat) < 1e-6));
  expect(moved.length).toBeGreaterThan(0);
});

test("areas with holes and precise coordinates can be edited, but can't cross themselves", async ({ page }) => {
  const square = (lon: number, lat: number, size: number) =>
    [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];
  const outer = square(75.7001234567891, 18.9, 0.004);
  const hole = square(75.7015, 18.9015, 0.001);
  await page.route("**/api/agri/demo/cases", async (route) => {
    const cases = await (await route.fetch()).json();
    return route.fulfill({
      json: cases.map((c: { request: object }) => ({ ...c, request: { ...c.request, aoi: { type: "Polygon", coordinates: [outer, hole] } } })),
    });
  });
  const sent = await captureAssess(page);
  await page.goto("/agriculture?demo=beed"); // also sends the area, which the stand-in refuses, so it opens to be drawn
  await expect(toasts(page).getByRole("alert")).toContainText("stand-in reply");
  await page.waitForTimeout(1000); // let the zoom animation finish
  await page.getByRole("button", { name: "Edit area" }).click();
  const corners = map(page).locator(".area-corner");
  const midpoints = map(page).locator(".area-midpoint");
  await expect(corners).toHaveCount(8);
  await expect(midpoints).toHaveCount(8);
  const drag = async (handle: ReturnType<typeof map>, dx: number, dy: number) => {
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  const submit = async () => {
    const count = sent.length;
    await runAssessment(page);
    await expect.poll(() => sent.length).toBe(count + 1);
    return sent.at(-1)!.aoi.coordinates;
  };
  const box = (await boxOnMap(map(page), "aoi"))!;
  await drag(corners.first(), box.width * 0.5, -box.height - 35); // past the top edge, so it would cross itself
  expect(await submit()).toEqual([outer, hole]);
  await drag(corners.first(), -20, 15);
  await drag(midpoints.first(), 0, 15); // adds a corner
  await expect(corners).toHaveCount(9);
  await corners.nth(1).click({ button: "right" }); // removes it
  await expect(corners).toHaveCount(8);
  const [ring, inner] = await submit();
  expect(inner).toEqual(hole);
  expect(ring.slice(1, 4)).toEqual(outer.slice(1, 4));
  expect(ring[0]).not.toEqual(outer[0]);
  expect(ring[4]).toEqual(ring[0]);
});

test("a slow reply cannot replace newer evidence", async ({ page }) => {
  const jobs = await allJobs(page);
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  const town = jobs.find((j) => j.case_id === "beed_town_negative_control")!;
  const slow = { ...beed, job_id: "00000000-0000-4000-8000-00000000510e", aoi_key: "slow", case_id: undefined, case_title: undefined, created_at: "2030-01-01T00:00:00Z" };
  await page.route("**/api/agri/jobs?limit=500", (route) => route.fulfill({ json: [slow, ...jobs] }));
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let answered = false;
  await page.route(`**/api/agri/evidence/${slow.job_id}/json`, async (route) => {
    await held;
    // Real evidence for a different job: exactly what would wrongly replace the report.
    const reply = await page.request.get(`/api/agri/evidence/${town.job_id}/json`);
    await route.fulfill({ status: 200, body: await reply.body(), contentType: "application/json" });
    answered = true;
  });
  await page.goto("/agriculture");
  await table(page).locator(`.aoi-row[data-parcel="slow"] .aoi-open`).click();
  await expect(page.getByText("Loading evidence…")).toBeVisible();
  await page.getByRole("tab", { name: "Parcels" }).click();
  await table(page).locator(".aoi-row").filter({ hasText: BEED }).locator(".aoi-open").click();
  await expect(evidence(page)).toBeVisible();
  const job = (await evidence(page).getAttribute("data-job"))!;
  release();
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(500);
  await expect(evidence(page)).toHaveAttribute("data-job", job);
});

/** A stand-in job on its own outline, with the run telemetry `GET /jobs/{id}` would send. */
function tracedJob(beed: Job, status: "RUNNING" | "COMPLETED", jobId: string) {
  const row = { ...beed, job_id: jobId, aoi_key: `traced-${status}`, case_id: undefined, case_title: undefined, status, created_at: "2026-12-03T10:00:00Z" };
  const step = (name: string, start: string, end: string | null, extra = {}) => ({
    name, started_at: start, ended_at: end, status: end ? "done" : "running", warnings: 0, log: [], details: {},
    duration_s: end ? (Date.parse(end) - Date.parse(start)) / 1000 : null, ...extra,
  });
  const steps = [
    step("Queued", "2026-12-03T10:00:00Z", "2026-12-03T10:00:01Z"),
    step("Land cover: ESA WorldCover", "2026-12-03T10:00:01Z", "2026-12-03T10:00:05Z", {
      details: { cropland_fraction: 0.97, is_cropland_aoi: true, class_pixel_counts: { cropland: 359, "tree cover": 11 } } }),
    step("Sentinel-2 optical", "2026-12-03T10:00:05Z", status === "RUNNING" ? null : "2026-12-03T10:00:40Z", {
      log: [{ t: 9.1, level: "info", msg: "Sentinel-2 target: S2B_STAND_IN" }] }),
  ];
  const telemetry = {
    version: 1, status: status === "RUNNING" ? "running" : "done", started_at: "2026-12-03T10:00:01Z",
    finished_at: status === "RUNNING" ? null : "2026-12-03T10:01:10Z", duration_s: status === "RUNNING" ? undefined : 69,
    worker: { host: "stand-in-worker", pid: 9, python: "3.12.0", cpus: 4, model: "agriculture-damage" }, steps,
  };
  const estimate = status === "RUNNING" ? { runs: 3, timed_runs: 0, total_s: 70, total_range_s: [50, 90], steps: {} } : undefined;
  const detail = { ...row, server_time: "2026-12-03T10:00:20Z", stage: steps[steps.length - 1].name, telemetry, estimate };
  return { row, detail };
}

test("a running assessment shows each stage, what it found, and how long is left", async ({ page }) => {
  const jobs = await allJobs(page);
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  const { row, detail } = tracedJob(beed, "RUNNING", "00000000-0000-4000-8000-0000000071ac");
  await page.route("**/api/agri/jobs?limit=500", (route) => route.fulfill({ json: [row, ...jobs] }));
  await page.route(`**/api/agri/jobs/${row.job_id}`, (route) => route.fulfill({ json: detail }));
  await page.goto("/agriculture");
  await table(page).locator(`.aoi-row[data-parcel="${row.aoi_key}"] .aoi-open`).click();

  const progress = page.getByRole("group", { name: "Assessment progress" });
  await expect(progress.locator('[data-run-step][data-state="running"] [data-slot="trace-title"]')).toHaveText("Sentinel-2 optical images");
  // 20 s into a run that usually takes 70 s.
  await expect(progress.locator("[data-run-headline]")).toHaveText("About 50 s left");
  await expect(progress.getByText("From 3 earlier runs, which took 50 s to 1 min 30 s.", { exact: false })).toBeVisible();
  await expect(progress.locator('[data-run-step="Damage model (Random Forest)"]')).toHaveAttribute("data-state", "pending");
  await expect(progress.getByText("Sentinel-2 target: S2B_STAND_IN")).toBeVisible(); // the running stage is open
  await progress.locator('[data-run-step="Land cover check (ESA WorldCover)"]').click();
  await expect(progress.getByText("97.0%")).toBeVisible();
  await expect(progress.getByText("Tree cover", { exact: true })).toBeVisible();
});

test("a finished assessment keeps its run telemetry after the evidence", async ({ page }) => {
  const jobs = await allJobs(page);
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  const { row, detail } = tracedJob(beed, "COMPLETED", "00000000-0000-4000-8000-0000000071ad");
  await page.route("**/api/agri/jobs?limit=500", (route) => route.fulfill({ json: [row, ...jobs] }));
  await page.route(`**/api/agri/jobs/${row.job_id}`, (route) => route.fulfill({ json: detail }));
  await page.route(`**/api/agri/evidence/${row.job_id}/json`, async (route) => {
    const reply = await page.request.get(`/api/agri/evidence/${beed.job_id}/json`);
    await route.fulfill({ status: 200, body: await reply.body(), contentType: "application/json" });
  });
  await page.goto("/agriculture");
  await table(page).locator(`.aoi-row[data-parcel="${row.aoi_key}"] .aoi-open`).click();
  await expect(evidence(page)).toBeVisible();
  const section = page.getByRole("region", { name: "Run telemetry" });
  await expect(section).toContainText("1 min 09 s");
  await expect(section.locator('[data-run-step="Sentinel-2 optical images"]')).toContainText("35 s");
  await expect(section.locator('[data-run-step="Damage model (Random Forest)"]')).toHaveCount(0); // only stages that ran
});

test("API text that looks like HTML is shown as text", async ({ page }) => {
  const attack = '<img src=x onerror="window.__injected = true">';
  const seeded = (await allJobs(page)).filter((j) => j.source === "demo_seed");
  await page.route("**/api/agri/evidence/*/json", async (route) => {
    const body = await (await route.fetch()).json();
    const ev = body.package.evidence;
    ev.case.title = attack;
    ev.disclosures = [attack];
    for (const row of ev.features) Object.assign(row, { status: "NOT_MEASURED", reason: attack, detail: attack });
    if (ev.pixel_level_damage.status === "MEASURED") {
      const grid = ev.pixel_level_damage.grid.values_damage_pct;
      ev.pixel_level_damage.grid.values_damage_pct = grid.map((r: unknown[]) => r.map(() => `NOT_MEASURED:${attack}`));
    }
    await route.fulfill({ json: body });
  });
  let tooltips = 0;
  for (const { job_id } of seeded) {
    await page.goto(`/agriculture?job=${job_id}`);
    await expect(evidence(page).locator(".disclosures li")).toHaveText(attack);
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled(); // the map has loaded
    if (await page.locator(".damage-legend").count()) {
      tooltips += 1;
      await page.waitForTimeout(1500); // let the zoom finish
      const box = (await boxOnMap(map(page), "aoi"))!;
      await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45);
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 4 });
      await expect(page.locator(".map-tooltip")).toContainText("<img");
    }
    expect(await page.locator('img[src="x"]').count()).toBe(0);
  }
  expect(tooltips).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as { __injected?: boolean }).__injected)).toBeUndefined();
});

test("the map's background and layers can be changed in Layers", async ({ page }) => {
  await loadBeed(page);
  await expect.poll(() => layersOn(map(page))).toContain("damage-0");
  expect(await layersOn(map(page))).toContain("satellite:imagery");
  expect(await layersOn(map(page))).not.toContain("satellite:labels"); // its dashed borders could look like evidence
  await page.getByRole("button", { name: "Layers" }).click();
  const layers = page.getByRole("region", { name: "Layers" });
  await choose(page, layers.getByRole("combobox", { name: "Basemap" }), "Streets (OpenFreeMap)");
  await expect.poll(() => layersOn(map(page))).toContain("streets:water");
  expect(await layersOn(map(page))).toEqual(expect.arrayContaining(["damage-0", "aoi-0"]));
  await layers.getByRole("checkbox", { name: "Pixel damage" }).uncheck();
  await expect.poll(() => layersOn(map(page))).not.toContain("damage-0");
  await expect(page.locator(".damage-legend")).toHaveCount(0);
  await layers.getByRole("button", { name: "Reset layers" }).click();
  await expect.poll(() => layersOn(map(page))).toContain("damage-0");
  await expect.poll(() => layersOn(map(page))).toContain("satellite:imagery");
});

test("the sidebars fit the screen at every width", async ({ page }) => {
  const job = (await allJobs(page)).find((j) => j.case_id === "beed_soybean_2023")!.job_id;
  const runs = page.locator("#agri-sidebar");
  const results = page.locator("#results-sidebar");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/agriculture?job=${job}`);
  await expect(results).toBeVisible();
  await expect(runs).toBeVisible();
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.goto(`/agriculture?job=${job}`);
  await expect(results).toBeVisible();
  await expect(runs).toBeHidden(); // not enough room for both: the results replace the cards until they're closed
  await page.getByRole("button", { name: "Close results" }).click();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(runs).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/agriculture?job=${job}`);
  await expect(evidence(page)).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
  const mapBox = (await page.locator(".map-area").boundingBox())!;
  const resultsBox = (await results.boundingBox())!;
  expect(resultsBox.y).toBeGreaterThan(mapBox.y); // stacked below the map
  await page.goto("/agriculture");
  expect(await overflowsSideways(page)).toBe(false);
});
