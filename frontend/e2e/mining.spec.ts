import { chromium, type Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";

import { boxOnMap, choose, chooseDate, dateButton, drawRectangle, expect, imagesOn, layersOn, optionsIn, overflowsSideways, test, toasts } from "./helpers";

const map = (page: Page) => page.locator(".tp-map.maplibregl-map");
/** The map on the left of the swipe, which covers the main one. */
const baseline = (page: Page) => page.locator(".tp-baseline");
const exploreSize = (page: Page) => page.getByTestId("explore-area-size");
const sidebar = (page: Page) => page.locator("#mining-sidebar");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

const panel = (page: Page) => page.locator(".aoi-panel:visible");
const toolButton = (page: Page, name: string) =>
  page.getByRole("group", { name: "AOI tools" }).getByRole("button", { name, exact: true });
const rows = (page: Page) => page.locator(".aoi-row");

/** Opens the demo, which shows Scenes. */
async function loadGevra(page: Page) {
  await page.goto("/mining");
  await page.locator(".aoi-open", { hasText: "Gevra" }).click();
  await expect(panel(page).locator(".scene-row")).toHaveCount(2); // its name is in the runs sidebar, which can start hidden
}

async function openTool(page: Page, name: string) {
  await toolButton(page, name).click();
  await expect(panel(page).getByRole("heading", { level: 3, name, exact: true })).toBeVisible();
}

const layersCard = (page: Page) => page.getByRole("region", { name: "Layers", exact: true });

/** Opens the results of the analysis on the map, then its layer settings. */
async function openLayers(page: Page) {
  if (!(await resultsPanel(page).count())) await page.locator("[data-run][aria-current]").click();
  await resultsPanel(page).getByRole("button", { name: "Layers", exact: true }).click();
  await expect(layersCard(page)).toBeVisible();
}

/** Turns an overlay on or off. */
const overlay = (page: Page, name: string) => layersCard(page).getByRole("checkbox", { name }).click();

const runButton = (page: Page) => runsPanel(page).getByRole("button", { name: "Run analysis", exact: true });

/** Opens the demo with its full report. Its links used to open the Report tool. */
async function loadReport(page: Page) {
  await page.goto("/mining?demo=1&tool=report");
  await expect(resultsPanel(page).getByRole("heading", { level: 4, name: "Validation audit" })).toBeVisible();
}

async function compare(page: Page, mode: "Single" | "Swipe" | "Timeline" = "Swipe") {
  await toolButton(page, "Compare").click();
  await page.getByRole("menuitemradio", { name: mode }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

/** Stand-ins for Explore's searches and images. Returns the searches. */
async function standInExplore(page: Page) {
  const searches: { geometry: unknown }[] = [];
  await page.route("https://planetarycomputer.microsoft.com/**", (route) => route.fulfill({
    body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/api/mining/explore/search", (route) => {
    searches.push(route.request().postDataJSON());
    return route.fulfill({ json: { images: [], truncated: false, checked: 0 } });
  });
  return searches;
}


/** The title of the stage that's running, in the run's progress card (shadcn's Trace). */
const runningStage = (page: Page) => page.locator('[data-run-step][data-state="running"]:visible [data-slot="trace-title"]');

test("the Gevra demo opens on its scenes, and shows its report and map images", async ({ page }) => {
  await loadGevra(page);
  await expect(page).toHaveURL(/\/mining\?job=[^&]+&tool=scenes$/);
  await expect.poll(() => layersOn(map(page))).toContain("image-target_rgb.png");
  await expect(baseline(page)).toHaveCount(0);
  await compare(page);
  await expect.poll(() => layersOn(baseline(page))).toContain("image-baseline_rgb.png");
  expect(await layersOn(baseline(page))).not.toContain("image-target_rgb.png");
  for (const url of [...await imagesOn(map(page)), ...await imagesOn(baseline(page))].filter((u) => u.includes("/api/mining/jobs/"))) {
    expect((await page.request.get(url)).headers()["content-type"]).toBe("image/png");
  }
  await loadReport(page);
  for (const name of ["Images", "Key metrics", "Risk alerts", "Evidence & integrity", "Land cover", "Land-cover change", "Mineral breakdown", "Validation audit"]) {
    await expect(resultsPanel(page).getByRole("heading", { level: 4, name, exact: true })).toBeVisible();
  }
  await expect(page.getByText("not accuracy against ground truth")).toBeVisible();
});

test("the report's large numbers don't touch their labels, and the results use words in shadcn badges, never ticks", async ({ page }) => {
  await loadReport(page);
  const lines = await page.locator(".kpi-value").evaluateAll((all) => all.map((el) => getComputedStyle(el).lineHeight));
  expect(new Set(lines)).toEqual(new Set(["24px"])); // taller than the 18px numbers
  await expect(resultsPanel(page).locator(".kpi", { hasText: "Evidence reliability" }).locator(".kpi-value")).toHaveText("HIGH");
  await expect(resultsPanel(page).locator(".report")).not.toContainText(/[✓✕▲]/);
  await expect(resultsPanel(page).locator(".status-icon")).toHaveCount(0);
  const badges = resultsPanel(page).locator(".report [data-slot='badge']");
  expect(await badges.count()).toBeGreaterThan(4);
  await expect(resultsPanel(page).locator(".report .risk [data-slot='badge']").first()).toHaveText("HIGH");
});

test("the home button is white, black on hover, and the same size as the other icon strip buttons", async ({ page }) => {
  await page.goto("/mining");
  const home = page.getByRole("link", { name: "PSR Labs home" });
  await expect(home).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(home).toHaveCSS("color", "rgb(0, 0, 0)");
  await home.hover();
  await expect(home).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(home).toHaveCSS("color", "rgb(255, 255, 255)");
  await page.mouse.move(700, 600);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    const [box, other] = [(await home.boundingBox())!, (await tab(page, "AOIs").boundingBox())!];
    expect([box.width, box.height]).toEqual([other.width, other.height]);
    if (size.width > 860) expect(box.x).toBe(other.x); // one column
    else expect(box.y).toBe(other.y); // one row
  }
});

test("every control can be found", async ({ page }) => {
  await page.goto("/mining");
  for (const name of ["Draw AOI", "Upload AOI", "Filter", "How it works"]) {
    await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Hide sidebar" })).toHaveCount(0); // there is no sidebar here
  await page.getByRole("button", { name: "How it works" }).click();
  await expect(page.getByText("Mining activity, measured and sealed.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".mining-app").getByText("Online", { exact: true })).toHaveCount(0); // removed at the user's request

  await standInExplore(page);
  const sections = page.getByRole("tablist", { name: "Mining tools" }).getByRole("tab");
  expect(await sections.evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")))).toEqual(["Explore", "AOIs"]);
  await tab(page, "Explore").click();
  for (const name of ["Rectangle", "Circle", "Point", "Polygon", "Upload"]) {
    await expect(sidebar(page).getByRole("button", { name, exact: true })).toBeVisible();
  }

  await loadGevra(page);
  for (const name of ["Overview", "Scenes", "Visualization", "ML models", "Compare"]) await expect(toolButton(page, name)).toBeVisible();
  await openLayers(page);
  for (const name of ["Basemap", "Comparison", "Imagery"]) await expect(layersCard(page).getByRole("combobox", { name })).toBeVisible();
  await expect(layersCard(page).getByRole("checkbox")).toHaveCount(5);
  await expect(layersCard(page).getByRole("slider", { name: "Opacity" })).toBeVisible();

  for (const name of ["Report", "Analysis", "Run analysis", "Layers"]) await expect(toolButton(page, name)).toHaveCount(0); // now in the sidebars
  await expect(runButton(page)).toBeVisible();
  await loadReport(page);
  await expect(resultsPanel(page).getByRole("button", { name: "Verify Cryptographic Integrity" })).toBeVisible();
  await expect(resultsPanel(page).getByRole("link", { name: /PDF Audit Dossier/ })).toBeVisible();
  await expect(resultsPanel(page).getByRole("link", { name: /Evidence JSON/ })).toBeVisible();
});

test("integrity passes, its result is kept, and the report downloads", async ({ page }) => {
  await openGevraRuns(page);
  await runCards(page).click();
  await page.getByRole("button", { name: "Verify Cryptographic Integrity" }).click();
  const passed = page.getByText("SHA-256 Verified (23/23 Files Intact)");
  await expect(passed).toBeVisible();
  await openTool(page, "Overview"); // closes the results
  await expect(passed).toBeHidden();
  await runCards(page).click();
  await expect(passed).toBeVisible();
  await tab(page, "AOIs").click();
  await expect(passed).toBeHidden();
  await page.goBack();
  await runCards(page).click();
  await expect(passed).toBeVisible();
  const href = await page.getByRole("link", { name: /PDF Audit Dossier/ }).getAttribute("href");
  expect(href).toContain("/api/mining/jobs/");
  const pdf = await page.request.get(href!);
  expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");
});

test("swipe and layers change the map", async ({ page }) => {
  await loadGevra(page);
  await compare(page);
  const clip = () => baseline(page).evaluate((el) => el.style.clipPath);
  await expect.poll(clip).toContain("inset");
  await page.waitForTimeout(1200); // let the fly-to animation finish
  const before = await clip();
  const bar = (await page.locator(".swipe-bar").boundingBox())!;
  expect(bar.width).toBe(1);
  expect((await page.locator(".swipe-grip").boundingBox())!.width).toBe(32);
  await expect(page.locator(".swipe-grip svg[data-icon]")).toBeVisible();
  await expect(page.locator(".swipe-label")).toHaveText(["Baseline1 Mar 2021", "Target29 Feb 2024"]); // dates as elsewhere
  const [left, right] = [(await page.locator(".swipe-label").first().boundingBox())!, (await page.locator(".swipe-label").last().boundingBox())!];
  expect([left.height, right.height]).toEqual([24, 24]);
  expect(left.x + left.width).toBeLessThan(bar.x); // one on each side
  expect(right.x).toBeGreaterThan(bar.x);
  await page.mouse.move(bar.x - 12, bar.y + 120); // the line is thin, but beside it can be dragged too
  await page.mouse.down();
  await page.mouse.move(bar.x - 200, bar.y + 120, { steps: 8 });
  await page.mouse.up();
  expect(await clip()).not.toBe(before);
  await openLayers(page);
  await expect(layersCard(page).getByRole("combobox", { name: "Comparison" })).toHaveText("Split-screen swipe");
  await choose(page, layersCard(page).getByRole("combobox", { name: "Imagery" }), "NDVI heatmap");
  await expect.poll(() => layersOn(map(page))).toContain("image-target_ndvi.png");
  await expect.poll(() => layersOn(baseline(page))).toContain("image-baseline_ndvi.png");
  await expect(layersCard(page).getByText("0.8 dense veg.")).toBeVisible();
  await overlay(page, "Hyperspectral mineral tags");
  await expect(layersCard(page).getByText("Dominant mineral (SAM)")).toBeVisible();
  // Every overlay that's on has a key: the default ones (new stockpiles and the AOI) are outlines.
  const outlines = layersCard(page).locator(".layer-legend", { hasText: "Outlines" });
  await expect(outlines.locator(".legend-row")).toHaveText(["New stockpiles", "AOI boundary"]);
  await overlay(page, "Low-confidence zones");
  await expect(outlines.locator(".legend-row")).toHaveText(["New stockpiles", "Low-confidence zones", "AOI boundary"]);
  await overlay(page, "Low-confidence zones");
  await choose(page, layersCard(page).getByRole("combobox", { name: "Comparison" }), "Single date");
  await expect(page.locator(".swipe-bar")).toHaveCount(0);
  await expect(baseline(page)).toHaveCount(0);
  expect((await layersOn(map(page))).filter((id) => id.startsWith("image-"))).toEqual(["image-target_ndvi.png"]);
  await choose(page, layersCard(page).getByRole("combobox", { name: "Basemap" }), "Satellite (Esri)");
  await expect.poll(() => layersOn(map(page))).toContain("satellite:imagery");
  expect((await layersOn(map(page))).filter((id) => id.startsWith("streets:"))).toEqual([]);
  await choose(page, layersCard(page).getByRole("combobox", { name: "Basemap" }), "Streets (OpenFreeMap)");
  await expect.poll(() => layersOn(map(page))).toContain("streets:water");
  expect(await layersOn(map(page))).not.toContain("satellite:imagery");
  expect(await layersOn(map(page))).toContain("image-target_ndvi.png"); // changing the background keeps the rest
});

test("an AOI's map fills the page, and the panel opens and closes over it without moving the swipe", async ({ page }) => {
  await loadGevra(page);
  await compare(page);
  await page.waitForTimeout(1500);
  /** Gap in pixels between the divider and the edge where the baseline image is cut off. */
  const gap = () => page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>(".tp-baseline")!;
    const cut = parseFloat(pane.style.clipPath.split(" ")[1]) / 100;
    const { left, width } = pane.getBoundingClientRect();
    const bar = document.querySelector(".swipe-bar")!.getBoundingClientRect();
    return Math.abs(left + width * (1 - cut) - (bar.left + bar.width / 2));
  });
  expect(await gap()).toBeLessThan(2);
  const before = (await map(page).boundingBox())!;
  expect([before.x, before.width]).toEqual([56 + 303, 1440 - 56 - 303]); // beside the sidebar
  const image = (await boxOnMap(map(page), "image-target_rgb.png"))!;
  expect(image.x + image.width).toBeLessThan((await panel(page).boundingBox())!.x); // the AOI is beside the panel

  await toolButton(page, "Scenes").click(); // choosing the open tool closes it
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\?job=[^&]+$/);
  await openTool(page, "Overview");
  await expect(page).toHaveURL(/&tool=overview$/);
  await panel(page).getByRole("button", { name: "Close panel" }).click();
  await expect(panel(page)).toHaveCount(0);
  expect(await map(page).boundingBox()).toEqual(before);
  expect(await gap()).toBeLessThan(2);
});

test("there's no top bar: an open AOI is named in its sidebar, with its menu, and the AOIs icon goes back", async ({ page }) => {
  await page.goto("/mining");
  await expect(rows(page).first()).toBeVisible();
  await expect(page.locator(".topbar")).toHaveCount(0);
  await loadGevra(page);
  await expect(runsPanel(page).getByRole("heading", { level: 2, name: /Gevra/ })).toBeVisible();
  await expect(runsPanel(page).getByRole("button", { name: /^More for Gevra/ })).toBeVisible();
  await tab(page, "AOIs").click();
  await expect(rows(page).first()).toBeVisible();
  await expect(page).toHaveURL(/\/mining$/);
});

test("icons are small, their buttons stay easy to click, and the icon strip has no divider", async ({ page }) => {
  const check = async (where: string) => {
    const widths = await page.locator(".mining-app svg[data-icon]:visible").evaluateAll((all) => all.map((i) => i.getBoundingClientRect().width));
    expect(widths.length).toBeGreaterThan(0);
    expect(widths.filter((width) => ![12, 15, 16].includes(Math.round(width * 10) / 10)), where).toEqual([]);
  };
  await page.goto("/mining");
  await expect(rows(page).first()).toBeVisible();
  await check("AOIs");
  await standInExplore(page);
  await tab(page, "Explore").click();
  await check("Explore");
  await loadGevra(page);
  for (const name of ["Overview", "Scenes"]) {
    await openTool(page, name);
    await check(name);
  }
  await openGevraRuns(page);
  await openLayers(page);
  await check("Layers");
  expect((await tab(page, "AOIs").boundingBox())!.width).toBe(32);
  expect((await toolButton(page, "Scenes").boundingBox())!.width).toBe(32);
  expect((await page.getByRole("button", { name: "Zoom in" }).boundingBox())!.width).toBe(32);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const borders = await page.locator(".rail-apps").evaluate((el) => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).borderLeftWidth]);
    expect(borders, `${width}px wide`).toEqual(["0px", "0px"]);
  }
});

test("borders are light and thin, but switches and checkboxes are still easy to see", async ({ baseURL }) => {
  // Playwright's deviceScaleFactor still rounds half-pixel borders up to 1px, so this needs its own browser.
  const browser = await chromium.launch({ args: ["--force-device-scale-factor=2", "--window-size=1440,900"] });
  try {
    const page = await (await browser.newContext({ baseURL, viewport: null, deviceScaleFactor: undefined })).newPage();
    /** The first visible match's value. Colours become red, green and blue, however the browser writes them. */
    const style = (selector: string, property: string) =>
      page.locator(selector).locator("visible=true").first().evaluate((el, name) => {
        const value = getComputedStyle(el).getPropertyValue(name);
        if (!name.endsWith("color")) return value;
        const context = document.createElement("canvas").getContext("2d")!;
        context.fillStyle = value;
        context.fillRect(0, 0, 1, 1);
        return context.getImageData(0, 0, 1, 1).data.slice(0, 3).join();
      }, property);
    const border = async (selector: string, side = "bottom") =>
      `${await style(selector, `border-${side}-width`)} ${await style(selector, `border-${side}-color`)}`;
    const [divider, field, control] = ["232,232,232", "206,206,206", "199,199,199"]; // lightness 0.931, 0.851 and 0.83

    await page.goto("/mining");
    await expect(rows(page).first()).toBeVisible();
    expect(await border(".rail", "right")).toBe(`1px ${divider}`);
    expect(await border(".aoi-toolbar")).toBe(`0.5px ${divider}`);
    expect(await border(".aoi-row")).toBe(`0.5px ${divider}`);
    expect(await border(".aoi-search")).toBe(`0.5px ${field}`);
    expect(await border('button:has-text("Draw AOI")')).toBe(`0.5px ${field}`);
    await page.getByRole("button", { name: "Filter" }).click();
    expect(await border('[data-slot="popover-content"]')).toBe(`0.5px ${divider}`);
    expect(await border('[data-slot="popover-content"] [data-slot="select-trigger"]:not(:focus)')).toBe(`0.5px ${field}`);
    await page.keyboard.press("Escape");

    await loadGevra(page);
    await runButton(page).click();
    await page.getByLabel("Compare with a baseline date").uncheck();
    await expect.poll(() => border('[data-slot="input"]')).toBe(`0.5px ${field}`);
    await page.getByLabel("Site name").focus();
    await expect.poll(() => border('[data-slot="checkbox"]')).toBe(`1px ${control}`);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await openLayers(page);
    expect(await border('#layer-settings [data-slot="select-trigger"]:not(:focus)')).toBe(`0.5px ${field}`);
    expect(await style('#layer-settings [data-slot="checkbox"][data-state="unchecked"]', "border-top-color")).toBe(control);
  } finally {
    await browser.close();
  }
});

test("the sections and rows work with a keyboard", async ({ page }) => {
  await standInExplore(page);
  await page.goto("/mining");
  await tab(page, "AOIs").focus();
  await page.keyboard.press("ArrowDown"); // goes back to the first
  await expect(tab(page, "Explore")).toBeFocused();
  await expect(tab(page, "AOIs")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Explore" })).toBeVisible();
  await page.keyboard.press("End");
  await expect(tab(page, "AOIs")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tab(page, "Explore")).toBeFocused();

  await tab(page, "AOIs").click();
  await expect(page.locator(".map-stage")).toHaveAttribute("inert"); // the hidden map can't be reached
  await rows(page).first().getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "AOI tools" })).toBeVisible();
  await expect(page.locator(".map-stage")).not.toHaveAttribute("inert");
});

test("clicking anywhere on a row opens that AOI, and Back and Forward work", async ({ page }) => {
  await page.goto("/mining");
  const demo = rows(page).filter({ hasText: "Demo" });
  await demo.locator('[data-column="created"]').click({ force: true }); // the name's button covers the row
  await expect(page).toHaveURL(/\?job=[^&]+&tool=scenes$/);
  const url = page.url();
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await page.goBack();
  await expect(page).toHaveURL(/\/mining$/);
  await expect(demo).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("heading", { level: 2, name: /Gevra/ })).toBeVisible();

  await page.goto(url.replace("&tool=scenes", "")); // older links have no tool
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await page.goto(url.replace("tool=scenes", "tool=overview"));
  await expect(panel(page)).toContainText("AOI ID");
  await page.reload();
  await expect(panel(page)).toContainText("AOI ID");
  await page.goto(url.replace("tool=scenes", "tool=nonsense"));
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
});

test("scenes show each date on the map, with its details and a download", async ({ page }) => {
  await loadGevra(page);
  const scenes = panel(page).locator(".scene-row");
  await expect(scenes.nth(0)).toContainText("29 Feb 2024 · Target");
  await expect(scenes.nth(0)).toContainText("Sentinel-2B");
  await expect(scenes.nth(0)).toContainText("64.01 km²");
  await expect(scenes.nth(1)).toContainText("1 Mar 2021 · Baseline");
  for (const i of [0, 1]) {
    await expect.poll(() => scenes.nth(i).locator("img").evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(scenes.nth(0)).toHaveAttribute("data-shown", "true");
  await scenes.nth(1).getByRole("button", { name: /^Show/ }).click();
  await expect(scenes.nth(1)).toHaveAttribute("data-shown", "true");
  await expect.poll(async () => (await layersOn(map(page))).filter((id) => id.startsWith("image-"))).toEqual(["image-baseline_rgb.png"]);
  const download = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "Download image shown" }).click();
  expect((await download).suggestedFilename()).toContain("baseline_rgb");

  await scenes.nth(1).getByRole("button", { name: /^View more info/ }).click();
  const info = page.getByRole("dialog", { name: "Image info" });
  for (const text of ["S2A_44QPK_20210301_1_L2A", "Sentinel-2A", "44QPK"]) await expect(info).toContainText(text);
  await page.keyboard.press("Escape");

  await compare(page);
  await expect(panel(page).locator('.scene-row[data-shown="true"]')).toHaveCount(0); // both are on the map
  await expect(panel(page).getByRole("button", { name: "Download image shown" })).toHaveCount(0);
  await scenes.nth(0).getByRole("button", { name: /^Show/ }).click(); // ends the comparison
  await expect(page.locator(".swipe-bar")).toHaveCount(0);
});

test("the overview shows the AOI's details and downloads its outline", async ({ page }) => {
  await loadGevra(page);
  await openTool(page, "Overview");
  for (const text of ["26245db7-b98a-5f2a-8ec5-b15bea96c03e", "64.01 km²", "Sentinel-2B, Sentinel-2A", "1 Mar 2021 – 1 Mar 2024", "22.335996, 82.548010"]) {
    await expect(panel(page)).toContainText(text);
  }
  const download = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "Download GeoJSON" }).click();
  expect((await download).suggestedFilename()).toBe("aoi.geojson");
});

test("failed and running jobs show their progress", async ({ page }) => {
  const base = {
    is_demo: false, target_date: "2024-03-01", baseline_date: "2021-03-01", created_at: "2026-11-29T10:00:00Z",
    evidence_sha256: null, aoi_geojson: null, aoi_area_ha: 10, result: null,
  };
  const failed = { ...base, id: "failed-job", site_name: "Failed site", status: "FAILED", stage: "Failed", error: "stand-in failure" };
  const running = { ...base, id: "running-job", site_name: "Running site", status: "RUNNING", stage: "Stage 2: spectral", error: null };
  await page.route("**/api/mining/jobs", (route) => route.fulfill({ json: [failed, running] }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/mining/jobs/failed-job", (route) => route.fulfill({ json: failed }));
  await page.route("**/api/mining/jobs/running-job", (route) => route.fulfill({ json: running }));
  await page.goto("/mining");
  await page.getByRole("button", { name: /Failed: Failed site/ }).click();
  await expect(page.getByText("stand-in failure")).toBeVisible();
  await expect(panel(page)).toContainText("This analysis failed, so it has no images.");
  await expect(toolButton(page, "Compare")).toHaveCount(0);

  await tab(page, "AOIs").click();
  await page.getByRole("button", { name: /In progress: Running site/ }).click();
  await expect(panel(page)).toContainText("The images will appear here when the analysis finishes.");
  await expect(runningStage(page)).toHaveText("Spectral indices & composites");
  await standInExplore(page);
  for (const name of ["AOIs", "Explore"]) {
    await tab(page, name).click();
    await expect(runningStage(page)).toHaveText("Spectral indices & composites");
  }
});

test("a running analysis shows each stage's time, findings and log, and how long is left", async ({ page }) => {
  const now = "2026-12-03T10:01:00Z";
  const step = (name: string, start: string, end: string | null, extra = {}) => ({
    name, started_at: start, ended_at: end, status: end ? "done" : "running", warnings: 0, log: [], details: {},
    duration_s: end ? (Date.parse(end) - Date.parse(start)) / 1000 : null, ...extra,
  });
  const telemetry = {
    version: 1, status: "running", started_at: "2026-12-03T10:00:02Z", finished_at: null,
    worker: { host: "stand-in-worker", pid: 7, python: "3.12.0", cpus: 4, model: "mining-activity@1.0.0" },
    steps: [
      step("Queued", "2026-12-03T10:00:00Z", "2026-12-03T10:00:02Z"),
      step("Stage 1: ingestion", "2026-12-03T10:00:02Z", "2026-12-03T10:00:40Z", {
        cpu_s: 9.5, peak_rss_mb: 812, warnings: 1,
        details: { aoi_area_ha: 657.3, grid: [250, 410], scenes: { target: { scene_id: "S2B_STAND_IN", aoi_cloud_pct: 0.4, usable_pct: 99.1 } } },
        log: [{ t: 3.2, level: "warning", msg: "target: skipped one stand-in image" }, { t: 30.1, level: "info", msg: "target: chose S2B_STAND_IN" }],
      }),
      step("Stage 2: spectral indices and composites", "2026-12-03T10:00:40Z", null),
    ],
  };
  const estimate = {
    runs: 4, timed_runs: 3, total_s: 90, total_range_s: [60, 120],
    steps: {
      "Stage 1: ingestion": 35, "Stage 2: spectral indices and composites": 30, "Stage 3: Random Forest classification": 12,
      "Stage 3: change detection and risk patterns": 3, "Stage 3: SAM hyperspectral mineral tagging": 4,
      "Stage 4: validation and uncertainty audit": 2, "Stage 5: evidence packaging (SHA-256 + PDF)": 3,
      "Uploading artifacts to object storage": 1,
    },
  };
  const running = {
    id: "traced-job", site_name: "Traced site", status: "RUNNING", stage: "Stage 2: spectral indices and composites", error: null,
    is_demo: false, target_date: "2024-03-01", baseline_date: "2021-03-01", created_at: "2026-12-03T10:00:00Z",
    evidence_sha256: null, aoi_geojson: null, aoi_area_ha: 657.3, result: null, server_time: now, telemetry, estimate,
  };
  await page.route("**/api/mining/jobs", (route) => route.fulfill({ json: [running] }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/mining/jobs/traced-job", (route) => route.fulfill({ json: running }));
  await page.goto("/mining");
  await page.getByRole("button", { name: /In progress: Traced site/ }).click();

  const card = page.getByRole("region", { name: "Analysis: Traced site" });
  await expect(runningStage(page)).toHaveText("Spectral indices & composites");
  // 20 s into a 30 s stage, then 12 + 3 + 4 + 2 + 3 + 1 s to come: about 35 s.
  await expect(card.locator("[data-run-headline]")).toHaveText(/About 3\d s left/);
  await expect(card.getByText("Each stage's time is the middle of 3 earlier runs.")).toBeVisible();
  await expect(card.locator('[data-run-step="Random Forest classification"]')).toHaveAttribute("data-state", "pending");
  await expect(card.locator('[data-run-step="Random Forest classification"]')).toContainText("~12 s");
  const bar = card.getByRole("progressbar", { name: "Progress" });
  expect(Number(await bar.getAttribute("aria-valuenow"))).toBeGreaterThan(50);

  const ingestion = card.locator('[data-run-step="STAC search & ingestion"]');
  await expect(ingestion).toContainText("38 s · 1 warning");
  await expect(card.getByText("S2B_STAND_IN", { exact: true })).toHaveCount(0); // finished stages start closed
  await ingestion.click();
  await expect(card.getByText("S2B_STAND_IN", { exact: true })).toBeVisible();
  await expect(card.getByText("410 × 250 pixels")).toBeVisible();
  await expect(card.getByText("target: skipped one stand-in image")).toBeVisible();
  await expect(card.getByText("CPU 9.5 s · peak 812 MB")).toBeVisible();

  await card.locator('[data-run-step="Worker"]').click();
  await expect(card.getByText("mining-activity@1.0.0")).toBeVisible();
});

test("a failed analysis marks the stage it failed in", async ({ page }) => {
  const failed = {
    id: "failed-traced", site_name: "Failed trace", status: "FAILED", stage: "Failed", error: "RuntimeError: no usable image",
    is_demo: false, target_date: "2024-03-01", baseline_date: null, created_at: "2026-12-03T10:00:00Z",
    evidence_sha256: null, aoi_geojson: null, aoi_area_ha: 10, result: null, server_time: "2026-12-03T10:05:00Z",
    telemetry: {
      version: 1, status: "failed", started_at: "2026-12-03T10:00:01Z", finished_at: "2026-12-03T10:00:31Z", duration_s: 30,
      worker: { host: "w", pid: 1, python: "3.12.0", cpus: 2, model: "mining-activity@1.0.0" },
      steps: [{
        name: "Stage 1: ingestion", status: "failed", started_at: "2026-12-03T10:00:01Z", ended_at: "2026-12-03T10:00:31Z",
        duration_s: 30, warnings: 0, log: [], details: {}, error: "RuntimeError: no usable image",
      }],
    },
  };
  await page.route("**/api/mining/jobs", (route) => route.fulfill({ json: [failed] }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/mining/jobs/failed-traced", (route) => route.fulfill({ json: failed }));
  await page.goto("/mining");
  await page.getByRole("button", { name: /Failed: Failed trace/ }).click();
  const card = page.getByRole("region", { name: "Analysis: Failed trace" });
  await expect(card.locator("[data-run-headline]")).toHaveText("Failed after 31 s");
  await expect(card.locator('[data-run-step="STAC search & ingestion"]')).toHaveAttribute("data-state", "failed");
  await expect(card.locator('[data-run-step="Spectral indices & composites"]')).toHaveCount(0); // nothing after a failure
  await expect(card.locator('[data-run-step="Change detection & risk patterns"]')).toHaveCount(0);
});

test("a run that settles is only a notification in the bell's log, not a card or a toast", async ({ page }) => {
  const base = {
    id: "settling-job", site_name: "Settling site", stage: "Stage 1: ingestion", error: null, is_demo: false,
    target_date: "2024-03-01", baseline_date: null, created_at: "2026-12-03T10:00:00Z", evidence_sha256: null,
    aoi_geojson: null, aoi_area_ha: 10, result: null, server_time: "2026-12-03T10:00:20Z",
  };
  let job: Record<string, unknown> = { ...base, status: "RUNNING" };
  await page.route("**/api/mining/jobs", (route) => route.fulfill({ json: [job] }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/mining/jobs/settling-job", (route) => route.fulfill({ json: job }));
  await page.goto("/mining");
  await page.getByRole("button", { name: /In progress: Settling site/ }).click();
  await tab(page, "AOIs").click(); // back to the table: the live run's progress stays inline
  const card = page.getByRole("region", { name: "Analysis: Settling site" });
  await expect(card).toBeVisible();

  job = {
    ...base, status: "FAILED", stage: "Failed", error: "RuntimeError: no usable image",
    telemetry: {
      version: 1, status: "failed", started_at: "2026-12-03T10:00:01Z", finished_at: "2026-12-03T10:00:31Z", duration_s: 30,
      worker: { host: "w", pid: 1, python: "3.12.0", cpus: 2, model: "mining-activity@1.0.0" }, steps: [],
    },
  };
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName("Notifications, 1 new", { timeout: 10_000 });
  await expect(card).toHaveCount(0);
  await expect(toasts(page).getByRole("alert")).toHaveCount(0);
  await bell.click();
  const log = page.getByRole("dialog", { name: "Notifications" });
  await expect(log.getByRole("listitem")).toContainText("“Settling site” failed after 30 s. RuntimeError: no usable image");
  await log.getByRole("button", { name: "Open", exact: true }).click();
  await expect(card).toBeVisible(); // a failed run that's open still says why
});

test("errors are shown, and a slow reply is ignored after going somewhere else", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let fail = true;
  await page.route("**/api/mining/demo", async (route) => {
    if (fail) return route.fulfill({ status: 503, json: { detail: "stand-in demo error" } });
    await held;
    return route.continue();
  });
  await page.goto("/mining?demo=1");
  await expect(page.getByRole("alert").filter({ hasText: "stand-in demo error" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Load demo" })).toHaveCount(0);

  fail = false;
  await page.goto("/mining?demo=1");
  await expect(page.getByText("Loading Gevra case study…")).toBeVisible();
  await standInExplore(page);
  await tab(page, "Explore").click();
  await expect(page.getByText("Loading Gevra case study…")).toHaveCount(0);
  release();
  await page.waitForTimeout(1000);
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await page.goto("/mining?job=00000000-0000-0000-0000-000000000000");
  await expect(toasts(page).getByRole("alert")).toBeVisible();
  await expect(rows(page).first()).toBeVisible(); // a bad link still shows the AOIs
});

test("on a phone, the table, the sections and an AOI's tools all fit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/mining");
  await expect(rows(page).first()).toBeVisible();
  await standInExplore(page);
  for (const name of ["Explore", "AOIs"]) {
    await tab(page, name).click();
    await expect(page.getByRole("tabpanel", { name })).toBeVisible();
    expect(await overflowsSideways(page), name).toBe(false);
  }
  await loadGevra(page);
  for (const name of ["Overview", "Scenes"]) {
    await openTool(page, name);
    expect(await overflowsSideways(page), name).toBe(false);
  }
  await page.waitForTimeout(1200);
  const frame = (await map(page).boundingBox())!;
  const image = (await boxOnMap(map(page), "image-target_rgb.png"))!;
  expect(image.y).toBeGreaterThan(frame.y); // the whole AOI is on the map
  expect(image.y + image.height).toBeLessThan(frame.y + frame.height);
  expect(frame.y + frame.height).toBeLessThanOrEqual((await panel(page).boundingBox())!.y); // the panel is below it
});

// ---------------------------------------------------------------- the AOIs page

const AREA = { type: "Polygon", coordinates: [[[82.5, 22.3], [82.6, 22.3], [82.6, 22.4], [82.5, 22.4], [82.5, 22.3]]] };
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const IMAGES = "https://planetarycomputer.microsoft.com/api/data/v1/item";
const savedImage = (id: string, date: string) => ({
  id, satellite: "sentinel-2", date, cloud: 5, geometry: AREA, collection: "Sentinel-2", platform: "Sentinel-2B", gsd: 10, bands: 12,
  sun_azimuth: null, sun_elevation: null, off_nadir: null, max_zoom: 14, credit: "Stand-in credit",
  thumbnail: `${IMAGES}/preview.jpg?item=${id}`, export: `${IMAGES}/preview.jpg?item=${id}&max_size=1024`,
  tiles: `${IMAGES}/tiles/{z}/{x}/{y}?item=${id}`,
});

const listed = (page: Page) => page.locator(".aoi-name").allTextContents();

/** Three finished jobs, one running and one failed, and one AOI saved in Explore. */
const savedNorthPit = () => ({
  id: "area-1", name: "North pit", geometry: AREA, satellite: "sentinel-2", start_date: "2025-11-30", end_date: "2026-11-30",
  max_cloud: 100, frequency: "all", frequency_days: null, created_at: "2026-11-29T08:00:00Z", updated_at: "2026-11-30T08:00:00Z",
  images: ["NEW", "OLD", "GONE"].map((id) => ({ satellite: "sentinel-2", id })),
});

async function standInAois(page: Page) {
  const job = (id: string, status: string, target_date: string, hour: string, cloud: number | null, scene: string | null) => ({
    id, status, site_name: id, stage: null, is_demo: false, baseline_date: "2021-03-01", target_date,
    created_at: `2026-11-29T${hour}:00:00Z`, target_scene_id: scene, target_cloud_pct: cloud,
  });
  await page.route("https://planetarycomputer.microsoft.com/**", (route) => route.fulfill({
    body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/api/mining/jobs", (route) => route.fulfill({
    json: [
      job("Clear", "SUCCESS", "2024-01-10", "10", 0, "S2A_44QPK_20240110_0_L2A"),
      job("Cloudy", "SUCCESS", "2025-06-15", "12", 47.68, "S2C_44QPK_20250615_0_L2A"),
      job("Hazy", "SUCCESS", "2023-03-20", "11", 20, "S2B_44QPK_20230320_0_L2A"),
      job("Running", "RUNNING", "2026-01-01", "13", null, null),
      job("Failed", "FAILED", "2022-01-01", "09", null, null),
    ],
  }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [savedNorthPit()] }));
  await page.route("**/api/mining/explore/search", (route) => route.fulfill({ json: { images: [], truncated: false, checked: 0 } }));
  await page.route("**/api/mining/explore/crops/preview", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({
    json: { images: [savedImage("NEW", "2026-11-25T05:00:00Z"), savedImage("OLD", "2026-01-05T05:00:00Z")], missing: ["GONE"] },
  }));
  await page.goto("/mining");
  await expect(rows(page)).toHaveCount(6);
}

test("the table shows each analysis's real details", async ({ page }) => {
  const jobs = await (await page.request.get("/api/mining/jobs")).json();
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.goto("/mining");
  await expect(rows(page)).toHaveCount(jobs.length);
  for (const [i, summary] of jobs.entries()) { // both are newest first
    const row = rows(page).nth(i);
    await expect(row).toContainText(summary.site_name);
    await expect(row.locator('[data-column="cloud"]')).toHaveText(summary.target_cloud_pct == null ? "—" : `${summary.target_cloud_pct.toFixed(2)}%`);
    if (summary.status !== "SUCCESS") continue;
    const { scenes } = (await (await page.request.get(`/api/mining/jobs/${summary.id}`)).json()).result;
    expect(summary.target_scene_id).toBe(scenes.target.scene_id);
    expect(summary.target_cloud_pct).toBe(scenes.target.aoi_cloud_pct);
    await expect(row.locator('[data-column="satellite"]')).toHaveText(/^Sentinel-2[A-Z]$/);
  }
  const start = await page.locator(".aoi-search").evaluate((el) => el.getBoundingClientRect().left);
  expect(await rows(page).first().locator(".aoi-status").evaluate((el) => el.getBoundingClientRect().left)).toBe(start); // lines up with the search box
  expect((await rows(page).first().boundingBox())!.height).toBeGreaterThanOrEqual(56);
  for (const text of [page.locator(".aoi-table thead th").first(), page.locator(".aoi-name").first(), rows(page).first().locator('[data-column="kind"]')]) {
    await expect(text).toHaveCSS("font-size", "12px"); // the same as the page's title and search box
    await expect(text).toHaveCSS("line-height", "16px");
  }
});

test("AOIs are sorted by clicking the column headings", async ({ page }) => {
  await standInAois(page);
  const heading = (name: string) => page.getByRole("columnheader", { name, exact: true });
  const sortBy = (name: string) => heading(name).getByRole("button").click();
  /** Which heading says it's sorted, and how. There must only be one. */
  const sorted = () => page.locator(".aoi-table [aria-sort]").evaluateAll((all) => all.map((el) => `${el.textContent!.trim()} ${el.getAttribute("aria-sort")}`));

  expect(await listed(page)).toEqual(["Running", "Cloudy", "Hazy", "Clear", "Failed", "North pit"]);
  expect(await sorted()).toEqual(["Created On descending"]);
  await sortBy("Created On");
  expect(await listed(page)).toEqual(["North pit", "Failed", "Clear", "Hazy", "Cloudy", "Running"]);
  expect(await sorted()).toEqual(["Created On ascending"]);

  await sortBy("Name");
  expect(await listed(page)).toEqual(["Clear", "Cloudy", "Failed", "Hazy", "North pit", "Running"]);
  expect(await sorted()).toEqual(["Name ascending"]);
  await sortBy("Name");
  expect(await listed(page)).toEqual(["Running", "North pit", "Hazy", "Failed", "Cloudy", "Clear"]);
  await sortBy("Dates"); // by end date, newest first
  expect(await listed(page)).toEqual(["North pit", "Running", "Cloudy", "Clear", "Hazy", "Failed"]);
  await sortBy("Cloud cover");
  expect((await listed(page)).slice(0, 3)).toEqual(["Clear", "Hazy", "Cloudy"]);
  await heading("Cloud cover").getByRole("button").press("Enter");
  expect((await listed(page)).slice(0, 3)).toEqual(["Cloudy", "Hazy", "Clear"]); // AOIs with no value stay last
  expect(await sorted()).toEqual(["Cloud cover descending"]);

  await page.getByRole("searchbox", { name: "Search AOIs" }).fill("a"); // searching keeps the order
  expect((await listed(page)).slice(0, 2)).toEqual(["Hazy", "Clear"]);
  for (const name of ["Type", "Satellite"]) await expect(heading(name).getByRole("button")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Display" })).toHaveCount(0);
});

test("headings don't move when the sorting changes, and can be used on a phone", async ({ page }) => {
  await standInAois(page);
  const widths = () => page.locator(".aoi-table thead th").evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().width)));
  const search = await page.locator(".aoi-search").evaluate((el) => el.getBoundingClientRect().left);
  expect(await page.locator(".aoi-sort").first().evaluate((el) => el.getBoundingClientRect().left)).toBe(search);
  const before = await widths();
  for (const name of ["Name", "Dates", "Cloud cover", "Cloud cover"]) {
    await page.locator(".aoi-sort", { hasText: name }).click();
    expect(await widths()).toEqual(before);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".aoi-sort", { hasText: "Created On" }).click(); // it scrolls into view inside the table
  expect((await listed(page))[0]).toBe("Running");
  expect(await overflowsSideways(page)).toBe(false);
});

test("AOIs can be searched and filtered", async ({ page }) => {
  await standInAois(page);
  const search = page.getByRole("searchbox", { name: "Search AOIs" });
  await search.fill("  NORTH ");
  expect(await listed(page)).toEqual(["North pit"]);
  await expect(page.getByText("Showing 1 of 6 AOIs.")).toBeVisible();
  await search.fill("nothing like this");
  await expect(page.getByText("No AOIs match your search or filters.")).toBeVisible();
  await search.fill("");

  await page.getByRole("button", { name: "Filter" }).click();
  const box = page.getByRole("dialog", { name: "Filter" });
  await expect(box.getByRole("button", { name: "Clear filters" })).toBeDisabled();
  await choose(page, box.getByRole("combobox", { name: "Type" }), "Saved in Explore");
  expect(await listed(page)).toEqual(["North pit"]);
  await choose(page, box.getByRole("combobox", { name: "Type" }), "Analysis");
  await choose(page, box.getByRole("combobox", { name: "Status" }), "In progress");
  expect(await listed(page)).toEqual(["Running"]);
  await choose(page, box.getByRole("combobox", { name: "Status" }), "Failed");
  expect(await listed(page)).toEqual(["Failed"]);
  await choose(page, box.getByRole("combobox", { name: "Status" }), "Finished");
  expect(await listed(page)).toEqual(["Cloudy", "Hazy", "Clear"]);
  await chooseDate(page, box, "From", "2023-03-20");
  await chooseDate(page, box, "To", "2024-01-10");
  expect(await listed(page)).toEqual(["Hazy", "Clear"]); // both end dates are included
  await box.getByRole("button", { name: "Clear filters" }).click();
  expect(await listed(page)).toHaveLength(6);

  await box.getByRole("slider", { name: "Highest cloud cover" }).focus();
  await page.keyboard.press("Home");
  expect(await listed(page)).toEqual(["Clear"]);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  await expect(box.getByText("Up to 20%")).toBeVisible();
  expect(await listed(page)).toEqual(["Hazy", "Clear"]); // AOIs with no cloud value are hidden
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Filter (on)" })).toBeVisible();
});

test("an AOI saved in Explore opens with its images, and can be edited there", async ({ page }) => {
  await standInAois(page);
  const row = rows(page).filter({ hasText: "North pit" });
  await expect(row.locator("[data-column]")).toHaveText(["Saved in Explore", "Sentinel-2", "30 Nov 2025 – 30 Nov 2026", "—", "29 Nov 2026"]);
  await row.locator('[data-column="dates"]').click({ force: true }); // the name's button covers the row
  await expect(page).toHaveURL(/\?aoi=area-1&tool=scenes$/);
  const scenes = panel(page).locator(".scene-row");
  await expect(scenes).toHaveCount(2);
  await expect(toasts(page).getByRole("status")).toContainText("No longer in the catalogue: GONE.");
  await expect(resultsPanel(page)).toHaveCount(0); // no layers either
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("item=NEW");
  await scenes.nth(1).getByRole("button", { name: /^Show/ }).click();
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("item=OLD");
  await scenes.nth(1).getByRole("button", { name: /^View more info/ }).click();
  await expect(page.getByRole("dialog", { name: "Image info" })).toContainText("OLD");
  await page.keyboard.press("Escape");
  await openTool(page, "Overview");
  await expect(panel(page)).toContainText("area-1");
  await page.reload();
  await expect(panel(page)).toContainText("area-1");

  await page.getByRole("button", { name: "More for North pit" }).click();
  await page.getByRole("menuitem", { name: "Edit in Explore" }).click();
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(sidebar(page).getByRole("radio", { name: "Selected (2)" })).toBeChecked();
  await page.goBack();
  await expect(panel(page)).toContainText("area-1");
});

const analysisForm = (page: Page) => page.getByRole("dialog", { name: /^Run / });
const newJob = (body: object = {}) => ({
  id: "new-job", status: "PENDING", stage: null, error: null, is_demo: false, site_name: "North pit", target_date: "2026-11-30",
  baseline_date: "2025-11-30", evidence_sha256: null, aoi_geojson: AREA, aoi_area_ha: 11400, result: null, ...body,
});

/** Catches new analyses, so a real one never starts. The reply waits for `hold`. */
async function standInStart(page: Page, hold: Promise<void> = Promise.resolve()) {
  const sent: Record<string, unknown>[] = [];
  await page.route("**/api/mining/jobs", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sent.push(route.request().postDataJSON());
    if (sent.length === 1) return route.fulfill({ status: 422, json: { detail: "stand-in problem" } });
    await hold;
    return route.fulfill({ status: 202, json: newJob() });
  });
  await page.route("**/api/mining/jobs/new-job", (route) => route.fulfill({ json: newJob() }));
  return sent;
}

test("Run analysis and reports are only in the sidebars, and the form says what it does", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
  await standInAois(page);
  const sent = await standInStart(page);
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  const names = () => page.getByRole("group", { name: "AOI tools" }).getByRole("button")
    .evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")));
  await expect.poll(names).toEqual(["Overview", "Scenes", "Visualization", "ML models", "Compare"]);
  await expect(runButton(page)).toHaveText("Run analysis"); // a label, not just an icon
  // Red, green and blue, however the browser writes the colour.
  const [background, ink] = await runButton(page).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color].map((colour) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
  }));
  for (const [r, g, b] of [background, ink]) { // grey, as the user asked: no colour of its own
    expect(Math.max(r, g, b) - Math.min(r, g, b), `${r} ${g} ${b}`).toBeLessThan(12);
  }
  expect(ink[0]).toBeLessThan(background[0] - 100); // dark text on a light grey, so it's easy to read
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const [area, button] = [(await runsPanel(page).locator(".explore-area > span").boundingBox())!, (await runButton(page).boundingBox())!];
    expect(area.x + area.width, `${width}px wide`).toBeLessThanOrEqual(button.x); // the name never runs under it
    expect(await runButton(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(button.y, `${width}px wide`).toBe(area.y); // at the top, beside the name
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form).toContainText("Maps pits, stockpiles, vegetation, water and roads");
  await expect(form.getByLabel("Site name")).toBeFocused();
  const details = form.getByText("simulated hyperspectral data, so it isn't a measurement");
  await expect(details).toBeHidden();
  await form.getByText("What it does").click();
  await expect(details).toBeVisible();
  for (const text of ["Change and Risks need a baseline date", "isn't a measure of accuracy"]) await expect(form.getByText(text)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 600 });
  await expect.poll(async () => { // it scrolls if it's too tall
    const { y, height } = (await form.boundingBox())!;
    return y >= 0 && y + height <= 600;
  }).toBe(true);
  expect(sent).toEqual([]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/mining?demo=1"); // the stand-in table doesn't have Gevra
  await expect.poll(names).toEqual(["Overview", "Scenes", "Visualization", "ML models", "Compare"]);
});

test("the ML models window lists what can run, like Visualization, and its runs open in the sidebar", async ({ page }) => {
  await standInResults(page, [summary("Newest")], { Newest: 12.3 });
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  const buttons = page.getByRole("group", { name: "AOI tools" }).getByRole("button");
  const names = () => buttons.evaluateAll((all) => all.map((el) => el.getAttribute("aria-label")));
  await expect.poll(names).toEqual(["Overview", "Scenes", "Visualization", "ML models", "Compare"]); // right after Visualization

  await openTool(page, "ML models");
  await expect(page).toHaveURL(/\?aoi=area-1&tool=models$/);
  const models = panel(page).getByRole("list", { name: "Models" });
  const modelCard = models.getByRole("button", { name: /^Mining activity, / });
  await expect(modelCard).toContainText("Land cover, change and minerals");
  await expect(modelCard).toHaveAttribute("aria-pressed", "true"); // the one the sidebar shows
  // The same layout as Visualization's cards.
  for (const part of [".image-item", ".job-thumb", ".job-text"]) await expect(models.locator(part)).toHaveCount(1);
  await panel(page).getByRole("searchbox", { name: "Search models" }).fill("nothing");
  await expect(panel(page)).toContainText("No models match your search.");
  await panel(page).getByRole("searchbox", { name: "Search models" }).fill("change");
  await expect(modelCard).toBeVisible();
  await panel(page).getByRole("button", { name: "About Mining activity" }).click();
  const about = page.getByRole("dialog", { name: "About Mining activity" });
  for (const text of ["Random Forest", "simulated hyperspectral data", "isn't a measure of accuracy"]) await expect(about).toContainText(text);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(runsPanel(page)).toBeHidden();
  await modelCard.click(); // shows its runs, opening the sidebar
  await expect(runsPanel(page)).toBeVisible();
  await expect(runsPanel(page).locator(".runs-model")).toHaveText("Model: Mining activity");
  await expect(runsPanel(page)).toContainText("1 Mining activity analysis of this area.");
  await expect(runCards(page)).toHaveCount(1);
  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form.getByRole("heading", { name: "Run Mining activity" })).toBeVisible();
  await expect(form).toContainText("Maps pits, stockpiles, vegetation, water and roads");
  await form.getByText("What it does").click();
  await expect(form).toContainText("with a Random Forest");
});

/** A second installed model, as the API would describe it. It needs a baseline, and only takes areas up to 10 km². */
const ECHO = {
  id: "echo", version: "0.1.0", name: "Echo", title: "Writes the AOI back", about: "Only for tests.",
  steps: [["Echo", "writes the AOI's outline to a file."]], notes: [], contract_version: 1, baseline: "required",
  max_area_km2: 10, satellite: null, window_days: null, kpis: [{ id: "corners", label: "Corners", unit: "" }],
};

test("an installed model has its own card, runs, rules and results", async ({ page }) => {
  const installed = await (await page.request.get("/api/mining/models")).json();
  expect(installed.map(({ id }: { id: string }) => id)).toEqual(["mining-activity"]); // only what can run
  await page.route("**/api/mining/models", (route) => route.fulfill({ json: [...installed, ECHO] }));
  const echoed = summary("Echoed", { model_id: "echo" });
  await standInResults(page, [summary("Newest", { model_id: "mining-activity" }), echoed]);
  await page.route("**/api/mining/jobs/Echoed", (route) => route.fulfill({ json: {
    ...echoed, error: null, model_version: "0.1.0", evidence_sha256: "ab".repeat(32), aoi_geojson: AREA, aoi_area_ha: 11400,
    result: { kpis: { corners: 4 }, artifacts: { "echo.geojson": { sha256: "cd".repeat(32), bytes: 2048, content_type: "application/geo+json" } } },
  } }));
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await expect(runsPanel(page)).toContainText("1 Mining activity analysis of this area."); // not Echo's

  await openTool(page, "ML models");
  const models = panel(page).getByRole("list", { name: "Models" });
  await expect(models.locator(".image-item")).toHaveCount(2);
  await models.getByRole("button", { name: /^Echo, / }).click();
  await expect(runsPanel(page).locator(".runs-model")).toHaveText("Model: Echo");
  await expect(runsPanel(page)).toContainText("1 Echo analysis of this area.");

  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form.getByRole("heading", { name: "Run Echo" })).toBeVisible();
  await expect(form.getByLabel("Compare with a baseline date")).toHaveCount(0); // it always needs one
  await expect(form).not.toContainText("may not use the images in Scenes"); // that's about Sentinel-2
  await expect(form).toContainText("the limit is 10 km²");
  await expect(form.getByRole("button", { name: "Run analysis" })).toBeDisabled();
  await page.keyboard.press("Escape");

  await runCards(page).first().click();
  const results = resultsPanel(page);
  await expect(results).toContainText("Echo 0.1.0");
  await expect(results.getByRole("region", { name: "Key metrics" })).toContainText("Corners4");
  await expect(results.getByRole("link", { name: /echo\.geojson/ })).toHaveAttribute("href", /\/jobs\/Echoed\/artifacts\/echo\.geojson\?download=true$/);
  await expect(results.getByRole("button", { name: "Layers" })).toHaveCount(0);
  await results.getByRole("button", { name: "Show on map" }).click();
  await expect(page).toHaveURL(/\?job=Echoed/);
  await expect(runsPanel(page).locator(".runs-model")).toHaveText("Model: Echo"); // its own model's runs
  await expect(resultsPanel(page)).toContainText("Corners4");
  await expect(resultsPanel(page).getByRole("button", { name: "Layers" })).toHaveCount(0); // nothing to draw
  await openTool(page, "Scenes");
  await expect(panel(page)).toContainText("This model's results have no images.");
});

test("links to the old Report and Analysis tools still work", async ({ page }) => {
  for (const width of [1440, 1180, 1000, 390]) { // the sidebars start hidden on some of these
    await page.setViewportSize({ width, height: 900 });
    await loadReport(page);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/mining?demo=1&tool=analysis");
  await expect(page).toHaveURL(/&tool=scenes$/);
  await expect(runButton(page)).toBeVisible();
});

test("the results have every detail, and none of it is cut off", async ({ page }) => {
  await loadReport(page);
  const { result } = await (await page.request.get("/api/mining/demo")).json();
  const section = (name: string) => resultsPanel(page).getByRole("region", { name, exact: true });
  for (const role of ["baseline", "target"]) {
    const { scene_id, aoi_cloud_pct } = result.scenes[role];
    await expect(section("Images")).toContainText(scene_id);
    await expect(section("Images")).toContainText(`${aoi_cloud_pct.toFixed(1)}% cloud`);
  }
  await expect(section("Images")).toContainText(`${result.pipeline_runtime_s.toFixed(0)} s`);
  await expect(section("Key metrics").locator(".kpi")).toHaveCount(6);
  await expect(section("Risk alerts").locator(".risk")).toHaveCount(result.risk_flags.length);
  for (const flag of result.risk_flags) await expect(section("Risk alerts")).toContainText(flag.message);
  await expect(section("Evidence & integrity").getByRole("link")).toHaveCount(2);
  await expect(section("Land cover").locator("li")).toHaveCount(5);
  for (const [name, change] of Object.entries<{ baseline_ha: number; target_ha: number; change_ha: number }>(result.change_detection.per_class)) {
    const row = section("Land-cover change").locator("li", { hasText: name });
    await expect(row).toContainText(`${change.baseline_ha.toFixed(1)} → ${change.target_ha.toFixed(1)} ha`);
    await expect(row).toContainText(`${Math.abs(change.change_ha).toFixed(1)} ha`);
  }
  for (const [name, { area_ha, pct_of_tagged }] of Object.entries<{ area_ha: number; pct_of_tagged: number }>(result.hyperspectral.composition)) {
    await expect(section("Mineral breakdown").locator("li", { hasText: name })).toContainText(`${area_ha.toFixed(1)} ha · ${pct_of_tagged.toFixed(1)}%`);
  }
  await expect(section("Mineral breakdown")).toContainText("The hyperspectral data is simulated");
  const { per_date: dates, qa_checks: checks } = result.validation;
  for (const text of [
    ...result.validation.reasons, `${checks.coregistration.shift_px.toFixed(3)} px (${checks.coregistration.shift_m.toFixed(2)} m)Pass`, "Not checked by this older analysis",
    `Area compared${checks.comparable_area_pct.toFixed(1)}%`, `Mean confidenceBaseline ${(dates.baseline.mean_confidence * 100).toFixed(1)}%`,
    `Target ${(dates.target.median_confidence * 100).toFixed(1)}%`, `Target ${dates.target.low_confidence_pct.toFixed(1)}%`,
    result.model.model, result.model.training_strategy, "not accuracy against ground truth",
  ]) await expect(section("Validation audit")).toContainText(text);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    // The hash is shortened on purpose, and copied in full.
    const cut = await resultsPanel(page).locator(".report *:not(.hash *)").evaluateAll((all) => all
      .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== "inline").map((el) => el.textContent));
    expect(cut, `${width}px wide`).toEqual([]);
    expect(await overflowsSideways(page)).toBe(false);
  }
});

test("Export A4 previews the page in a sheet from the right, then prints only that, on A4 pages named after the analysis", async ({ page }) => {
  await loadReport(page);
  await page.evaluate(() => { (window as unknown as { printed: number }).printed = 0; window.print = () => { (window as unknown as { printed: number }).printed++; }; });
  const title = await page.title();
  await resultsPanel(page).getByRole("button", { name: "Export A4 (PDF)" }).click();
  const preview = page.getByRole("dialog", { name: "Export preview" });
  await expect(preview).toHaveAttribute("data-slot", "sheet-content");
  await expect(preview).toContainText(/A4 portrait · about \d+ pages?/);
  await expect(preview.locator(".print-stamp")).toContainText("Exported");
  await expect(preview.getByRole("heading", { level: 4, name: "Validation audit" })).toBeVisible();
  await expect(preview.getByRole("button", { name: "Verify Cryptographic Integrity" })).toBeHidden(); // nothing to click on paper
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(0); // only a preview so far

  await preview.getByRole("button", { name: "Print / Save PDF" }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await expect(page).toHaveTitle(/^Gevra.* results, /); // the PDF's name
  await page.emulateMedia({ media: "print" });
  for (const hidden of [page.locator(".rail"), page.locator(".tp-map"), resultsPanel(page)]) await expect(hidden).toBeHidden();
  await expect(preview.locator(".a4-sheet")).toBeVisible();
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pdf.toString("latin1")).toMatch(/\/MediaBox \[0 0 594\.9\d* 841\.9\d*\]/); // A4
  await page.emulateMedia({ media: "screen" });
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(page).toHaveTitle(title);
  await expect(preview).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.dataset.print)).toBeUndefined();
});

test("impossible values pass, fail or say that they weren't measured", async ({ page }) => {
  const demo = await (await page.request.get("/api/mining/demo")).json();
  for (const [values, pass, text] of [
    [{ baseline: 1.5, target: 0 }, true, "Baseline 1.50%Target 0.00%Pass"],
    [{ baseline: 96.94, target: 0 }, false, "Baseline 96.94%Target 0.00%Fail"],
    [{ baseline: null, target: 0 }, null, /\(limit 20%\)Baseline not measuredTarget 0\.00%$/], // no badge
  ] as const) {
    const { validation } = demo.result;
    await page.unroute("**/api/mining/demo");
    await page.route("**/api/mining/demo", (route) => route.fulfill({ json: { ...demo, result: { ...demo.result, validation: {
      ...validation, qa_checks: { ...validation.qa_checks, reflectance: { impossible_land_pct: values, limit_pct: 20, pass } },
    } } } }));
    await loadReport(page);
    await expect(resultsPanel(page).locator(".report-rows > div", { hasText: "Impossible values" })).toContainText(text);
  }
});

test("an analysis without a baseline opens, and never shows missing results as zero or safe", async ({ page }) => {
  const demo = await (await page.request.get("/api/mining/demo")).json();
  const { result } = demo;
  const only = (layers: Record<string, unknown>) => Object.fromEntries(Object.entries(layers).filter(([name]) => name !== "new_stockpiles")
    .map(([name, files]) => [name, typeof files === "object" ? { target: (files as { target: string }).target } : files]));
  await page.route("**/api/mining/demo", (route) => route.fulfill({ json: {
    ...demo, baseline_date: null,
    result: {
      ...result, change_detection: null, risk_flags: [], risk_metrics: {}, layers: only(result.layers),
      kpis: { mean_confidence_pct: 90, evidence_reliability_grade: "MEDIUM" },
      scenes: { target: result.scenes.target }, land_cover_area_ha: { target: result.land_cover_area_ha.target },
      validation: { ...result.validation, qa_checks: {}, per_date: { target: result.validation.per_date.target } },
    },
  } }));
  await page.goto("/mining?demo=1"); // page errors fail every test
  await expect(panel(page).locator(".scene-row")).toHaveCount(1);
  await page.route("**/api/mining/jobs/*/same-area", (route) => route.fulfill({ json: [summary(demo.id, { baseline_date: null })] }));
  await page.goto("/mining?demo=1"); // reloading would open the real one
  await runCards(page).click();
  await expect(resultsPanel(page)).toContainText("Risks weren't checked, because this analysis has no baseline date.");
  await expect(resultsPanel(page)).not.toContainText("No risk patterns crossed their thresholds");
  await expect(kpi(page, "Pit area change")).toHaveText("—");
  await expect(resultsPanel(page)).toContainText("Change wasn't measured, because this analysis has no baseline date.");
  await expect(resultsPanel(page)).toContainText("Not checked: no baseline");
  await expect(resultsPanel(page)).toContainText("Not measured: no baseline");
  await expect(resultsPanel(page)).not.toContainText(/Baseline \d/); // nothing about a date that doesn't exist
  await expect(resultsPanel(page).locator(".kpi", { hasText: "Needs a baseline date" })).toHaveCount(4);
  for (const name of ["Pit area change", "Overburden change", "Vegetation lost to mining", "New stockpiles"]) await expect(kpi(page, name)).toHaveText("—");
  await expect(resultsPanel(page).locator(".report-image")).toHaveCount(1);
  await runButton(page).click();
  await expect(analysisForm(page).getByLabel("Compare with a baseline date")).not.toBeChecked();
});

test("Analysis can analyse a saved AOI without drawing it again", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
  await standInAois(page);
  const sent = await standInStart(page);
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form.getByLabel("Site name")).toHaveValue("North pit");
  await expect(dateButton(form, "Baseline date")).toHaveText("30 Nov 2025"); // the AOI's date range
  await expect(dateButton(form, "Target date")).toHaveText("30 Nov 2026");
  await expect(form).toContainText("may not use the images in Scenes");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(runButton(page)).toBeFocused();
  expect(sent).toEqual([]); // opening and closing it starts nothing

  await runButton(page).click();
  await chooseDate(page, form, "Baseline date", "2024-11-20");
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Run analysis" }).click();
  await expect(toasts(page).getByRole("alert")).toHaveText("stand-in problem");
  await expect(dateButton(form, "Baseline date")).toHaveText("20 Nov 2024"); // nothing is lost
  await form.getByRole("button", { name: "Run analysis" }).click();
  await expect(page).toHaveURL(/\?job=new-job/);
  await expect(form).toHaveCount(0);
  await expect(runningStage(page)).toHaveText("Queued for worker");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual({
    aoi_geojson: AREA, site_name: "North pit", baseline_date: "2024-11-20", target_date: "2026-11-30", model_id: "mining-activity",
  });
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2, name: "North pit" })).toBeVisible();
  await expect(page).toHaveURL(/\?aoi=area-1/);
  await expect(form).toHaveCount(0);
});

test("an analysis can be run again on the same area, starting with its own dates", async ({ page }) => {
  const sent = await standInStart(page);
  await loadGevra(page);
  const job = await (await page.request.get("/api/mining/demo")).json();
  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form.getByLabel("Site name")).toHaveValue(job.site_name);
  await form.getByLabel("Compare with a baseline date").uncheck();
  await form.getByRole("button", { name: "Run analysis" }).click();
  await expect(toasts(page).getByRole("alert")).toBeVisible();
  expect(sent).toEqual([{
    aoi_geojson: job.aoi_geojson, site_name: job.site_name, baseline_date: null, target_date: job.target_date, model_id: "mining-activity",
  }]);
});

test("an analysis is only sent once, and its reply doesn't move the user if they've gone somewhere else", async ({ page }) => {
  let release = () => {};
  await standInAois(page);
  const sent = await standInStart(page, new Promise<void>((resolve) => { release = resolve; }));
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await runButton(page).click();
  const form = analysisForm(page);
  const submit = form.getByRole("button", { name: "Run analysis" });
  await submit.click();
  await expect(toasts(page).getByRole("alert")).toBeVisible();
  await submit.click();
  await expect(submit).toHaveAttribute("aria-busy", "true");
  await submit.click({ force: true }); // Playwright would wait for it to be ready
  await form.getByLabel("Site name").press("Enter");
  await page.keyboard.press("Escape");
  await expect(form).toBeVisible(); // it stays open until there's a reply
  await page.goBack();
  await expect(form).toHaveCount(0);
  await expect(rows(page)).toHaveCount(6);
  release();
  await expect(runningStage(page)).toHaveText("Queued for worker");
  await expect(page).toHaveURL(/\/mining$/);
  expect(sent).toHaveLength(2); // the first one failed
});

test("Analysis explains AOIs it can't use, and never suggests dates that could share an image", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-01T12:00:00Z"));
  await standInAois(page);
  const sent = await standInStart(page);
  const big = { type: "Polygon", coordinates: [[[82, 22], [83, 22], [83, 23], [82, 23], [82, 22]]] };
  const open = async (geometry: object, start_date: string, end_date: string) => {
    await page.route("**/api/mining/explore/areas", (route) => route.fulfill({
      json: [{
        id: "area-1", name: "North pit", geometry, satellite: "sentinel-2", start_date, end_date, max_cloud: 100, frequency: "all",
        frequency_days: null, created_at: "2026-11-29T08:00:00Z", updated_at: "2026-11-30T08:00:00Z", images: [],
      }],
    }));
    await page.goto("/mining?aoi=area-1");
    await expect(runsPanel(page)).toBeVisible();
    if ((geometry as { type: string }).type === "Polygon") await runButton(page).click();
  };
  const form = analysisForm(page);
  const submit = form.getByRole("button", { name: "Run analysis" });

  for (const [start, end, baselineText, targetText] of [
    ["2026-10-30", "2026-11-29", "29 Nov 2025", "29 Nov 2026"], // 30 days apart: both could use the same image
    ["2026-10-29", "2026-11-29", "29 Oct 2026", "29 Nov 2026"],
    ["2015-01-01", "2020-06-01", "28 Mar 2017", "1 Jun 2020"], // before Sentinel-2's first date
  ]) {
    await open(AREA, start, end);
    await expect(dateButton(form, "Baseline date")).toHaveText(baselineText);
    await expect(dateButton(form, "Target date")).toHaveText(targetText);
    await expect(submit).toBeEnabled();
  }
  await open(big, "2025-11-30", "2026-11-30");
  await expect(form).toContainText("the limit is 150 km²");
  await expect(submit).toBeDisabled();
  await open({ type: "Point", coordinates: [82.5, 22.3] }, "2025-11-30", "2026-11-30");
  await expect(runsPanel(page)).toContainText("This AOI is a point, so it can't be analysed.");
  await expect(runButton(page)).toHaveCount(0);
  expect(sent).toEqual([]);
});

test("on a phone, Analysis, its form and its calendar fit", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadGevra(page);
  expect(await overflowsSideways(page)).toBe(false);
  await runButton(page).click();
  const form = analysisForm(page);
  await expect(form).toBeVisible();
  await dateButton(form, "Target date").click();
  const calendar = page.getByRole("dialog", { name: "Choose target date" });
  await expect(calendar).toBeVisible();
  await page.waitForTimeout(400); // both slide into place
  for (const box of [await form.boundingBox(), await calendar.boundingBox()]) {
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  }
  expect(await overflowsSideways(page)).toBe(false);
});

// ---------------------------------------------------------------- an open AOI's sidebar

const runsPanel = (page: Page) => sidebar(page).getByRole("region", { name: "Analyses" });
const resultsPanel = (page: Page) => page.getByRole("region", { name: "Results", exact: true });
const runCards = (page: Page) => runsPanel(page).getByRole("list", { name: "Analyses of this area" }).getByRole("button");
/** Cards don't show their run's name, so this finds one by its ID. */
const runCard = (page: Page, id: string) => runsPanel(page).locator(`[data-run="${id}"]`);
const resultsHeading = (page: Page) => resultsPanel(page).getByRole("heading", { name: "Results", exact: true });
const closeResults = (page: Page) => resultsPanel(page).getByRole("button", { name: "Close results" });
const kpi = (page: Page, name: string) => resultsPanel(page).locator(".kpi", { hasText: name }).locator(".kpi-value");
const summary = (id: string, body: object = {}) => ({
  id, status: "SUCCESS", stage: null, is_demo: false, site_name: id, target_date: "2024-03-01", baseline_date: "2021-03-01",
  created_at: "2026-11-30T10:00:00Z", ...body,
});

/** Stands in for finished analyses of North pit, made from the demo's. Each has its own pit area change. */
async function standInResults(page: Page, jobs: ReturnType<typeof summary>[], pits: Record<string, number> = {}) {
  const demo = await (await page.request.get("/api/mining/demo")).json();
  await standInAois(page);
  await page.route("**/api/mining/explore/areas/area-1/analyses", (route) => route.fulfill({ json: jobs }));
  for (const job of jobs) {
    await page.route(`**/api/mining/jobs/${job.id}`, (route) => route.fulfill({ json: {
      ...demo, ...job, is_demo: false,
      result: job.status === "SUCCESS" ? { ...demo.result, kpis: { ...demo.result.kpis, pit_expansion_ha: pits[job.id] ?? 1 } } : null,
    } }));
    await page.route(`**/api/mining/jobs/${job.id}/same-area`, (route) => route.fulfill({ json: jobs }));
  }
}

/** Opens Gevra, which is in its own list of runs. */
async function openGevraRuns(page: Page) {
  const demo = await (await page.request.get("/api/mining/demo")).json();
  await page.route("**/api/mining/jobs/*/same-area", (route) => route.fulfill({ json: [summary(demo.id, { site_name: demo.site_name })] }));
  await loadGevra(page);
  await expect(page.locator("[data-run]")).toHaveCount(1); // the cards can start hidden
  return demo;
}

test("an analysis's results open in a second sidebar beside its card, and both can be hidden", async ({ page }) => {
  const { result } = await openGevraRuns(page);
  const results = resultsPanel(page);
  await expect(runCards(page)).toHaveAttribute("aria-current", "true"); // it's on the map
  await expect(runCards(page).locator(".run-badge svg[data-icon]")).toBeVisible(); // a pin, not words
  await expect(runCards(page).locator(".run-badge")).toHaveText("On map"); // for screen readers only
  expect(await runCards(page).locator(".run-badge").evaluate((el) => el.getBoundingClientRect().width)).toBe(20);
  await expect(runCards(page)).toHaveAttribute("aria-pressed", "false");
  /** Its fill and outline, as red, green and blue, however the browser writes them. */
  const look = () => runCards(page).evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderTopColor].map((colour) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = colour;
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  }));
  expect((await look())[1][3]).toBe(0); // no outline, though it's on the map
  await expect(results).toHaveCount(0); // the tool panel has the room
  await runCards(page).click();
  await expect(results.getByRole("heading", { name: "Gevra Open-Cast Coal Mine, Chhattisgarh" })).toBeVisible();
  await expect(results).toContainText("1 Mar 2021 – 1 Mar 2024");
  await expect(kpi(page, "Pit area change")).toContainText(Math.abs(result.kpis.pit_expansion_ha).toFixed(1));
  await expect(results.locator(".risk")).toHaveCount(result.risk_flags.length);
  const cover = results.getByRole("region", { name: "Land cover", exact: true }).locator("li");
  await expect(cover).toHaveCount(5);
  await expect(cover.filter({ hasText: "Active Mine Pit" })).toContainText("509.1 ha · 8.0%");
  await expect(results.getByRole("button", { name: "Show on map" })).toHaveCount(0); // it's already there

  // The cards, results and map are side by side.
  await expect(runCards(page)).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(900, 600); // not hovering it
  const [fill, outline] = await look();
  expect(outline[3]).toBe(0); // grey, like the icon strip, with no blue outline
  expect(Math.max(...fill.slice(0, 3)) - Math.min(...fill.slice(0, 3))).toBeLessThan(6);
  expect(fill[0]).toBeLessThan(245);
  const [cards, shown, mapBox] = [(await sidebar(page).boundingBox())!, (await results.boundingBox())!, (await map(page).boundingBox())!];
  expect([cards.x, cards.width]).toEqual([56, 303]);
  expect([shown.x, shown.width]).toEqual([56 + 303, 340]);
  expect([mapBox.x, mapBox.width]).toEqual([56 + 303 + 340, 1440 - 56 - 303 - 340]);

  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await expect(sidebar(page)).toBeHidden();
  await expect(results).toHaveCount(0);
  await expect.poll(async () => (await map(page).boundingBox())!.width).toBe(1440 - 56);
  await expect(tab(page, "AOIs")).toHaveAttribute("aria-selected", "true"); // still open
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(results).toBeVisible();
  await runCards(page).click(); // choosing it again closes it
  await expect(results).toHaveCount(0);
  await tab(page, "AOIs").click();
  await expect(sidebar(page)).toBeHidden(); // only open AOIs have runs
});

test("a saved AOI has a card for each run, and each opens its own results beside the cards", async ({ page }) => {
  await standInResults(page, [
    summary("Broken", { status: "FAILED", error: "stand-in failure" }),
    summary("Newest", { target_date: "2025-03-01", target_scene_id: "S2C_45QVG_20250301_0_L2A", target_cloud_pct: 1.234 }),
    summary("Oldest", { created_at: "2026-11-29T09:05:00Z", baseline_date: null }),
  ], { Newest: 12.3, Oldest: -45.6 });
  await page.route("**/api/mining/jobs/*/artifacts/target_landcover.png", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  const results = resultsPanel(page);
  await expect(runsPanel(page)).toContainText("3 Mining activity analyses of this area.");
  await expect(results).toHaveCount(0); // nothing until one is chosen
  await expect(runCards(page)).toHaveText([
    "Target date: 1 Mar 2024Baseline: vs 1 Mar 2021Status: FailedStarted (UTC): 30 Nov 2026, 10:00",
    "Target date: 1 Mar 2025Baseline: vs 1 Mar 2021Satellite: Sentinel-2CStarted (UTC): 30 Nov 2026, 10:00",
    "Target date: 1 Mar 2024Baseline: No baselineStarted (UTC): 29 Nov 2026, 09:05", // no name or cloud cover, as the user asked
  ]);
  const pictures = () => runCards(page).locator("img").evaluateAll((all) => all.map((el) => el.getAttribute("src")));
  expect(await pictures()).toEqual(["Newest", "Oldest"].map((id) => `/api/mining/jobs/${id}/artifacts/target_landcover.png`)); // each has its own

  for (const [name, pit] of [["Newest", "+12.3"], ["Oldest", "45.6"]]) {
    await runCard(page, name).click(); // straight from one to the other
    await expect(results.getByRole("heading", { name, exact: true })).toBeVisible();
    await expect(kpi(page, "Pit area change")).toContainText(pit);
    await expect(runCards(page)).toHaveCount(3); // they stay
    await expect(runCards(page).and(page.locator('[aria-pressed="true"]'))).toHaveAttribute("data-run", name); // only this one
    await expect(page).toHaveURL(/\?aoi=area-1$/); // still the same AOI
    await expect(resultsHeading(page)).toBeFocused();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
  }
  await page.keyboard.press("Tab");
  await expect(results.getByRole("button", { name: "Export A4 (PDF)" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(closeResults(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(results).toHaveCount(0);
  await expect(runCard(page, "Oldest")).toBeFocused();

  await runCard(page, "Broken").click();
  await expect(results).toContainText("This analysis failed, so it has no results.");
  await expect(toasts(page).getByRole("alert")).toContainText("This analysis failed, so it has no results. stand-in failure");

  await runCard(page, "Newest").click();
  await results.getByRole("button", { name: "Show on map" }).click();
  await expect(page).toHaveURL(/\?job=Newest$/);
  await expect(kpi(page, "Pit area change")).toContainText("+12.3"); // its results stay open
  await expect(resultsHeading(page)).toBeFocused();
  await page.goBack();
  await expect(results).toHaveCount(0);
  await runCard(page, "Newest").click();
  await expect(results.getByRole("link", { name: /PDF Audit Dossier/ })).toHaveAttribute("href", /\/jobs\/Newest\//); // its own files
  await expect(page).toHaveURL(/\?aoi=area-1$/);
});

test("with a run on the map, choosing another changes the map and results together, and the cards stay put", async ({ page }) => {
  await standInResults(page, [summary("Newest"), summary("Oldest")], { Newest: 12.3, Oldest: -45.6 });
  await page.goto("/mining?job=Newest");
  await runCard(page, "Newest").click();
  await expect(kpi(page, "Pit area change")).toContainText("+12.3");
  await runCards(page).first().evaluate((el) => { el.dataset.original = "yes"; });
  // The next list never arrives, so the cards must come from this one.
  await page.route("**/api/mining/jobs/Oldest/same-area", () => {});
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/jobs/Oldest", async (route) => {
    await held;
    return route.fallback();
  });
  await runCard(page, "Oldest").click();
  await expect(page.getByText("Loading analysis…")).toBeVisible();
  await expect(kpi(page, "Pit area change")).toContainText("+12.3"); // still matches the map
  await expect(page).toHaveURL(/\?job=Newest$/);
  release();
  await expect(page).toHaveURL(/\?job=Oldest$/);
  await expect(kpi(page, "Pit area change")).toContainText("45.6");
  await expect(page.getByRole("heading", { level: 2, name: "Oldest" })).toBeVisible();
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("/jobs/Oldest/");
  await expect(runCards(page).and(page.locator('[aria-current="true"]'))).toHaveAttribute("data-run", "Oldest");
  await expect(runsPanel(page).locator('[data-original="yes"]')).toHaveCount(1); // the same cards
});

test("an area that hasn't been analysed says so, and errors never look like that", async ({ page }) => {
  await standInResults(page, [summary("Newest")], { Newest: 12.3 });
  let reply: "fail" | "empty" | "one" = "fail";
  await page.route("**/api/mining/explore/areas/area-1/analyses", (route) => (
    reply === "fail" ? route.fulfill({ status: 503, json: { detail: "stand-in problem" } })
      : route.fulfill({ json: reply === "one" ? [summary("Newest")] : [] })));
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await expect(toasts(page).getByRole("alert")).toContainText("This area's analyses couldn't be loaded. stand-in problem");
  await expect(runsPanel(page).getByTestId("load-failed")).toBeVisible();
  // It's only a toast: the bell's log doesn't keep it.
  await expect(page.getByRole("button", { name: "Notifications", exact: true })).toBeVisible();
  await expect(runsPanel(page)).not.toContainText("hasn't been analysed");
  reply = "empty";
  await runsPanel(page).getByRole("button", { name: "Try again" }).click();
  await expect(runsPanel(page)).toContainText("This exact area hasn't been analysed with Mining activity yet.");
  await expect(runButton(page)).toBeVisible();

  reply = "one";
  let broken = true;
  await page.route("**/api/mining/jobs/Newest", (route) => (
    broken ? route.fulfill({ status: 503, json: { detail: "stand-in problem" } }) : route.fallback()));
  await page.reload();
  await runCards(page).click();
  await expect(toasts(page).getByRole("alert")).toContainText("These results couldn't be loaded. stand-in problem");
  broken = false;
  await resultsPanel(page).getByRole("button", { name: "Try again" }).click();
  await expect(kpi(page, "Pit area change")).toContainText("+12.3");
});

test("each line of a card fits, even with the longest dates", async ({ page }) => {
  await standInResults(page, [
    summary("Long", { baseline_date: "2024-09-28", target_date: "2026-09-28", created_at: "2026-09-28T20:48:00Z", target_scene_id: "S2C_45QVG_20260928_0_L2A" }),
    summary("Broken", { status: "FAILED" }),
  ]);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/mining?aoi=area-1");
    await expect(runCards(page)).toHaveCount(2);
    const lines = await runCards(page).locator(".job-fact, .job-fact > span:last-child").evaluateAll((all) => all.map((el) => (
      { text: el.textContent, fits: el.scrollWidth <= el.clientWidth || getComputedStyle(el).display === "inline", height: el.getBoundingClientRect().height })));
    expect(lines.filter(({ fits, height }) => !fits || height > 16), `${width}px wide`).toEqual([]);
    const heights = await runCards(page).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    expect(new Set(heights).size, `${width}px wide`).toBe(1); // whatever their status
  }
});

test("runs and Explore's images use the same card", async ({ page }) => {
  await standInResults(page, [summary("Newest", { target_scene_id: "S2C_45QVG_20250301_0_L2A" })]);
  await page.route("**/api/mining/explore/search", (route) => route.fulfill({
    json: { images: [savedImage("NEW", "2026-11-25T05:00:00Z")], truncated: false, checked: 1 },
  }));
  /** The sizes, spacing and text of a card. Only the space for Explore's menu should be different. */
  const look = (cardButton: ReturnType<typeof runCards>) => cardButton.evaluate((el) => {
    const style = (selector: string, ...names: string[]) => {
      const found = selector ? el.querySelector(selector)! : el;
      return names.map((name) => `${selector} ${name}: ${getComputedStyle(found).getPropertyValue(name)}`);
    };
    const { width, height } = el.getBoundingClientRect();
    return [width, height, ...style("", "grid-template-columns", "column-gap", "padding", "border-radius", "border-top-width"),
      ...style(".job-thumb", "width", "height", "border-radius"), ...style(".job-text", "row-gap", "font-size", "line-height", "color"),
      ...style(".job-fact", "column-gap", "font-weight"), ...style(".job-fact svg", "width", "height", "color")];
  });
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  const run = await look(runCard(page, "Newest"));
  await tab(page, "Explore").click();
  const image = sidebar(page).locator(".image-item");
  await expect(image).toHaveCount(1);
  expect(await look(image)).toEqual(run);
});

test("the layer settings open from the results, like Explore's filters, and have every setting", async ({ page }) => {
  await openGevraRuns(page);
  await expect(resultsPanel(page).getByRole("button", { name: "Layers", exact: true })).toHaveCount(0); // the results are closed
  await runCards(page).click();
  const button = resultsPanel(page).getByRole("button", { name: "Layers", exact: true });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const card = layersCard(page);
  const [box, results] = [(await card.boundingBox())!, (await resultsPanel(page).boundingBox())!];
  expect(box.x).toBe(results.x + results.width + 8); // beside the results, like Explore's filters beside its sidebar
  expect(box.width).toBe(296);

  await expect(card.getByRole("combobox", { name: "Imagery" })).toHaveText("True-color RGB");
  await expect(card.getByText("B04 · B03 · B02")).toBeVisible();
  expect(await optionsIn(page, card.getByRole("combobox", { name: "Imagery" })))
    .toEqual(["True-color RGB", "False-color SWIR", "NDVI heatmap", "ML classification raster", "None (basemap only)"]);
  await choose(page, card.getByRole("combobox", { name: "Imagery" }), "ML classification raster");
  await expect(card.getByText("Land classification", { exact: true })).toBeVisible();
  const swatches = await card.locator(".legend-row .swatch").evaluateAll((all) => all.map((el) => el.getBoundingClientRect().width));
  expect(swatches.length).toBe(5);
  expect(swatches.every((width) => width === 10)).toBe(true); // every colour can be seen
  await expect.poll(() => layersOn(map(page))).toContain("image-target_landcover.png");
  await expect(card.getByRole("combobox", { name: "Date shown" })).toHaveText("Target");
  await choose(page, card.getByRole("combobox", { name: "Date shown" }), "Baseline");
  await expect.poll(() => layersOn(map(page))).toContain("image-baseline_landcover.png");
  await card.getByRole("slider", { name: "Opacity" }).focus();
  await page.keyboard.press("Home");
  await expect(card).toContainText("0%");
  await choose(page, card.getByRole("combobox", { name: "Imagery" }), "None (basemap only)");
  await expect(card.getByRole("slider", { name: "Opacity" })).toHaveAttribute("data-disabled");
  await expect(card.getByRole("checkbox", { name: "New stockpiles" })).toBeChecked();
  await overlay(page, "New stockpiles");
  await expect.poll(() => layersOn(map(page))).not.toContain("stockpiles-0");
  await overlay(page, "Low-confidence zones");
  await expect.poll(() => layersOn(map(page))).toContain("low-confidence-0");

  await card.getByRole("button", { name: "Reset layers" }).click();
  await expect(card.getByRole("combobox", { name: "Imagery" })).toHaveText("True-color RGB");
  await expect(card.getByRole("checkbox", { name: "New stockpiles" })).toBeChecked();
  await expect(card.getByRole("checkbox", { name: "Low-confidence zones" })).not.toBeChecked();
  await expect(card).toContainText("100%");

  await card.getByRole("button", { name: "Close layers" }).click();
  await expect(card).toHaveCount(0);
  await button.click();
  await closeResults(page).click(); // closing the results closes it too
  await expect(card).toHaveCount(0);
});

test("there are no layer settings for runs that aren't on the map, and old Layers links open them", async ({ page }) => {
  await standInResults(page, [summary("Newest"), summary("Broken", { status: "FAILED" })]);
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await runCard(page, "Newest").click();
  await expect(resultsHeading(page)).toBeVisible();
  await expect(resultsPanel(page).getByRole("button", { name: "Layers", exact: true })).toHaveCount(0); // a saved AOI's map
  await page.goto("/mining?job=Broken");
  await runCard(page, "Broken").click();
  await expect(resultsPanel(page)).toContainText("This analysis failed");
  await expect(resultsPanel(page).getByRole("button", { name: "Layers", exact: true })).toHaveCount(0);

  for (const width of [1440, 1180, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/mining?job=Newest&tool=layers");
    await expect(layersCard(page)).toBeVisible();
  }
});

test("messages on the map move beside the layer settings", async ({ page }) => {
  await openGevraRuns(page);
  await openLayers(page);
  const card = (await layersCard(page).boundingBox())!;
  await page.evaluate(() => document.querySelector(".aoi-view .aoi-messages")!.append(Object.assign(document.createElement("div"), { className: "probe", textContent: "probe" })));
  const message = (await page.locator(".aoi-view .aoi-messages .probe").boundingBox())!;
  expect(message.x).toBeGreaterThanOrEqual(card.x + card.width);
});

test("a running analysis's card and results update when it finishes", async ({ page }) => {
  const job = summary("Live", { status: "RUNNING" });
  await standInResults(page, [job]);
  const demo = await (await page.request.get("/api/mining/demo")).json();
  await page.route("**/api/mining/jobs/Live", (route) => route.fulfill({
    json: { ...demo, ...job, result: job.status === "SUCCESS" ? demo.result : null },
  }));
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await expect(runCards(page)).toContainText("In progress");
  await runCards(page).click();
  await expect(resultsPanel(page)).toContainText("The results will appear here when the analysis finishes.");
  job.status = "SUCCESS";
  await expect(kpi(page, "Pit area change")).toContainText("86.0");
  await expect(runCards(page)).not.toContainText("In progress");
});

test("slow replies never show one run's or AOI's results as another's", async ({ page }) => {
  await standInResults(page, [summary("Slow"), summary("Quick")], { Slow: 99.9, Quick: 12.3 });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/jobs/Slow", async (route) => {
    await held;
    return route.fallback();
  });
  await page.locator(".aoi-open", { hasText: "North pit" }).click();
  await runCard(page, "Quick").click();
  await expect(kpi(page, "Pit area change")).toContainText("+12.3");
  await runCard(page, "Slow").click();
  await expect(resultsPanel(page)).toContainText("Loading results…");
  await expect(resultsPanel(page).locator(".kpi")).toHaveCount(0); // not Quick's
  await runCard(page, "Quick").click();
  await expect(kpi(page, "Pit area change")).toContainText("+12.3");
  release();
  await page.waitForTimeout(800);
  await expect(kpi(page, "Pit area change")).toContainText("+12.3");

  let releaseList = () => {};
  const heldList = new Promise<void>((resolve) => { releaseList = resolve; });
  await page.route("**/api/mining/explore/areas/area-1/analyses", async (route) => {
    await heldList;
    return route.fulfill({ json: [summary("Quick")] });
  });
  await page.reload();
  await expect(runsPanel(page)).toContainText("Loading analyses…");
  await page.route("**/api/mining/jobs/Failed", (route) => route.fulfill({ json: {
    ...newJob(), id: "Failed", site_name: "Failed", status: "FAILED", error: "stand-in failure",
  } }));
  await tab(page, "AOIs").click();
  await page.locator(".aoi-open", { hasText: "Failed" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Failed" })).toBeVisible();
  releaseList();
  await page.waitForTimeout(800);
  await expect(runCards(page)).toHaveCount(0); // not North pit's
});

test("the results share their space with the tool panel, unless there's room for both", async ({ page }) => {
  await openGevraRuns(page);
  await expect(panel(page)).toBeVisible();
  await runCards(page).click();
  await expect(resultsPanel(page)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\?job=[^&]+$/);
  await openTool(page, "Overview");
  await expect(resultsPanel(page)).toHaveCount(0);

  await page.setViewportSize({ width: 1800, height: 900 });
  await loadGevra(page);
  await expect(resultsPanel(page)).toBeVisible(); // it opens with the page
  await expect(resultsHeading(page)).not.toBeFocused(); // but doesn't take focus
  await openTool(page, "Overview");
  await expect(resultsPanel(page)).toBeVisible();
  await page.waitForTimeout(1500);
  const [image, left, right] = [(await boxOnMap(map(page), "image-target_rgb.png"))!, (await map(page).boundingBox())!, (await panel(page).boundingBox())!];
  expect(image.x).toBeGreaterThan(left.x); // all of the AOI is between them
  expect(image.x + image.width).toBeLessThan(right.x);
});

test("opening the results keeps the whole AOI in view, or the user's zoom", async ({ page }) => {
  await openGevraRuns(page);
  await page.waitForTimeout(1500);
  const box = async () => (await boxOnMap(map(page), "image-target_rgb.png"))!;
  const inView = async () => {
    const [image, frame] = [await box(), (await map(page).boundingBox())!];
    return image.x >= frame.x && image.x + image.width <= frame.x + frame.width && image.y >= frame.y && image.y + image.height <= frame.y + frame.height;
  };
  expect(await inView()).toBe(true);
  await runCards(page).click();
  await page.waitForTimeout(1000);
  expect(await inView()).toBe(true);
  await closeResults(page).click();
  await page.waitForTimeout(1000);
  expect(await inView()).toBe(true);

  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.waitForTimeout(600);
  }
  const { width } = await box();
  await runCards(page).click();
  await page.waitForTimeout(1000);
  expect(Math.abs((await box()).width - width)).toBeLessThan(2);
});

test("on smaller screens, the results replace the cards or go below them", async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 800 });
  await openGevraRuns(page);
  await expect(runsPanel(page)).toBeHidden();
  await page.getByRole("button", { name: "Show sidebar" }).click();
  await expect(runCards(page)).toBeVisible();

  await page.setViewportSize({ width: 1000, height: 800 });
  await runCards(page).click();
  await expect(resultsPanel(page)).toBeVisible();
  await expect(runCards(page)).toBeHidden();
  expect((await resultsPanel(page).boundingBox())!.x).toBe(56);
  expect((await map(page).boundingBox())!.width).toBe(1000 - 56 - 340);
  await closeResults(page).click();
  await expect(runCards(page)).toBeFocused();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(resultsPanel(page)).toBeVisible();
  const [tools, cards, results] = [(await panel(page).boundingBox())!, (await runsPanel(page).boundingBox())!, (await resultsPanel(page).boundingBox())!];
  expect(cards.y).toBeGreaterThanOrEqual(tools.y + tools.height);
  expect(results.y).toBeGreaterThanOrEqual(cards.y + cards.height);
  expect(await overflowsSideways(page)).toBe(false);
  await runCards(page).click(); // closes them
  await runCards(page).click();
  await expect(resultsHeading(page)).toBeInViewport(); // it scrolls down to them
});

test("a saved AOI uses its cropped images on the map, in Scenes, on the timeline and for downloads", async ({ page }) => {
  await standInAois(page);
  const asked: { geometry?: unknown }[] = [];
  const full: string[] = [];
  const [newest, oldest] = ["a".repeat(32), "b".repeat(32)];
  page.on("request", (request) => { if (request.url().includes("planetarycomputer")) full.push(request.url()); });
  await page.route("**/api/mining/explore/crops/*", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/mining/explore/images", (route) => {
    asked.push(route.request().postDataJSON());
    return route.fulfill({ json: { missing: [], images: [
      { ...savedImage("NEW", "2026-11-25T05:00:00Z"), crop: newest }, { ...savedImage("OLD", "2026-01-05T05:00:00Z"), crop: oldest },
    ] } });
  });
  await page.goto("/mining?aoi=area-1");
  const scenes = panel(page).locator(".scene-row");
  await expect(scenes).toHaveCount(2);
  expect(asked[0].geometry).toEqual(AREA);
  await expect(scenes.nth(0).locator("img")).toHaveAttribute("src", `/api/mining/explore/crops/${newest}`);
  await expect(scenes.nth(0).locator("img")).toHaveCSS("object-fit", "cover"); // it fills its box, like every other picture (the user's choice)
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain(newest);
  await expect(map(page).getByText("Stand-in credit")).toBeVisible();
  expect(await layersOn(map(page))).not.toContain("explore-footprint-0");
  await page.waitForTimeout(800);
  const [crop, area] = [(await boxOnMap(map(page), "explore-image"))!, (await boxOnMap(map(page), "explore-aoi"))!];
  for (const side of ["x", "y", "width", "height"] as const) expect(crop[side]).toBeCloseTo(area[side], 1);

  const download = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "Download image shown" }).click();
  expect((await download).suggestedFilename()).toBe("NEW_cropped.png");

  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("25 Nov 2026");
  await slider(page).press("Home");
  await expect(heading(page)).toHaveText("5 Jan 2026");
  await expect.poll(() => visibleImages(page)).toEqual(["explore-image-sentinel-2/OLD"]);
  expect((await imagesOn(map(page))).filter((url) => url.includes("item="))).toEqual([]);
  expect(full).toEqual([]); // full images are never loaded
});

test("a saved AOI still opens if its images can't be loaded, and can be tried again", async ({ page }) => {
  await standInAois(page);
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ status: 502, json: { detail: "stand-in image error" } }));
  await page.goto("/mining?aoi=area-1&tool=report"); // saved AOIs have no report
  await expect(page).toHaveURL(/tool=scenes$/);
  await expect(toasts(page).getByRole("alert")).toContainText("This AOI's images couldn't be loaded. stand-in image error");
  await page.unroute("**/api/mining/explore/images");
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [savedImage("NEW", "2026-11-25T05:00:00Z")], missing: [] } }));
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(panel(page).locator(".scene-row")).toHaveCount(1);
  await page.goto("/mining?aoi=unknown");
  await expect(page.getByText("This saved AOI doesn't exist.")).toBeVisible();
});

// ---------------------------------------------------------------- the timeline

const timeline = (page: Page) => page.getByRole("region", { name: "Timeline" });
const slider = (page: Page) => timeline(page).getByRole("slider", { name: "Image date" });
const heading = (page: Page) => timeline(page).getByRole("heading", { level: 3 });
/** The images that can be seen. The timeline keeps others loaded but transparent. */
const visibleImages = (page: Page) => map(page).evaluate((el) => {
  const view = (el as HTMLElement & { maplibre?: MapLibreMap }).maplibre!;
  return view.getStyle().layers.map(({ id }) => id)
    .filter((id) => /^(image|explore-image)-/.test(id) && !id.endsWith("-credit") && view.getPaintProperty(id, "raster-opacity") !== 0);
});

/** Opens the saved AOI's timeline, starting from its newest image. */
async function savedTimeline(page: Page) {
  await standInAois(page);
  await page.goto("/mining?aoi=area-1");
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await toolButton(page, "Compare").click();
  await expect(page.getByRole("menuitemradio")).toHaveText(["Single", "Timeline"]); // there's no baseline to swipe to
  await page.getByRole("menuitemradio", { name: "Timeline" }).click();
  await expect(heading(page)).toHaveText("25 Nov 2026");
}

test("an analysis's timeline moves between its dates, and only shows later findings on the later image", async ({ page }) => {
  await loadGevra(page);
  await expect.poll(() => layersOn(map(page))).toContain("stockpiles-0");
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("29 Feb 2024");
  await expect(timeline(page)).toContainText("Target · Sentinel-2B · 0.00% cloud");
  await expect(timeline(page)).toContainText("1,095 days after the first image");
  await expect(page.locator(".map-caption")).toHaveCount(0);
  await expect.poll(() => visibleImages(page)).toEqual(["image-target_rgb.png"]);
  await page.waitForTimeout(900); // the AOI moves above the timeline
  const image = (await boxOnMap(map(page), "image-target_rgb.png"))!;
  expect(image.y + image.height).toBeLessThan((await timeline(page).boundingBox())!.y);

  await timeline(page).getByRole("button", { name: /^01/ }).click();
  await expect(heading(page)).toHaveText("1 Mar 2021");
  await expect(timeline(page).getByRole("status")).toHaveText("First image");
  await expect.poll(() => visibleImages(page)).toEqual(["image-baseline_rgb.png"]);
  await expect.poll(() => layersOn(map(page))).not.toContain("stockpiles-0"); // they weren't there in 2021
  expect(await layersOn(map(page))).toContain("job-aoi-0");
  await expect(panel(page).locator('.scene-row[data-shown="true"]')).toContainText("Baseline");

  await panel(page).getByRole("button", { name: /^Show target image/ }).click(); // Scenes moves the timeline too
  await expect(heading(page)).toHaveText("29 Feb 2024");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", "29 Feb 2024, image 2 of 2");
  await expect.poll(() => layersOn(map(page))).toContain("stockpiles-0");

  await toolButton(page, "Compare").click();
  await page.getByRole("menuitemradio", { name: "Timeline" }).click(); // choosing it again changes nothing
  await expect(heading(page)).toHaveText("29 Feb 2024");
  await openLayers(page);
  await expect(layersCard(page).getByRole("combobox", { name: "Comparison" })).toHaveText("Timeline");
  await choose(page, layersCard(page).getByRole("combobox", { name: "Imagery" }), "NDVI heatmap");
  await expect.poll(() => visibleImages(page)).toEqual(["image-target_ndvi.png"]);
  await slider(page).press("Home");
  await expect.poll(() => visibleImages(page)).toEqual(["image-baseline_ndvi.png"]);
  await expect(heading(page)).toHaveText("1 Mar 2021");

  await compare(page, "Single");
  await expect(timeline(page)).toHaveCount(0);
  await compare(page, "Timeline");
  await tab(page, "AOIs").click();
  await expect(timeline(page)).toHaveCount(0);
  await rows(page).filter({ hasText: "compose check" }).getByRole("button").first().click();
  await expect(panel(page).locator(".scene-row").first()).toBeVisible();
  await expect(timeline(page)).toHaveCount(0); // another AOI starts with a single image
});

test("the timeline previews dates, and can be clicked, dragged or used with a keyboard", async ({ page }) => {
  await loadGevra(page);
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("29 Feb 2024");
  const track = (await timeline(page).locator(".timeline-track").boundingBox())!;
  const at = (x: number) => [track.x + track.width * x, track.y + track.height / 2] as const;
  const handle = async () => {
    const box = (await timeline(page).locator(".timeline-handle").boundingBox())!;
    return (box.x + box.width / 2 - track.x) / track.width;
  };
  await page.mouse.move(...at(0.2));
  await expect(timeline(page).locator(".timeline-preview")).toHaveText("1 Mar 2021 · 01");
  await expect(heading(page)).toHaveText("29 Feb 2024"); // previewing doesn't change the image
  await page.mouse.click(...at(0.2));
  await expect(heading(page)).toHaveText("1 Mar 2021");
  expect(await handle()).toBeCloseTo(0.2, 1);
  await page.mouse.down();
  await page.mouse.move(...at(0.8), { steps: 10 });
  await page.mouse.up();
  await expect(heading(page)).toHaveText("29 Feb 2024");
  expect(await handle()).toBeCloseTo(0.8, 1);
  await page.mouse.move(track.x, track.y - 300);
  await expect(timeline(page).locator(".timeline-preview")).toHaveCount(0);

  await slider(page).focus();
  for (const [key, date] of [["ArrowLeft", "1 Mar 2021"], ["ArrowLeft", "1 Mar 2021"], ["ArrowRight", "29 Feb 2024"], ["ArrowRight", "29 Feb 2024"], ["Home", "1 Mar 2021"], ["End", "29 Feb 2024"]]) {
    await page.keyboard.press(key);
    await expect(heading(page), key).toHaveText(date);
  }
});

test("Play goes through the images, stops at the end, and can be paused and played again", async ({ page }) => {
  await savedTimeline(page);
  const play = timeline(page).getByRole("button", { name: "Play" });
  const pause = timeline(page).getByRole("button", { name: "Pause" });
  await timeline(page).getByRole("button", { name: /^01/ }).click();
  await expect(heading(page)).toHaveText("5 Jan 2026");
  await play.click();
  await expect(heading(page)).toHaveText("25 Nov 2026");
  await expect(timeline(page)).toContainText("324 days after the first image");
  await expect(play).toBeVisible(); // stopped by itself
  await play.click(); // starts again from the first image
  await expect(heading(page)).toHaveText("5 Jan 2026");
  await pause.click();
  const left = await timeline(page).locator(".timeline-handle").evaluate((el) => (el as HTMLElement).style.left);
  await page.waitForTimeout(500);
  expect(await timeline(page).locator(".timeline-handle").evaluate((el) => (el as HTMLElement).style.left)).toBe(left);
  await play.click();
  await slider(page).press("End"); // choosing an image pauses
  await expect(play).toBeVisible();
});

test("the date and image only change once the next image has loaded, and Play waits for it", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await standInAois(page);
  await page.route(/tiles.*item=OLD/, async (route) => {
    await held;
    await route.fulfill({ body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" } }).catch(() => undefined);
  });
  await page.goto("/mining?aoi=area-1");
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("25 Nov 2026");
  await slider(page).press("Home");
  await expect(timeline(page).getByRole("status")).toContainText("Loading 5 Jan 2026…");
  await timeline(page).getByRole("button", { name: "Play" }).click();
  await page.waitForTimeout(2500); // longer than Play spends on an image
  await expect(timeline(page).getByRole("status")).toContainText("Loading 5 Jan 2026…");
  await expect(heading(page)).toHaveText("25 Nov 2026");
  expect(await visibleImages(page)).toEqual(["explore-image-sentinel-2/NEW"]);
  await expect(panel(page).locator('.scene-row[data-shown="true"]')).toContainText("25 Nov 2026");
  release();
  await expect(heading(page)).toHaveText("5 Jan 2026");
  await expect.poll(() => visibleImages(page)).toEqual(["explore-image-sentinel-2/OLD"]);
  await expect(heading(page)).toHaveText("25 Nov 2026"); // and Play carries on
});

test("a broken image doesn't stop the timeline", async ({ page }) => {
  await standInAois(page);
  await page.route(/tiles.*item=OLD/, (route) => route.fulfill({ status: 500 }));
  await page.goto("/mining?aoi=area-1");
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("25 Nov 2026");
  await slider(page).press("Home");
  await expect(heading(page)).toHaveText("5 Jan 2026");
});

test("a timeline with many images shows its first and last dates", async ({ page }) => {
  await standInAois(page);
  const many = Array.from({ length: 30 }, (_, i) => savedImage(`IMAGE-${i}`, `2026-11-${String(30 - i).padStart(2, "0")}T05:00:00Z`));
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: many, missing: [] } }));
  await page.goto("/mining?aoi=area-1");
  await expect(panel(page).locator(".scene-row")).toHaveCount(30);
  await compare(page, "Timeline");
  await expect(timeline(page).locator(".timeline-bars span")).toHaveCount(30);
  await expect(timeline(page).locator(".timeline-ends span")).toHaveText(["1 Nov 2026", "30 Nov 2026"]);
  await expect(timeline(page).locator(".timeline-foot")).toContainText("30 / 30");
  const loaded = (await imagesOn(map(page))).filter((url) => url.includes("item=IMAGE"));
  expect(loaded.length).toBeLessThanOrEqual(3); // only the ones nearby
});

test("with reduced motion, the timeline's handle moves in steps", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await loadGevra(page);
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("29 Feb 2024");
  await slider(page).press("Home");
  await timeline(page).getByRole("button", { name: "Play" }).click();
  const places = new Set<string>();
  while (await timeline(page).getByRole("button", { name: "Pause" }).count()) {
    places.add(await timeline(page).locator(".timeline-handle").evaluate((el) => (el as HTMLElement).style.left));
    await page.waitForTimeout(80);
  }
  expect([...places]).toEqual(["25%", "75%"]);
});

test("on a phone, the timeline is below the map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await loadGevra(page);
  await compare(page, "Timeline");
  await expect(heading(page)).toHaveText("29 Feb 2024");
  const frame = (await map(page).boundingBox())!;
  expect((await timeline(page).boundingBox())!.y).toBeGreaterThanOrEqual(frame.y + frame.height - 1);
  expect(await overflowsSideways(page)).toBe(false);
});

test("an AOI's link can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await standInAois(page);
  await page.getByRole("button", { name: "More for Clear" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Open", "Copy link", "Delete…"]); // an analysis can't be edited
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByText("Link copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/mining\?job=Clear&tool=scenes$/);
});

test("notifications are toasts, and are kept in a log opened from the icon strip", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await standInAois(page);
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName("Notifications");
  await page.getByRole("button", { name: "More for Clear" }).click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  const toast = toasts(page).getByRole("status");
  await expect(toast).toHaveText("Link copied.");
  await expect(bell).toHaveAccessibleName("Notifications, 1 new");
  await expect(toast).toHaveCount(0, { timeout: 8000 }); // it closes by itself

  await bell.click();
  const log = page.getByRole("dialog", { name: "Notifications" });
  await expect(log.getByRole("listitem")).toHaveCount(1);
  await expect(log.getByRole("listitem")).toContainText("Link copied.");
  await page.keyboard.press("Escape");
  await expect(bell).toBeFocused();
  await expect(bell).toHaveAccessibleName("Notifications"); // opening it counted it as seen
  await page.reload(); // the log is kept
  await bell.click();
  await expect(log.getByRole("listitem")).toContainText("Link copied.");
  await log.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect(log).toContainText("No notifications.");
  await log.getByRole("button", { name: "Close notifications" }).click();
  await expect(bell).toBeFocused();
});

test("a saved AOI can be renamed from the table or its sidebar, and an analysis can't", async ({ page }) => {
  await standInAois(page);
  const renames: { id: string; name: string }[] = [];
  let fail = true;
  const current = () => ({ ...savedNorthPit(), name: renames.at(-1)?.name ?? "North pit" });
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [current()] })); // the list has the new name
  await page.route("**/api/mining/explore/areas/*", (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    if (fail) return route.fulfill({ status: 503, json: { detail: "stand-in failure" } });
    const { name } = route.request().postDataJSON();
    renames.push({ id: route.request().url().split("/").at(-1)!, name });
    return route.fulfill({ json: current() });
  });
  await page.getByRole("button", { name: "More for Clear" }).click();
  await expect(page.getByRole("menuitem", { name: "Rename…" })).toHaveCount(0); // sealed evidence includes the name
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "More for North pit" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Open", "Rename…", "Edit in Explore", "Copy link", "Delete…"]);
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rename AOI" });
  const name = dialog.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("North pit");
  await name.fill("   ");
  await expect(dialog.getByRole("button", { name: "Rename" })).toBeDisabled();
  await name.fill("  South pit ");
  await name.press("Enter");
  await expect(toasts(page).getByRole("alert")).toContainText("stand-in failure");
  await expect(dialog).toBeVisible(); // it stays open, so it can be tried again
  fail = false;
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog).toBeHidden();
  expect(renames).toEqual([{ id: "area-1", name: "South pit" }]);
  await expect(page.getByText("Renamed to “South pit”.")).toBeVisible();
  expect(await listed(page)).toContain("South pit");

  await page.locator(".aoi-open", { hasText: "South pit" }).click();
  await expect(runsPanel(page).getByRole("heading", { level: 2, name: "South pit" })).toBeVisible();
  await runsPanel(page).getByRole("button", { name: "More for South pit" }).click();
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await name.fill("East pit");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(runsPanel(page).getByRole("heading", { level: 2, name: "East pit" })).toBeVisible();
  expect(renames.at(-1)).toEqual({ id: "area-1", name: "East pit" });
});

// ---------------------------------------------------------------- uploads, shortcuts and map buttons

const square = (lon = 82.5, lat = 22.3, size = 0.04) =>
  [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];
const polygon = (ring: unknown = square()) => ({ type: "Polygon", coordinates: [ring] });
const feature = (geometry: unknown) => ({ type: "Feature", properties: {}, geometry });

const uploadFile = (page: Page, content: string, name = "area.geojson") =>
  page.getByTestId("aoi-file").setInputFiles({ name, mimeType: "application/geo+json", buffer: Buffer.from(content) });

test("Upload AOI opens the area in Explore, and starts nothing", async ({ page }) => {
  const jobs: unknown[] = [];
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    jobs.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: "stand-in reply" } });
  });
  const searches = await standInExplore(page);
  await page.goto("/mining");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload AOI" }).click();
  const withHeight = square().map((point) => [...point, 250]);
  await (await chooser).setFiles({
    name: "area.geojson", mimeType: "application/geo+json",
    buffer: Buffer.from(JSON.stringify({ type: "FeatureCollection", features: [feature(polygon(withHeight))] })),
  });
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(exploreSize(page)).toHaveText(/^18\.\d+ km²$/);
  await expect.poll(() => searches.at(-1)?.geometry).toEqual(polygon());
  await page.waitForTimeout(800); // let the zoom finish
  const frame = (await map(page).boundingBox())!;
  const area = (await boxOnMap(map(page), "explore-aoi"))!;
  expect(area.width).toBeGreaterThan(100); // the map moved to it
  expect(area.x).toBeGreaterThan(frame.x);
  expect(area.x + area.width).toBeLessThan(frame.x + frame.width);

  await uploadFile(page, JSON.stringify(feature({ type: "MultiPolygon", coordinates: [[square(82.6, 22.4, 0.02)]] })));
  await expect(exploreSize(page)).toHaveText(/^4\.\d+ km²$/);
  expect(jobs).toEqual([]);
});

test("Draw AOI and Upload AOI never replace an unsaved AOI, and Draw AOI starts a new one after it's discarded", async ({ page }) => {
  await standInExplore(page);
  await page.goto("/mining");
  await expect(rows(page).first()).toBeVisible();
  const rectangle = sidebar(page).getByRole("button", { name: "Rectangle", exact: true });
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect(rectangle).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await drawRectangle(page, map(page), [0.5, 0.4], [0.6, 0.55]);
  const size = (await exploreSize(page).textContent())!;

  let choosers = 0;
  page.on("filechooser", () => { choosers += 1; });
  for (const name of ["Draw AOI", "Upload AOI"]) {
    await tab(page, "AOIs").click();
    await page.getByRole("button", { name }).click();
    await expect(toasts(page).getByText("This AOI isn't saved. Save or discard it before creating another."), name).toBeVisible();
    await expect(exploreSize(page), name).toHaveText(size);
    await toasts(page).getByRole("button", { name: "Close" }).click();
  }
  expect(choosers).toBe(0);

  await sidebar(page).getByRole("button", { name: "Discard" }).click();
  await tab(page, "AOIs").click();
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await expect(rectangle).toHaveAttribute("aria-pressed", "true");
});

test("Draw AOI starts a new AOI if the one in Explore is saved", async ({ page }) => {
  await standInAois(page);
  await page.getByRole("button", { name: "More for North pit" }).click();
  await page.getByRole("menuitem", { name: "Edit in Explore" }).click();
  await expect(sidebar(page).getByRole("radio", { name: "Selected (2)" })).toBeChecked();
  await tab(page, "AOIs").click();
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await expect(sidebar(page).getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(exploreSize(page)).toHaveCount(0);
  await expect(toasts(page).getByText("This AOI isn't saved")).toHaveCount(0);
  await tab(page, "AOIs").click();
  await expect(rows(page).filter({ hasText: "North pit" })).toBeVisible(); // it's still saved
});

test("files that can't be used are explained, and the current area is kept", async ({ page }) => {
  await standInExplore(page);
  await page.goto("/mining");
  await uploadFile(page, "hello", "first.json");
  await expect(toasts(page).getByRole("alert")).toContainText("first.json can't be used because it is not valid JSON");
  await expect(tab(page, "AOIs")).toHaveAttribute("aria-selected", "true"); // nothing to show in Explore
  await uploadFile(page, JSON.stringify(polygon()));
  await expect(exploreSize(page)).toHaveText(/^18\.\d+ km²$/);
  await expect(sidebar(page).getByText("first.json")).toHaveCount(0);
  const size = (await exploreSize(page).textContent())!;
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
    await expect(toasts(page).getByRole("alert").filter({ hasText: `${name}.json can't be used because ${reason}` }), name).toBeVisible();
    await expect(exploreSize(page), name).toHaveText(size);
  }
  await uploadFile(page, JSON.stringify(polygon(square(82, 22, 1))), "big.json");
  await expect(toasts(page).getByText("big.json")).toHaveCount(0);
  await expect(exploreSize(page)).not.toHaveText(size); // Explore has no size limit
});

test("the map buttons work and never draw on the map", async ({ page }) => {
  await loadGevra(page);
  await compare(page);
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
  await openLayers(page);
  await expect(layersCard(page).getByRole("combobox", { name: "Basemap" })).toHaveText("Satellite (Esri)"); // the same setting

  await standInExplore(page);
  await tab(page, "Explore").click();
  const rectangle = sidebar(page).getByRole("button", { name: "Rectangle", exact: true });
  await rectangle.click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(rectangle).toHaveAttribute("aria-pressed", "true"); // still waiting for a first corner
  await expect(exploreSize(page)).toHaveCount(0);

  const box = (await map(page).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5); // clear of the filters
  await expect(page.getByTestId("coordinates")).toHaveText(/^22\.\d{5}°N, 82\.\d{5}°E$/);
});

test("with nothing open, there is no area to zoom to", async ({ page }) => {
  await standInExplore(page);
  await page.goto("/mining");
  await tab(page, "Explore").click();
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Zoom to area" })).toBeDisabled();
});

test("the baseline side hides the target image, and both sides stay aligned", async ({ page }) => {
  await loadGevra(page);
  await compare(page);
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
  await compare(page);
  await openLayers(page);
  await overlay(page, "ML land classification polygons");
  await layersCard(page).getByRole("button", { name: "Close layers" }).click(); // it covers the left of the map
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

