import type { Page } from "@playwright/test";

import { boxOnMap, drawRectangle, expect, imagesOn, layersOn, overflowsSideways, test } from "./helpers";

const map = (page: Page) => page.locator(".tp-map.maplibregl-map");
/** The map on the left of the swipe, which covers the main one. */
const baseline = (page: Page) => page.locator(".tp-baseline");
const corners = (page: Page) => map(page).locator(".area-corner");
const sidebar = (page: Page) => page.locator("#mining-sidebar");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

async function loadGevra(page: Page) {
  await page.goto("/mining");
  await page.getByRole("button", { name: /^Load Pre-Computed Demo/ }).click();
  await expect(page.getByRole("heading", { level: 3, name: /Gevra/ })).toBeVisible();
}

/** Zooms in far enough to stay under the 150 km² limit, then draws a small rectangle. */
async function drawSmallArea(page: Page) {
  const box = (await map(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
  for (let i = 0; i < 12; i++) {
    await page.mouse.wheel(0, -400);
    await page.waitForTimeout(250);
  }
  await drawRectangle(page, map(page), [0.35, 0.45], [0.42, 0.55]);
  await expect(page.locator(".aoi-area")).toContainText("limit");
}

test("the Gevra demo shows its report and map images", async ({ page }) => {
  await loadGevra(page);
  await expect(tab(page, "Report")).toHaveAttribute("aria-selected", "true");
  for (const name of ["Key metrics", "Risk alerts", "Evidence & integrity", "Mineral breakdown", "Land-cover change", "Validation audit"]) {
    await expect(sidebar(page).getByRole("heading", { level: 4, name })).toBeVisible();
  }
  await expect(page.getByText("not accuracy against ground truth")).toBeVisible();
  await expect(page).toHaveURL(/\/mining\?job=/);
  await expect.poll(() => layersOn(baseline(page))).toContain("image-baseline_rgb.png");
  await expect.poll(() => layersOn(map(page))).toContain("image-target_rgb.png");
  expect(await layersOn(baseline(page))).not.toContain("image-target_rgb.png");
  for (const url of [...await imagesOn(map(page)), ...await imagesOn(baseline(page))].filter((u) => u.includes("/api/mining/jobs/"))) {
    expect((await page.request.get(url)).headers()["content-type"]).toBe("image/png");
  }
});

test("the report's large numbers don't touch their labels, and their icon keeps its own line height", async ({ page }) => {
  await loadGevra(page);
  const lines = await page.locator(".kpi-value").evaluateAll((all) => all.map((el) => getComputedStyle(el).lineHeight));
  expect(new Set(lines)).toEqual(new Set(["30px"])); // taller than the 24px numbers
  await expect(page.locator(".kpi-value .status-icon")).toHaveCSS("line-height", "10px"); // or its tick drops out of the circle
});

test("every control is in the sidebar", async ({ page }) => {
  await loadGevra(page);
  await tab(page, "Analyses").click();
  await expect(sidebar(page).getByRole("button", { name: /^Load Pre-Computed Demo/ })).toBeVisible();
  await expect(sidebar(page).getByRole("button", { name: "Draw a custom AOI for a live run" })).toBeVisible();
  await expect(page.locator(".mining-app").getByText("Online", { exact: true })).toHaveCount(0); // removed at the user's request

  await tab(page, "New").click();
  for (const name of ["Rectangle", "Polygon", "Upload", "Run live analysis"]) {
    await expect(sidebar(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  for (const label of ["Site name", "Compare with a baseline date", "Baseline date", "Target date"]) {
    await expect(sidebar(page).getByLabel(label, { exact: true })).toBeVisible();
  }

  await tab(page, "Layers").click();
  for (const name of ["Satellite (Esri)", "Streets (OpenFreeMap)", "Split-screen swipe", "Single date"]) {
    await expect(sidebar(page).getByRole("radio", { name })).toBeVisible();
  }
  await expect(sidebar(page).locator(".toggle-row")).toHaveCount(9);
  await expect(sidebar(page).getByRole("slider", { name: "Opacity" })).toBeVisible();

  await tab(page, "Report").click();
  await expect(sidebar(page).getByRole("button", { name: "Verify Cryptographic Integrity" })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: /PDF Audit Dossier/ })).toBeVisible();
  await expect(sidebar(page).getByRole("link", { name: /Evidence JSON/ })).toBeVisible();

  await tab(page, "Analyses").click();
  for (const name of [/^Sort/, "Filters"]) {
    await expect(sidebar(page).getByRole("button", { name })).toBeVisible();
  }
  await sidebar(page).getByText("How it works").click();
  await expect(sidebar(page).getByText("Mining activity, measured and sealed.")).toBeVisible();
});

test("integrity passes, its result is kept, and the report downloads", async ({ page }) => {
  await loadGevra(page);
  await page.getByRole("button", { name: "Verify Cryptographic Integrity" }).click();
  const passed = page.getByText("SHA-256 Verified (23/23 Files Intact)");
  await expect(passed).toBeVisible();
  await tab(page, "Layers").click();
  await expect(passed).toBeHidden();
  await tab(page, "Report").click();
  await expect(passed).toBeVisible();
  const href = await page.getByRole("link", { name: /PDF Audit Dossier/ }).getAttribute("href");
  expect(href).toContain("/api/mining/jobs/");
  const pdf = await page.request.get(href!);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("swipe and layers change the map", async ({ page }) => {
  await loadGevra(page);
  const clip = () => baseline(page).evaluate((el) => el.style.clipPath);
  await expect.poll(clip).toContain("inset");
  await page.waitForTimeout(1200); // let the fly-to animation finish
  const before = await clip();
  const bar = (await page.locator(".swipe-bar").boundingBox())!;
  await page.mouse.move(bar.x + bar.width / 2, bar.y + 120);
  await page.mouse.down();
  await page.mouse.move(bar.x - 200, bar.y + 120, { steps: 8 });
  await page.mouse.up();
  expect(await clip()).not.toBe(before);
  await tab(page, "Layers").click();
  await page.locator(".toggle-row", { hasText: "NDVI" }).first().click();
  await expect.poll(() => layersOn(map(page))).toContain("image-target_ndvi.png");
  await expect.poll(() => layersOn(baseline(page))).toContain("image-baseline_ndvi.png");
  await expect(sidebar(page).getByText("0.8 dense veg.")).toBeVisible();
  await page.locator(".toggle-row", { hasText: "Hyperspectral mineral tags" }).click();
  await expect(sidebar(page).getByText("Dominant mineral (SAM)")).toBeVisible();
  await page.getByRole("radio", { name: "Single date" }).click();
  await expect(page.locator(".swipe-bar")).toHaveCount(0);
  await expect(baseline(page)).toHaveCount(0);
  expect((await layersOn(map(page))).filter((id) => id.startsWith("image-"))).toEqual(["image-target_ndvi.png"]);
  await page.getByRole("radio", { name: "Satellite (Esri)" }).click();
  await expect.poll(() => layersOn(map(page))).toContain("satellite:imagery");
  expect((await layersOn(map(page))).filter((id) => id.startsWith("streets:"))).toEqual([]);
  await page.getByRole("radio", { name: "Streets (OpenFreeMap)" }).click();
  await expect.poll(() => layersOn(map(page))).toContain("streets:water");
  expect(await layersOn(map(page))).not.toContain("satellite:imagery");
  expect(await layersOn(map(page))).toContain("image-target_ndvi.png"); // changing the background keeps the rest
});

test("hiding the sidebar enlarges the map and keeps the swipe aligned", async ({ page }) => {
  await loadGevra(page);
  await page.waitForTimeout(1200);
  /** Gap in pixels between the divider and the edge where the baseline image is cut off. */
  const gap = () => page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(".tp-baseline")!;
    const cut = parseFloat(pane.style.clipPath.split(" ")[1]) / 100;
    const { left, width } = pane.getBoundingClientRect();
    const bar = document.querySelector(".swipe-bar")!.getBoundingClientRect();
    return Math.abs(left + width * (1 - cut) - (bar.left + bar.width / 2));
  });
  expect(await gap()).toBeLessThan(2);
  const before = (await map(page).boundingBox())!.width;
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(sidebar(page)).toBeHidden();
  expect((await map(page).boundingBox())!.width).toBeGreaterThan(before + 300);
  await expect.poll(gap).toBeLessThan(2);
  await tab(page, "Layers").click();
  await expect(sidebar(page)).toBeVisible();
  expect((await map(page).boundingBox())!.width).toBe(before);
  await expect.poll(gap).toBeLessThan(2);
});

test("the top bar names the open section", async ({ page }) => {
  await page.goto("/mining");
  for (const name of ["Analyses", "New", "Layers", "Report"]) {
    await tab(page, name).click();
    await expect(page.locator(".topbar").getByRole("heading", { level: 2 })).toHaveText(name);
    await expect(page.locator(".sidebar-head")).toHaveCount(name === "Analyses" ? 1 : 0); // no empty row
  }
});

test("icons are small, their buttons stay easy to click, and the icon strip has no divider", async ({ page }) => {
  await page.goto("/mining");
  for (const name of ["Analyses", "New", "Layers", "Report"]) {
    await tab(page, name).click();
    const widths = await page.locator(".mining-app svg.lucide:visible").evaluateAll((all) => all.map((i) => i.getBoundingClientRect().width));
    expect(widths.length).toBeGreaterThan(0);
    expect(widths.filter((width) => ![12, 15, 16].includes(width)), name).toEqual([]);
  }
  expect((await tab(page, "Analyses").boundingBox())!.width).toBe(32);
  expect((await page.getByRole("button", { name: "Zoom in" }).boundingBox())!.width).toBe(32);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const borders = await page.locator(".rail-apps").evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).borderLeftWidth]);
    expect(borders, `${width}px wide`).toEqual(["0px", "0px"]);
  }
});

test("the sections work with a keyboard", async ({ page }) => {
  await page.goto("/mining");
  await tab(page, "Analyses").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(tab(page, "Layers")).toBeFocused();
  await expect(tab(page, "Analyses")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Layers")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Layers" })).toBeVisible();
  await page.keyboard.press("End");
  await expect(tab(page, "Report")).toBeFocused();
});

test("a saved job opens from the list, which shows satellite images", async ({ page }) => {
  await page.goto("/mining");
  const demo = page.getByRole("region", { name: "Pre-computed demo" }).getByRole("button").first();
  await expect.poll(() => demo.locator("img").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await demo.click();
  await expect(page.getByRole("heading", { level: 3, name: /Gevra/ })).toBeVisible();
  await tab(page, "Analyses").click();
  await expect(demo).toHaveAttribute("aria-current", "true");
});

test("failed and running jobs show their progress, and the list copes without images", async ({ page }) => {
  const base = {
    is_demo: false, target_date: "2024-03-01", baseline_date: "2021-03-01", created_at: "2026-11-29T10:00:00Z",
    evidence_sha256: null, aoi_geojson: null, aoi_area_ha: 10, result: null,
  };
  const failed = { ...base, id: "failed-job", site_name: "Failed site", status: "FAILED", stage: "Failed", error: "stand-in failure" };
  const running = { ...base, id: "running-job", site_name: "Running site", status: "RUNNING", stage: "Stage 2: spectral", error: null };
  const noImage = { ...base, id: "no-image", site_name: "No image", status: "SUCCESS", stage: "Complete", error: null };
  await page.route("**/api/mining/jobs", (route) => route.fulfill({ json: [failed, running, noImage] }));
  await page.route("**/api/mining/jobs/failed-job", (route) => route.fulfill({ json: failed }));
  await page.route("**/api/mining/jobs/running-job", (route) => route.fulfill({ json: running }));
  await page.route("**/api/mining/jobs/no-image/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("/mining");
  await expect(page.getByRole("button", { name: /No image/ })).toBeVisible();
  await expect(page.locator(".job-thumb img")).toHaveCount(0);

  await page.getByRole("button", { name: /Failed site/ }).click();
  await expect(page.getByText("stand-in failure")).toBeVisible();
  await expect(page.getByText("This analysis failed, so it has no report.")).toBeVisible();

  await tab(page, "Analyses").click();
  await page.getByRole("button", { name: /Running site/ }).click();
  await expect(page.getByText("The report will appear here when the analysis finishes.")).toBeVisible();
  for (const name of ["Analyses", "New", "Layers", "Report"]) {
    await tab(page, name).click();
    await expect(page.locator(".stages li.active")).toHaveText("Spectral indices & composites");
  }
});

test("an error opens the sidebar if it was hidden", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/demo", async (route) => {
    await held;
    await route.fulfill({ status: 503, json: { detail: "stand-in demo error" } });
  });
  await page.goto("/mining");
  await page.getByRole("button", { name: /^Load Pre-Computed Demo/ }).click();
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(sidebar(page)).toBeHidden();
  release();
  await expect(sidebar(page).getByText("stand-in demo error")).toBeVisible();
});

test("a drawn area is kept between sections, then submitted, and API errors are shown", async ({ page }) => {
  let sent: Record<string, unknown> | undefined;
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent = route.request().postDataJSON();
    return route.fulfill({ status: 422, json: { detail: "stand-in reply" } });
  });
  await page.goto("/mining");
  const submit = page.getByRole("button", { name: "Run live analysis" });
  await page.getByRole("button", { name: "Draw a custom AOI for a live run" }).click();
  await expect(submit).toBeDisabled();
  await drawSmallArea(page);
  await page.getByLabel("Site name").fill("Browser test");
  await page.getByLabel("Target date", { exact: true }).fill("2025-03-01");
  const area = await page.locator(".aoi-area").textContent();

  await tab(page, "Layers").click();
  await page.getByRole("radio", { name: "Streets (OpenFreeMap)" }).click();
  await tab(page, "New").click();
  await expect(page.getByLabel("Site name")).toHaveValue("Browser test");
  await expect(page.getByLabel("Target date", { exact: true })).toHaveValue("2025-03-01");
  await expect(page.locator(".aoi-area")).toHaveText(area!);

  await submit.click();
  await expect(page.getByText("stand-in reply")).toBeVisible();
  expect(sent).toMatchObject({ site_name: "Browser test", target_date: "2025-03-01", aoi_geojson: { type: "Polygon" } });
});

test("a submitted job shows its progress and clears the form", async ({ page }) => {
  const job = {
    id: "new-job", status: "PENDING", stage: null, error: null, is_demo: false, site_name: "Submitted site",
    target_date: "2025-03-01", baseline_date: null, evidence_sha256: null, aoi_geojson: null, aoi_area_ha: 10, result: null,
  };
  await page.route("**/api/mining/jobs", (route) => (
    route.request().method() === "POST" ? route.fulfill({ status: 202, json: job }) : route.continue()));
  await page.route("**/api/mining/jobs/new-job", (route) => route.fulfill({ json: job }));
  await page.goto("/mining");
  await tab(page, "New").click();
  await drawSmallArea(page);
  await page.getByLabel("Site name").fill("Submitted site");
  await page.getByRole("button", { name: "Run live analysis" }).click();
  await expect(tab(page, "Report")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".stages li.active")).toHaveText("Queued for worker");
  await expect(page).toHaveURL(/job=new-job/);
  await tab(page, "New").click();
  await expect(page.getByLabel("Site name")).toHaveValue("Custom AOI");
  await expect(page.locator(".aoi-area")).toContainText("No AOI drawn yet");
});

test("on a phone, every section fits under the map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadGevra(page);
  for (const name of ["Analyses", "New", "Layers", "Report"]) {
    await tab(page, name).click();
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    expect(await overflowsSideways(page), name).toBe(false);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  expect(await top(".map-area")).toBeLessThan(await top(".rail"));
  expect(await top(".rail")).toBeLessThan(await top("#mining-sidebar"));
});

// ---------------------------------------------------------------- list, sorting and filters

const listed = (page: Page) => page.locator(".job-item strong").allTextContents();

/** Three finished jobs, one running and one failed. */
async function standInJobs(page: Page) {
  const job = (id: string, status: string, target_date: string, hour: string, cloud: number | null, scene: string | null) => ({
    id, status, site_name: id, stage: null, is_demo: false, baseline_date: "2021-03-01", target_date,
    created_at: `2026-11-29T${hour}:00:00Z`, target_scene_id: scene, target_cloud_pct: cloud,
  });
  await page.route("**/api/mining/jobs", (route) => route.fulfill({
    json: [
      job("Clear", "SUCCESS", "2024-01-10", "10", 0, "S2A_44QPK_20240110_0_L2A"),
      job("Cloudy", "SUCCESS", "2025-06-15", "12", 47.68, "S2C_44QPK_20250615_0_L2A"),
      job("Hazy", "SUCCESS", "2023-03-20", "11", 20, "S2B_44QPK_20230320_0_L2A"),
      job("Running", "RUNNING", "2026-01-01", "13", null, null),
      job("Failed", "FAILED", "2022-01-01", "09", null, null),
    ],
  }));
  await page.route("**/artifacts/**", (route) => route.fulfill({ status: 404 }));
  await page.goto("/mining");
  await expect(page.locator(".job-item")).toHaveCount(5);
}

test("the list shows each finished job's real satellite and cloud cover", async ({ page }) => {
  const jobs = await (await page.request.get("/api/mining/jobs")).json();
  const done = jobs.filter((j: { status: string }) => j.status === "SUCCESS");
  for (const summary of done) {
    const { scenes } = (await (await page.request.get(`/api/mining/jobs/${summary.id}`)).json()).result;
    expect(summary.target_scene_id).toBe(scenes.target.scene_id);
    expect(summary.target_cloud_pct).toBe(scenes.target.aoi_cloud_pct);
  }
  await page.goto("/mining");
  await expect(page.locator(".job-item", { hasText: /Satellite: Sentinel-2[A-Z]/ })).toHaveCount(done.length);
  await expect(page.locator(".job-item", { hasText: /Cloud cover: [\d.]+%/ })).toHaveCount(done.length);
});

test("analyses can be sorted", async ({ page }) => {
  await standInJobs(page);
  const sort = async (name: string) => {
    await sidebar(page).getByRole("button", { name: /^Sort/ }).click();
    await page.getByRole("menuitemradio", { name }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
  };
  expect(await listed(page)).toEqual(["Cloudy", "Hazy", "Clear", "Running", "Failed"]);
  await sort("Target date");
  expect(await listed(page)).toEqual(["Cloudy", "Clear", "Hazy", "Running", "Failed"]);
  await sort("Cloud cover");
  expect(await listed(page)).toEqual(["Clear", "Hazy", "Cloudy", "Running", "Failed"]);
});

test("analyses can be filtered, and the filters can be cleared", async ({ page }) => {
  await standInJobs(page);
  await sidebar(page).getByRole("button", { name: "Filters" }).click();
  const box = page.getByRole("region", { name: "Filters" });
  await expect(box.getByRole("button", { name: "Clear filters" })).toBeDisabled();

  await box.getByLabel("Status").selectOption("active");
  expect(await listed(page)).toEqual(["Running"]);
  await box.getByLabel("Status").selectOption("failed");
  expect(await listed(page)).toEqual(["Failed"]);
  await box.getByLabel("Status").selectOption("finished");
  expect(await listed(page)).toEqual(["Cloudy", "Hazy", "Clear"]);

  await box.getByLabel("From").fill("2023-03-20");
  await box.getByLabel("To", { exact: true }).fill("2024-01-10");
  expect(await listed(page)).toEqual(["Hazy", "Clear"]); // both end dates are included
  await box.getByRole("button", { name: "Clear filters" }).click();
  expect(await listed(page)).toHaveLength(5);

  const cloud = box.getByRole("slider", { name: "Highest cloud coverage" });
  await cloud.focus();
  await page.keyboard.press("Home");
  expect(await listed(page)).toEqual(["Clear"]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect(box.getByText("Up to 20%")).toBeVisible();
  expect(await listed(page)).toEqual(["Hazy", "Clear"]); // jobs with no cloud value are hidden
  await expect(page.getByText("Showing 2 of 5 analyses")).toBeVisible();

  await box.getByRole("button", { name: "Close filters" }).click();
  await expect(box).toHaveCount(0);
  await expect(sidebar(page).getByRole("button", { name: "Filters (on)" })).toBeVisible();
  expect(await listed(page)).toHaveLength(2);
});

// ---------------------------------------------------------------- uploads, shortcuts and map buttons

const square = (lon = 82.5, lat = 22.3, size = 0.04) =>
  [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];
const polygon = (ring: unknown = square()) => ({ type: "Polygon", coordinates: [ring] });
const feature = (geometry: unknown) => ({ type: "Feature", properties: {}, geometry });

const uploadFile = (page: Page, content: string, name = "area.geojson") =>
  page.getByTestId("aoi-file").setInputFiles({ name, mimeType: "application/geo+json", buffer: Buffer.from(content) });

test("an uploaded area appears on the map, can be edited and replaced, and is submitted", async ({ page }) => {
  const sent: { aoi_geojson: { type: string; coordinates: number[][][] } }[] = [];
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: "stand-in reply" } });
  });
  await page.goto("/mining");
  await tab(page, "New").click();
  const chooser = page.waitForEvent("filechooser");
  await sidebar(page).getByRole("button", { name: "Upload", exact: true }).click();
  const withHeight = square().map((point) => [...point, 250]);
  await (await chooser).setFiles({
    name: "area.geojson", mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [feature(polygon(withHeight))] })),
  });
  await expect(tab(page, "New")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".aoi-area")).toContainText("18.3 km²");
  await expect(corners(page)).toHaveCount(4); // editable corners
  expect(sent).toHaveLength(0); // choosing a file sends nothing

  const submit = page.getByRole("button", { name: "Run live analysis" });
  await submit.click();
  await expect(page.getByText("stand-in reply")).toBeVisible();
  expect(sent[0].aoi_geojson).toEqual(polygon());

  await page.waitForTimeout(800); // let the zoom finish
  const corner = (await corners(page).first().boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 30, corner.y - 20, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator(".aoi-area")).not.toContainText("18.3 km²");
  await submit.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].aoi_geojson).not.toEqual(polygon());

  await uploadFile(page, JSON.stringify(feature({ type: "MultiPolygon", coordinates: [[square(82.6, 22.4, 0.02)]] })));
  await expect(page.locator(".aoi-area")).toContainText("4.6 km²");
  await expect(corners(page)).toHaveCount(4); // replaced, not added
  await sidebar(page).getByRole("button", { name: "Clear" }).click();
  await expect(page.locator(".aoi-area")).toContainText("No AOI drawn yet");
  await expect.poll(() => boxOnMap(map(page), "drawn-aoi")).toBeNull();
  // Clear also starts the rectangle tool, which hides handles. Turn it off to check none are left.
  await sidebar(page).getByRole("button", { name: "Rectangle", exact: true }).click();
  await expect(corners(page)).toHaveCount(0);
});

test("files that can't be used are explained, and the current area is kept", async ({ page }) => {
  await page.goto("/mining");
  await uploadFile(page, JSON.stringify(polygon()));
  await expect(page.locator(".aoi-area")).toContainText("18.3 km²");
  const many = { type: "FeatureCollection", features: [feature(polygon()), feature(polygon())] };
  const cases: [string, string, string][] = [
    ["text", "hello", "it is not valid JSON"],
    ["null", "null", "it is not GeoJSON"],
    ["other JSON", '{"a": 1}', "it is not GeoJSON"],
    ["empty", JSON.stringify({ type: "FeatureCollection", features: [] }), "it has 0 polygons"],
    ["two areas", JSON.stringify(many), "it has 2 polygons"],
    ["a point", JSON.stringify(feature({ type: "Point", coordinates: [82, 22] })), "it contains a Point, not a polygon"],
    ["no geometry", JSON.stringify(feature(null)), "it is not GeoJSON"],
    ["metres", JSON.stringify(polygon(square(660000, 2471000, 100))), "its coordinates are not longitude and latitude"],
    ["words", JSON.stringify(polygon([["a", "b"], [1, 2], [3, 4], ["a", "b"]])), "some of its coordinates are not numbers"],
    ["open", JSON.stringify(polygon(square().slice(0, 4))), "its outline is not closed"],
    ["no points", JSON.stringify(polygon([])), "its outline is not closed"],
    ["no rings", JSON.stringify({ type: "Polygon", coordinates: [] }), "its coordinates are missing"],
    ["too large", " ".repeat(1_000_001), "it is larger than 1 MB"],
  ];
  for (const [name, content, reason] of cases) {
    await uploadFile(page, content, `${name}.json`);
    await expect(sidebar(page).getByRole("alert"), name).toContainText(`${name}.json can't be used because ${reason}`);
    await expect(page.locator(".aoi-area"), name).toContainText("18.3 km²");
  }
  await uploadFile(page, JSON.stringify(polygon(square(82, 22, 1))), "big.json");
  await expect(sidebar(page).getByRole("alert")).toHaveCount(0);
  await expect(page.getByText(/the limit is 150 km²/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run live analysis" })).toBeDisabled();
});

test("the drawing tools are in the sidebar, not the top bar", async ({ page }) => {
  await page.goto("/mining");
  await tab(page, "New").click(); // starts the rectangle tool
  await expect(page.locator(".topbar button")).toHaveCount(0);
  for (const name of ["Polygon", "Rectangle"]) {
    const tool = sidebar(page).getByRole("button", { name, exact: true });
    await tool.click();
    await expect(tool).toHaveAttribute("aria-pressed", "true");
  }
  await drawRectangle(page, map(page), [0.3, 0.3], [0.5, 0.5]);
  await expect(page.locator(".aoi-area")).toContainText("limit");
});

test("the map buttons work and never draw on the map", async ({ page }) => {
  await loadGevra(page);
  await page.waitForTimeout(1500);
  const width = async () => (await boxOnMap(map(page), "image-target_rgb.png"))!.width;
  const start = await width();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(width).toBeGreaterThan(start * 1.2);
  await page.waitForTimeout(500); // let the zoom finish
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(async () => Math.round(await width())).toBe(Math.round(start));
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(width).toBeLessThan(start * 0.85);
  await page.waitForTimeout(500);
  await page.getByRole("button", { name: "Zoom to area" }).click();
  await expect.poll(async () => Math.round(await width())).toBe(Math.round(start));

  await page.getByRole("button", { name: "Background map" }).click();
  await page.getByRole("button", { name: "Satellite", exact: true }).click();
  await expect.poll(() => layersOn(map(page))).toContain("satellite:imagery");
  await expect.poll(() => layersOn(baseline(page))).toContain("satellite:imagery"); // both sides change
  await page.keyboard.press("Escape");
  await tab(page, "Layers").click();
  await expect(page.getByRole("radio", { name: "Satellite (Esri)" })).toBeChecked(); // same setting as the sidebar

  await tab(page, "New").click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(page.locator(".aoi-area")).toContainText("No AOI drawn yet");

  const box = (await map(page).boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 200);
  await expect(page.getByTestId("coordinates")).toHaveText(/^22\.\d{5}°N, 82\.\d{5}°E$/);
});

test("with nothing open, there is no area to zoom to", async ({ page }) => {
  await page.goto("/mining");
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Zoom to area" })).toBeDisabled();
});

test("the baseline side hides the target image, and both sides stay aligned", async ({ page }) => {
  await loadGevra(page);
  await page.waitForTimeout(1500);
  const main = (await map(page).boundingBox())!;
  expect(await baseline(page).boundingBox()).toEqual(main);
  await expect(baseline(page)).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)"); // even before its map loads
  const drift = async () => {
    const [a, b] = [(await boxOnMap(map(page), "image-target_rgb.png"))!, (await boxOnMap(baseline(page), "image-baseline_rgb.png"))!];
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  };
  expect(await drift()).toBeLessThan(1);
  const start = (await boxOnMap(map(page), "image-target_rgb.png"))!.x;
  await page.mouse.move(main.x + 120, main.y + 300); // dragging the baseline side moves both
  await page.mouse.down();
  await page.mouse.move(main.x + 220, main.y + 360, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(800);
  expect((await boxOnMap(map(page), "image-target_rgb.png"))!.x).toBeGreaterThan(start + 50);
  expect(await drift()).toBeLessThan(1);
});

test("clicking a shape shows its details for the date on that side", async ({ page }) => {
  await loadGevra(page);
  await tab(page, "Layers").click();
  await page.locator(".toggle-row", { hasText: "ML land classification polygons" }).click();
  await expect.poll(() => layersOn(baseline(page))).toContain("landcover-baseline-0");
  await expect.poll(() => layersOn(map(page))).toContain("landcover-target-0");
  await page.waitForTimeout(2500);
  const bar = (await page.locator(".swipe-bar").boundingBox())!;
  const image = (await boxOnMap(map(page), "image-target_rgb.png"))!;
  const popup = page.locator(".tp-popup");
  for (const [side, date] of [[-1, "Baseline"], [1, "Target"]] as const) {
    await expect(async () => { // not every pixel is inside a polygon
      await page.mouse.click(bar.x + side * (60 + Math.random() * 120), image.y + image.height * (0.3 + Math.random() * 0.4));
      await expect(popup).toContainText(date, { timeout: 500 });
    }).toPass();
    await expect(popup).toContainText(/ ha$/);
  }
});

test("areas with holes and precise coordinates can be edited and drawn over a comparison", async ({ page }) => {
  const sent: { aoi_geojson: { coordinates: number[][][] } }[] = [];
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: "stand-in reply" } });
  });
  await loadGevra(page);
  const outer = square(82.5001234567891, 22.3);
  const hole = square(82.515, 22.315, 0.01);
  await uploadFile(page, JSON.stringify({ type: "Polygon", coordinates: [outer, hole] }));
  await expect(corners(page)).toHaveCount(8);
  await expect(map(page).locator(".area-midpoint")).toHaveCount(8);
  await expect.poll(() => boxOnMap(baseline(page), "drawn-aoi")).not.toBeNull(); // the baseline side shows it too
  await page.waitForTimeout(1000);

  const drag = async (handle: ReturnType<typeof corners>, dx: number, dy: number) => {
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  const size = page.locator(".aoi-area");
  const before = await size.textContent();
  const box = (await boxOnMap(map(page), "drawn-aoi"))!;
  await drag(corners(page).first(), box.width * 0.5, -box.height * 1.3); // would cross itself
  await expect(size).toHaveText(before!);
  await drag(corners(page).first(), -20, 15);
  await expect(size).not.toHaveText(before!);
  await drag(map(page).locator(".area-midpoint").first(), 0, 15); // adds a corner
  await expect(corners(page)).toHaveCount(9);
  await corners(page).nth(1).click({ button: "right" }); // removes it
  await expect(corners(page)).toHaveCount(8);

  await page.getByRole("button", { name: "Run live analysis" }).click();
  await expect.poll(() => sent.length).toBe(1);
  const [ring, inner] = sent[0].aoi_geojson.coordinates;
  expect(inner).toEqual(hole);
  expect(ring.slice(1, 4)).toEqual(outer.slice(1, 4));
  expect(ring[0]).not.toEqual(outer[0]);
  expect(ring[4]).toEqual(ring[0]);
});
