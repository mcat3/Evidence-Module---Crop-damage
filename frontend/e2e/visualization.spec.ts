import type { Page } from "@playwright/test";

import { expect, imagesOn, layersOn, overflowsSideways, test, toasts } from "./helpers";

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const AREA = { type: "Polygon", coordinates: [[[86.4, 23.7], [86.5, 23.7], [86.5, 23.8], [86.4, 23.8], [86.4, 23.7]]] };
const IMAGES = "https://planetarycomputer.microsoft.com/api/data/v1/item";

const index = (id: string, title: string, low: number, high: number, about = "Stand-in description.") => ({
  id, name: id.toUpperCase(), title, about, formula: "(B08 - B04) / (B08 + B04)", bands: ["B04", "B08"], low, high,
  colours: ["#b3262a", "#efefef", "#1757ac"],
});
const LIST = {
  version: "abc", preview_columns: 2,
  indices: [index("ioi", "Iron Oxide Index", 0.8, 2.2), index("ndvi", "Normalized Difference Vegetation Index", 0, 0.9),
    index("ndmi", "Normalized Difference Moisture Index", -0.5, 0.5, "Water in plants.")],
};

const image = (id: string, date: string, satellite = "sentinel-2") => ({
  id, satellite, collection: satellite, platform: satellite, date, cloud: 1, geometry: AREA, gsd: 10, bands: 12,
  sun_azimuth: null, sun_elevation: null, off_nadir: null, max_zoom: 14, credit: "Stand-in credit", crop: id[0].toLowerCase().repeat(32),
  thumbnail: `${IMAGES}/preview.jpg?item=${id}`, export: `${IMAGES}/preview.jpg?item=${id}`, tiles: `${IMAGES}/tiles/{z}/{x}/{y}?item=${id}`,
});

const map = (page: Page) => page.locator(".tp-map.maplibregl-map");
const baseline = (page: Page) => page.locator(".tp-baseline");
const panel = (page: Page) => page.locator(".aoi-panel:visible");
const legend = (page: Page) => page.getByRole("region", { name: "Index on the map" });
const rows = (page: Page) => panel(page).getByRole("list", { name: "Indices" }).locator(".index-row");
const choose = (page: Page, name: string) => panel(page).getByRole("button", { name: new RegExp(`^${name}, `) }).click();
const toolButton = (page: Page, name: string) =>
  page.getByRole("group", { name: "AOI tools" }).getByRole("button", { name, exact: true });
/** The index images on a map, without "/api/mining/visualize/". */
const indexImages = async (on: ReturnType<typeof map>) =>
  (await imagesOn(on)).filter((url) => url.includes("/visualize/")).map((url) => url.split("/visualize/")[1]);

/** Answers everything that would read bands, and returns the addresses asked for. */
async function standIn(page: Page, { geometry = AREA as object, images = [image("NEW", "2026-11-25T05:00:00Z"), image("OLD", "2026-01-05T05:00:00Z")] } = {}) {
  const asked: string[] = [];
  await page.route("https://planetarycomputer.microsoft.com/**", (route) => route.fulfill({
    body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/api/mining/explore/crops/*", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images, missing: [] } }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({
    json: [{
      id: "area-1", name: "North pit", geometry, satellite: "sentinel-2", start_date: "2025-11-30", end_date: "2026-11-30",
      max_cloud: 100, frequency: "all", frequency_days: null, created_at: "2026-11-29T08:00:00Z", updated_at: "2026-11-30T08:00:00Z",
      images: images.map(({ id, satellite }) => ({ id, satellite })),
    }],
  }));
  await page.route("**/api/mining/visualize/**", (route) => {
    const path = new URL(route.request().url()).pathname.split("/visualize/")[1];
    asked.push(path);
    return path === "indices" ? route.fulfill({ json: LIST }) : route.fulfill({ body: PIXEL, contentType: "image/png" });
  });
  return asked;
}

const openSaved = async (page: Page) => {
  await page.goto("/mining?aoi=area-1&tool=visualization");
  await expect(panel(page).getByRole("heading", { level: 3, name: "Visualization" })).toBeVisible();
};

async function openGevra(page: Page) {
  await page.goto("/mining?demo=1&tool=visualization");
  await expect(page.getByRole("heading", { level: 2, name: /Gevra/ })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
}

async function compare(page: Page, mode: string) {
  await toolButton(page, "Compare").click();
  await page.getByRole("menuitemradio", { name: mode }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

test("nothing is calculated until Visualization is opened, and then only the previews are", async ({ page }) => {
  const asked = await standIn(page);
  await page.goto("/mining?aoi=area-1");
  await expect(panel(page).locator(".scene-row")).toHaveCount(2);
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await expect(toolButton(page, "Visualization").locator("svg[data-icon]")).toBeVisible();
  await toolButton(page, "Visualization").click();
  await expect(page).toHaveURL(/tool=visualization$/);
  await expect(rows(page)).toHaveCount(3);
  await expect.poll(() => asked).toContain("areas/area-1/NEW/previews");
  expect(new Set(asked)).toEqual(new Set(["indices", "areas/area-1/NEW/previews"]));
  const places = await rows(page).locator(".index-preview").evaluateAll((all) => all.map((el) => (el as HTMLElement).style.backgroundPosition));
  expect(places).toEqual(["0% 0%", "100% 0%", "0% 100%"]);
});

test("indices can be searched by name, title or description, and explained", async ({ page }) => {
  await standIn(page);
  await openSaved(page);
  const search = panel(page).getByRole("searchbox", { name: "Search indices" });
  for (const [text, found] of [["ndvi", ["NDVI"]], [" IRON ", ["IOI"]], ["water in", ["NDMI"]], ["normalized", ["NDVI", "NDMI"]]] as const) {
    await search.fill(text);
    await expect(rows(page).locator(".job-fact:first-child > span:last-child")).toHaveText([...found]); // the name is the first row
  }
  expect(await rows(page).first().locator(".index-preview").evaluate((el) => (el as HTMLElement).style.backgroundPosition)).toBe("100% 0%"); // still its own picture
  await search.fill("nothing");
  await expect(panel(page)).toContainText("No indices match your search.");
  await search.fill("");
  await panel(page).getByRole("button", { name: "About NDVI" }).click();
  const about = page.getByRole("dialog", { name: "About NDVI" });
  await expect(about).toContainText("(B08 - B04) / (B08 + B04)");
  await expect(about).toContainText("B04, B08");
  await expect(legend(page)).toHaveCount(0); // reading about an index doesn't show it
});

test("a saved AOI shows an index with its scale, follows the chosen image, and can be downloaded and removed", async ({ page }) => {
  await standIn(page);
  await openSaved(page);
  await choose(page, "NDMI");
  await expect(legend(page)).toContainText("-0.5 or less00.5 or more");
  await expect.poll(() => indexImages(map(page))).toEqual(["areas/area-1/NEW/ndmi?v=abc-2026-11-30T08%3A00%3A00Z"]);
  await expect(map(page).getByText("Stand-in credit")).toBeVisible();
  await choose(page, "NDVI");
  await expect(legend(page)).toContainText("0 or less0.9 or more"); // zero isn't in the middle
  await expect.poll(async () => (await indexImages(map(page))).join()).toContain("NEW/ndvi");

  const download = page.waitForEvent("download");
  await panel(page).getByRole("button", { name: "Download image shown" }).click();
  expect((await download).suggestedFilename()).toBe("NEW_ndvi.png");

  await toolButton(page, "Scenes").click();
  await panel(page).getByRole("button", { name: "Show 5 Jan 2026" }).click();
  await expect.poll(async () => (await indexImages(map(page))).join()).toContain("OLD/ndvi");
  await panel(page).getByRole("button", { name: "Close panel" }).click();
  await expect(legend(page)).toBeVisible(); // the scale stays with the image
  await legend(page).getByRole("button", { name: "Remove NDVI" }).click();
  await expect(legend(page)).toHaveCount(0);
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("/crops/");
  expect(await indexImages(map(page))).toEqual([]);
});

test("choosing an index again removes it, and so does opening another AOI", async ({ page }) => {
  await standIn(page);
  await openSaved(page);
  await choose(page, "NDVI");
  await expect(legend(page)).toBeVisible();
  await expect(rows(page).nth(1).locator(".image-item")).toHaveAttribute("aria-pressed", "true");
  await choose(page, "NDVI");
  await expect(legend(page)).toHaveCount(0);

  await choose(page, "NDVI");
  await page.getByRole("tab", { name: "AOIs", exact: true }).click();
  await page.locator(".aoi-open", { hasText: "Gevra" }).click();
  await expect(page.getByRole("heading", { level: 2, name: /Gevra/ })).toBeVisible();
  await expect(legend(page)).toHaveCount(0);
  await expect.poll(() => layersOn(map(page))).toContain("image-target_rgb.png");
});

test("the timeline shows the index for each date", async ({ page }) => {
  await standIn(page);
  await openSaved(page);
  await choose(page, "NDVI");
  await compare(page, "Timeline");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await expect(timeline.getByRole("heading", { level: 3 })).toHaveText("25 Nov 2026");
  await timeline.getByRole("slider", { name: "Image date" }).press("Home");
  await expect(timeline.getByRole("heading", { level: 3 })).toHaveText("5 Jan 2026");
  const shown = await indexImages(map(page));
  expect(shown.some((url) => url.includes("OLD/ndvi"))).toBe(true);
  expect((await imagesOn(map(page))).filter((url) => url.includes("/crops/"))).toEqual([]); // never mixed with usual images
});

test("progress and problems are shown, without a scale for an image that isn't there", async ({ page }) => {
  await standIn(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/visualize/areas/area-1/NEW/ndvi?*", async (route) => {
    await held;
    await route.fulfill({ status: 422, json: { detail: "stand-in index error" } });
  });
  await openSaved(page);
  await choose(page, "NDVI");
  await expect(legend(page).getByRole("status")).toHaveText("Calculating NDVI…");
  await expect(legend(page).locator(".index-scale")).toHaveCount(0);
  await expect(panel(page).getByRole("button", { name: "Download image shown" })).toHaveCount(0);
  release();
  await expect(toasts(page).getByRole("alert")).toHaveText("stand-in index error");
  await expect(legend(page).getByRole("status")).toHaveText("It couldn't be shown on the map.");
  await expect(legend(page).locator(".index-scale")).toHaveCount(0);
  await choose(page, "NDMI"); // the error goes with its index
  await expect(toasts(page).getByRole("alert")).toHaveCount(0);
  await expect(legend(page).locator(".index-scale")).toBeVisible();
});

test("the list can be loaded again if it fails", async ({ page }) => {
  await standIn(page);
  await page.route("**/visualize/indices", (route) => route.fulfill({ status: 503, json: { detail: "stand-in list error" } }));
  await openSaved(page);
  await expect(toasts(page).getByRole("alert")).toContainText("The indices couldn't be loaded. stand-in list error");
  await expect(panel(page).getByTestId("load-failed")).toContainText("The indices couldn't be loaded.");
  await page.unroute("**/visualize/indices");
  await page.route("**/visualize/indices", (route) => route.fulfill({ json: LIST }));
  await panel(page).getByRole("button", { name: "Try again" }).click();
  await expect(rows(page)).toHaveCount(3);
});

test("points and images from other satellites explain why they have no indices", async ({ page }) => {
  await standIn(page, { images: [image("NEW", "2026-11-25T05:00:00Z"), image("LAND", "2026-01-05T05:00:00Z", "landsat-8-9")] });
  await openSaved(page);
  await choose(page, "NDVI");
  await toolButton(page, "Scenes").click();
  await panel(page).getByRole("button", { name: "Show 5 Jan 2026" }).click();
  await expect(legend(page).getByRole("status")).toHaveText("This image isn't from Sentinel-2, so it's in its usual colours.");
  await expect(legend(page).locator(".index-scale")).toHaveCount(0);
  await expect.poll(() => indexImages(map(page))).toEqual([]);
  await toolButton(page, "Visualization").click();
  await expect(panel(page)).toContainText("Indices only work with Sentinel-2 images.");

  await page.unrouteAll();
  const asked = await standIn(page, { geometry: { type: "Point", coordinates: [86.4, 23.7] } });
  await openSaved(page);
  await expect(panel(page)).toContainText("This AOI is a point.");
  expect(asked.filter((path) => path !== "indices")).toEqual([]);
});

test("an analysis shows an index on one date, both sides of a swipe, and its timeline", async ({ page }) => {
  await standIn(page);
  await openGevra(page);
  const job = new URL(page.url()).searchParams.get("job");
  await choose(page, "NDVI");
  await expect.poll(() => indexImages(map(page))).toEqual([`jobs/${job}/target/ndvi?v=abc-`]);
  expect(await layersOn(map(page))).not.toContain("image-target_rgb.png");
  await expect(page.locator(".map-caption")).toHaveText("NDVI · target date");

  await compare(page, "Swipe");
  await expect.poll(() => indexImages(baseline(page))).toEqual([`jobs/${job}/baseline/ndvi?v=abc-`]);
  expect(await indexImages(map(page))).toEqual([`jobs/${job}/target/ndvi?v=abc-`]);
  await expect(panel(page).getByRole("button", { name: "Download image shown" })).toHaveCount(0); // there are two

  await compare(page, "Timeline");
  const timeline = page.getByRole("region", { name: "Timeline" });
  await timeline.getByRole("button", { name: /^01/ }).click();
  await expect(timeline.getByRole("heading", { level: 3 })).toHaveText("1 Mar 2021");
  expect((await indexImages(map(page))).sort()).toEqual(["baseline", "target"].map((role) => `jobs/${job}/${role}/ndvi?v=abc-`));
});

test("choosing imagery in Layers replaces the index", async ({ page }) => {
  await standIn(page);
  await openGevra(page);
  await choose(page, "NDVI");
  await page.locator("[data-run]").click(); // its results
  await page.getByRole("region", { name: "Results", exact: true }).getByRole("button", { name: "Layers", exact: true }).click();
  const layers = page.getByRole("region", { name: "Layers", exact: true });
  const imagery = layers.getByRole("combobox", { name: "Imagery" });
  await expect(imagery).toHaveText("NDVI (Visualization)");
  await expect(layers).toContainText("Choosing imagery here replaces it.");
  await expect(legend(page)).toBeVisible();
  await imagery.click();
  await page.getByRole("option", { name: "True-color RGB", exact: true }).click();
  await expect(imagery).toHaveText("True-color RGB");
  await expect(legend(page)).toHaveCount(0);
  await expect.poll(() => layersOn(map(page))).toContain("image-target_rgb.png");
  await expect.poll(() => indexImages(map(page))).toEqual([]);
});

test("Visualization fits on a phone", async ({ page }) => {
  await standIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openSaved(page);
  await choose(page, "NDVI");
  await expect(legend(page)).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
});
