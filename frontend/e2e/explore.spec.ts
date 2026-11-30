import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";

import { drawRectangle, expect, overflowsSideways, test } from "./helpers";

/** Searches, saves, previews and map tiles are all answered by stand-ins, so nothing is sent to the catalogue or saved. */

const map = (page: Page) => page.locator(".tp-map.leaflet-container");
const sidebar = (page: Page) => page.locator("#mining-sidebar");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const rows = (page: Page) => sidebar(page).locator(".image-item");
const topBar = (page: Page) => page.getByRole("group", { name: "AOI", exact: true });
const switcher = (page: Page, name: RegExp) => sidebar(page).getByRole("radio", { name });
const filters = (page: Page) => page.getByRole("region", { name: "Image filters" });
const satellite = (page: Page) => filters(page).getByLabel("Satellites", { exact: true });
const drawnArea = (page: Page) => map(page).locator("path.explore-aoi");

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const IMAGES = "https://planetarycomputer.microsoft.com/api/data/v1/item";
const SATELLITES = [
  ["sentinel-2", "Sentinel-2"], ["landsat-8-9", "Landsat 8-9"], ["modis-sr", "MODIS SR 8-Day 250m"],
  ["modis-nbar", "MODIS NBAR Daily"], ["modis-lst", "MODIS LST/E 8-Day"], ["sentinel-1", "Sentinel-1 (RTC)"],
].map(([id, name]) => ({ id, name, about: `About ${id}.`, has_cloud: id !== "sentinel-1" }));

const FOOTPRINT = { type: "Polygon", coordinates: [[[82, 22], [83, 22], [83, 23], [82, 23], [82, 22]]] };
const image = (id: string, date: string, cloud: number | null, satellite = "sentinel-2") => ({
  id, satellite, date, cloud, geometry: FOOTPRINT, collection: "Sentinel-2", platform: "Sentinel-2B", gsd: 10, bands: 12,
  sun_azimuth: 158.8, sun_elevation: 44.4, off_nadir: null, max_zoom: 14, credit: "Stand-in credit",
  thumbnail: `${IMAGES}/preview.jpg?item=${id}`, export: `${IMAGES}/preview.jpg?item=${id}&max_size=1024`,
  tiles: `${IMAGES}/tiles/{z}/{x}/{y}?item=${id}`,
});
const FOUND = [
  image("NEWEST", "2026-11-25T05:01:29Z", 40), image("CLEAR", "2026-10-01T05:01:29Z", 0.5), image("OLDEST", "2026-01-01T05:01:29Z", 90),
];

interface Search {
  geometry: { type: string; coordinates: number[][][] };
  satellite: string; start_date: string; end_date: string; max_cloud: number;
}

async function openExplore(page: Page, { reply = { images: FOUND, truncated: false }, areas = [] as unknown[] } = {}) {
  const searches: Search[] = [];
  await page.route("https://planetarycomputer.microsoft.com/**", (route) => route.fulfill({
    body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/api/mining/explore/satellites", (route) => route.fulfill({ json: SATELLITES }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: areas }));
  await page.route("**/api/mining/explore/search", (route) => {
    searches.push(route.request().postDataJSON());
    return route.fulfill({ json: reply });
  });
  await page.goto("/mining");
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  expect(searches).toHaveLength(0); // nothing is sent until Explore is opened
  await tab(page, "Explore").click();
  await expect.poll(() => searches.length).toBe(1);
  return searches;
}

async function chooseTool(page: Page, name: string) {
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await page.getByRole("menuitem", { name }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}

async function drawArea(page: Page) {
  await chooseTool(page, "Rectangle");
  await drawRectangle(page, map(page), [0.5, 0.4], [0.6, 0.55]);
  await expect(topBar(page)).toBeVisible();
  await expect(switcher(page, /^All \(3\)$/)).toBeVisible();
}

test("Explore is the first button, and opening it searches the map view over the last 12 months", async ({ page }) => {
  const searches = await openExplore(page);
  await expect(page.getByRole("tablist", { name: "Mining tools" }).getByRole("tab").first()).toHaveAccessibleName("Explore");
  const today = new Date().toISOString().slice(0, 10);
  const lastYear = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  expect(searches[0]).toMatchObject({ satellite: "sentinel-2", end_date: today, max_cloud: 100, geometry: { type: "Polygon" } });
  if (!today.endsWith("02-29")) expect(searches[0].start_date).toBe(lastYear);
  await expect(filters(page).getByLabel("Start date")).toHaveValue(searches[0].start_date);
  await expect(filters(page).getByLabel("End date")).toHaveValue(today);
  await expect(satellite(page).getByRole("option")).toHaveText(SATELLITES.map(({ name }) => name));
  await expect(satellite(page)).toHaveValue("sentinel-2");
  await expect(rows(page)).toHaveCount(3);

  // The top bar names the section. Like the AOI, the tabs come later.
  await expect(page.locator(".topbar").getByRole("heading", { level: 2, name: "Explore" })).toBeVisible();
  const head = page.locator(".sidebar-head");
  await expect(head).not.toContainText(/Explore|Online/);
  await expect(head.getByRole("radio")).toHaveCount(0);
  const filterButton = head.getByRole("button", { name: "Filters" });
  const before = (await filterButton.boundingBox())!.x;

  // With an AOI, the tabs sit beside the sort and filter buttons, which stay where they were.
  await drawArea(page);
  await expect(head.getByRole("radio", { name: "All (3)" })).toBeChecked();
  await expect(head.getByRole("radio", { name: "Selected (0)" })).toBeVisible();
  expect((await filterButton.boundingBox())!.x).toBe(before);
  await head.getByRole("radio", { name: "Selected (0)" }).click();
  await expect(rows(page)).toHaveCount(0);

  // Discarding the AOI while Selected is open hides the tabs and goes back to the search results.
  await topBar(page).getByRole("button", { name: "Discard" }).click();
  await expect(head.getByRole("radio")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(3);
});

test("creating an AOI searches it, and changing the filters searches it again", async ({ page }) => {
  const searches = await openExplore(page);
  await drawArea(page);
  await expect.poll(() => searches.length).toBe(2);
  const { geometry } = searches[1];
  expect(geometry).not.toEqual(searches[0].geometry);
  expect(geometry.coordinates[0]).toHaveLength(5);

  await satellite(page).selectOption({ label: "Landsat 8-9" });
  await expect.poll(() => searches.at(-1)).toMatchObject({ satellite: "landsat-8-9", geometry });
  await filters(page).getByLabel("Start date").fill("2026-06-01");
  await expect.poll(() => searches.at(-1)).toMatchObject({ start_date: "2026-06-01", geometry });
  await filters(page).getByRole("slider").focus();
  await page.keyboard.press("Home");
  await expect.poll(() => searches.at(-1)).toMatchObject({ max_cloud: 0, geometry });

  await satellite(page).selectOption({ label: "Sentinel-1 (RTC)" });
  await expect(filters(page).getByRole("slider")).toHaveAttribute("data-disabled");
  await expect.poll(() => searches.at(-1)?.satellite).toBe("sentinel-1");

  const sent = searches.length;
  await filters(page).getByLabel("Start date").fill("");
  await expect(filters(page).getByRole("alert")).toHaveText("Choose a start date and an end date.");
  await page.waitForTimeout(900);
  expect(searches).toHaveLength(sent); // incomplete dates are never sent
  await filters(page).getByRole("button", { name: "Reset filters" }).click();
  await expect.poll(() => searches.at(-1)).toMatchObject({ satellite: "sentinel-2", max_cloud: 100, geometry });
});

test("the satellite list shows details of the chosen satellite, and the date labels are only for screen readers", async ({ page }) => {
  await openExplore(page);
  for (const { id, about } of SATELLITES) {
    await satellite(page).selectOption(id);
    await expect(filters(page).locator("#satellite-about")).toHaveText(about);
    await expect(satellite(page)).toHaveAccessibleDescription(about);
  }
  for (const name of ["Start date", "End date"]) {
    await expect(filters(page).getByLabel(name)).toBeVisible(); // the field still has a name
    expect((await filters(page).getByText(name, { exact: true }).boundingBox())!.width).toBeLessThanOrEqual(1);
  }
});

test("images are selected, switched between All and Selected, and removed", async ({ page }) => {
  await openExplore(page);
  await drawArea(page);
  const save = topBar(page).getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await expect(switcher(page, /^All/)).toBeChecked();

  await rows(page).nth(0).click();
  await rows(page).nth(1).click();
  await expect(switcher(page, /^Selected \(2\)$/)).toBeVisible();
  await expect(sidebar(page).locator(".image-tick")).toHaveCount(2);
  await expect(save).toBeEnabled();
  await expect(map(page).locator('.explore-image img[src*="CLEAR"]').first()).toBeAttached();
  await expect(map(page).getByText("Stand-in credit")).toBeVisible();

  await rows(page).nth(0).click(); // clicking again deselects it
  await expect(switcher(page, /^Selected \(1\)$/)).toBeVisible();
  await rows(page).nth(0).click();

  await switcher(page, /^Selected/).click();
  await expect(rows(page)).toHaveCount(2);
  await rows(page).nth(1).click(); // shows it on the map without deselecting it
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  await sidebar(page).getByRole("button", { name: /^Remove/ }).first().click();
  await expect(rows(page)).toHaveCount(1);

  // A different satellite's results don't change the selection.
  await satellite(page).selectOption({ label: "Landsat 8-9" });
  await expect(switcher(page, /^Selected \(1\)$/)).toBeVisible();
  await sidebar(page).getByRole("button", { name: /^Remove/ }).click();
  await expect(sidebar(page).getByText("No images selected")).toBeVisible();
  await expect(save).toBeDisabled();
  await switcher(page, /^All/).click();
  await expect(rows(page)).toHaveCount(3);
});

test("every AOI tool works and shows the size while drawing", async ({ page }) => {
  const searches = await openExplore(page);
  const discard = () => topBar(page).getByRole("button", { name: "Discard" }).click();
  const box = (await map(page).boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;

  for (const name of ["Rectangle", "Circle"]) {
    await chooseTool(page, name);
    await page.mouse.move(...at(0.5, 0.4));
    await page.mouse.click(...at(0.5, 0.4));
    await page.mouse.move(...at(0.6, 0.5), { steps: 8 });
    await expect(page.locator(".drawing-size"), name).toHaveText(/^[1-9][\d.,]* km²$/);
    await page.mouse.click(...at(0.6, 0.5));
    await expect(page.getByTestId("explore-area-size"), name).toHaveText(/^[1-9][\d.,]* km²$/);
    await expect(page.locator(".drawing-size")).toHaveCount(0);
    await expect(drawnArea(page)).toHaveCount(1);
    await expect.poll(() => searches.at(-1)!.geometry.coordinates[0].length, name).toBe(name === "Circle" ? 65 : 5);
    await discard();
    await expect(drawnArea(page)).toHaveCount(0);
  }

  await chooseTool(page, "Polygon");
  for (const point of [at(0.5, 0.4), at(0.6, 0.4), at(0.6, 0.55)]) {
    await page.mouse.move(...point, { steps: 4 });
    await page.mouse.click(...point);
  }
  await page.mouse.move(...at(0.52, 0.5), { steps: 4 });
  await expect(page.locator(".drawing-size")).toHaveText(/km²$/);
  await page.mouse.move(...at(0.5, 0.4), { steps: 4 });
  await page.mouse.click(...at(0.5, 0.4));
  await expect.poll(() => searches.at(-1)!.geometry.coordinates[0].length).toBe(4);
  await discard();

  await chooseTool(page, "Point");
  await page.mouse.move(...at(0.55, 0.5));
  await page.mouse.click(...at(0.55, 0.5));
  await expect(page.getByTestId("explore-area-size")).toHaveText("Point");
  await expect.poll(() => searches.at(-1)!.geometry.type).toBe("Point");
  await expect(drawnArea(page)).toHaveCount(1);
});

/** Where the size label is compared with the AOI's outline on screen. */
async function labelPosition(page: Page) {
  const label = (await page.locator(".aoi-size").boundingBox())!;
  const area = (await drawnArea(page).boundingBox())!;
  return {
    inside: label.x >= area.x && label.y >= area.y && label.x + label.width <= area.x + area.width && label.y + label.height <= area.y + area.height,
    above: label.y + label.height <= area.y + 1,
  };
}

test("the AOI's size is shown inside it, or above it when it's too small on screen", async ({ page }) => {
  await openExplore(page);
  await chooseTool(page, "Rectangle");
  const box = (await map(page).boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(0.5, 0.4));
  await page.mouse.click(...at(0.5, 0.4));
  await page.mouse.move(...at(0.7, 0.65), { steps: 8 });
  const drawing = (await page.locator(".drawing-size").boundingBox())!; // inside the box, not beside the pointer
  expect(drawing.x).toBeGreaterThan(at(0.5, 0.4)[0]);
  expect(drawing.x + drawing.width).toBeLessThan(at(0.7, 0.65)[0] - 20);
  await page.mouse.click(...at(0.7, 0.65));

  const label = page.locator(".aoi-size");
  await expect(label).toHaveCount(1); // stays after drawing
  await expect(label).toHaveText((await page.getByTestId("explore-area-size").textContent())!);
  expect((await labelPosition(page)).inside).toBe(true);

  for (let i = 0; i < 6; i++) {
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.waitForTimeout(500); // Leaflet ignores clicks while it is zooming
  }
  expect((await labelPosition(page)).above).toBe(true);
  await page.getByRole("button", { name: "Zoom to area" }).click();
  await expect.poll(async () => (await labelPosition(page)).inside).toBe(true);

  await topBar(page).getByRole("button", { name: "Discard" }).click();
  await expect(label).toHaveCount(0);
});

test("the size stays inside a U-shaped AOI, whose centre is outside it", async ({ page }) => {
  await openExplore(page);
  const u = [[82, 22], [83, 22], [83, 23], [82.7, 23], [82.7, 22.2], [82.2, 22.2], [82.2, 23], [82, 23], [82, 22]];
  await page.getByTestId("aoi-file").setInputFiles({
    name: "u.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ type: "Polygon", coordinates: [u] })),
  });
  await expect(page.locator(".aoi-size")).toHaveCount(1);
  await page.waitForTimeout(1000); // let the map finish moving
  const label = (await page.locator(".aoi-size").boundingBox())!;
  const area = (await drawnArea(page).boundingBox())!;
  const middle = (label.x + label.width / 2 - area.x) / area.width;
  expect(middle).toBeGreaterThan(0.8); // the middle of the wider arm, which spans 0.7 to 1
  expect(middle).toBeLessThan(0.9);
});

test("AOI info, download and discard work, and every action is also in the sidebar", async ({ page }) => {
  const searches = await openExplore(page);
  for (const name of ["Rectangle", "Circle", "Point", "Polygon", "Upload"]) {
    await expect(sidebar(page).getByRole("button", { name, exact: true })).toBeVisible();
  }
  await page.getByTestId("aoi-file").setInputFiles({
    name: "area.geojson", mimeType: "application/geo+json", buffer: Buffer.from(JSON.stringify(FOOTPRINT)),
  });
  await expect(tab(page, "Explore")).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => searches.at(-1)!.geometry).toEqual(FOOTPRINT);
  for (const name of ["Info", "Download", "Discard", "Save"]) {
    await expect(sidebar(page).getByRole("button", { name, exact: true })).toBeVisible();
    await expect(topBar(page).getByRole("button", { name, exact: true })).toBeVisible();
  }

  await topBar(page).getByRole("button", { name: "Info" }).click();
  const info = page.getByRole("dialog", { name: "AOI Info" });
  await expect(info).toContainText("22.50000, 82.50000");
  await expect(info).toContainText("Polygon");
  await expect(info.locator("pre")).toContainText('"Feature"');
  await page.keyboard.press("Escape");

  const download = page.waitForEvent("download");
  await sidebar(page).getByRole("button", { name: "Download", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("aoi.geojson");
  expect(JSON.parse(await readFile(await file.path(), "utf8")).geometry).toEqual(FOOTPRINT);

  await rows(page).first().click();
  await topBar(page).getByRole("button", { name: "Discard" }).click();
  await expect(drawnArea(page)).toHaveCount(0);
  await expect(topBar(page)).toHaveCount(0);
  await expect(map(page).locator(".explore-footprint")).toHaveCount(0);
  await expect.poll(() => searches.at(-1)!.geometry).not.toEqual(FOOTPRINT); // back to the map view
});

test("without an AOI, an image is shown on the map, and moving offers a new search", async ({ page }) => {
  const searches = await openExplore(page);
  const searchHere = page.getByRole("button", { name: "Search this area" });
  await expect(rows(page)).toHaveCount(3);
  await expect(searchHere).toHaveCount(0);
  await page.getByRole("button", { name: "Hide sidebar" }).click();
  await tab(page, "Explore").click();
  await page.waitForTimeout(500);
  await expect(searchHere).toHaveCount(0); // resizing the map isn't moving it

  await rows(page).first().click();
  await expect(rows(page).first()).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar(page).locator(".image-tick")).toHaveCount(0);
  await expect(map(page).locator(".explore-footprint")).toHaveCount(1);
  await expect(searchHere).toBeVisible(); // the map moved to the image
  expect(searches).toHaveLength(1); // but it only searches when asked
  await searchHere.click();
  await expect.poll(() => searches.length).toBe(2);
  expect(searches[1].geometry).not.toEqual(searches[0].geometry);
  await expect(searchHere).toHaveCount(0);
});

test("images can be sorted, and each has a working menu", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const searches = await openExplore(page);
  const order = () => rows(page).evaluateAll((all) => all.map((row) => row.getAttribute("title")));
  await expect.poll(order).toEqual(["NEWEST", "CLEAR", "OLDEST"]);
  await sidebar(page).getByRole("button", { name: /^Sort/ }).click();
  await page.getByRole("menuitemradio", { name: "Cloud coverage" }).click();
  await expect.poll(order).toEqual(["CLEAR", "NEWEST", "OLDEST"]);

  const choose = async (name: string) => {
    await rows(page).first().hover();
    await sidebar(page).getByRole("button", { name: /^More for/ }).first().click();
    await page.getByRole("menuitem", { name }).click();
  };
  await choose("Copy image ID");
  await expect(sidebar(page).getByText("Image ID copied.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("CLEAR");

  const download = page.waitForEvent("download");
  await choose("Export thumbnail as JPG");
  expect((await download).suggestedFilename()).toBe("CLEAR.jpg");

  await choose("View more information");
  const info = page.getByRole("dialog", { name: "Image info" });
  for (const text of ["CLEAR", "Sentinel-2B", "0.50%", "10 m", "158.80°", "44.40°"]) await expect(info).toContainText(text);
  await expect(info.locator("dd").last()).toHaveText("—"); // no off-nadir value
  await page.keyboard.press("Escape");
  await expect(info).toHaveCount(0);

  await choose("Create AOI");
  await expect(topBar(page)).toBeVisible();
  await expect.poll(() => searches.at(-1)!.geometry).toEqual(FOOTPRINT);
});

test("an AOI is saved, then updated", async ({ page }) => {
  await openExplore(page);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let fail = true;
  await page.route(/\/api\/mining\/explore\/areas(\/.*)?$/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: [] });
    if (fail) return route.fulfill({ status: 503, json: { detail: "stand-in save error" } });
    const body = route.request().postDataJSON();
    sent.push({ url: new URL(route.request().url()).pathname, body });
    return route.fulfill({ status: 201, json: { ...body, id: "area-1", updated_at: "2026-11-30T00:00:00Z" } });
  });
  await drawArea(page);
  await rows(page).first().click();
  await topBar(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await dialog.getByLabel("Name").fill("North pit");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("stand-in save error");
  fail = false;
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(sidebar(page).getByText("Saved “North pit”.")).toBeVisible();
  expect(sent[0].url).toBe("/api/mining/explore/areas");
  expect(sent[0].body).toMatchObject({
    name: "North pit", satellite: "sentinel-2", max_cloud: 100, geometry: { type: "Polygon" },
    images: [{ satellite: "sentinel-2", id: "NEWEST" }],
  });

  await rows(page).nth(1).click();
  await sidebar(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByLabel("Name")).toHaveValue("North pit");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].url).toBe("/api/mining/explore/areas/area-1");
  expect(sent[1].body.images).toHaveLength(2);

  await topBar(page).getByRole("button", { name: "Discard" }).click();
  await expect(sidebar(page).getByText("Saved areas (1)")).toBeVisible(); // discarding doesn't delete it
});

test("a saved area reopens with its filters and images, and missing images are explained", async ({ page }) => {
  const searches = await openExplore(page, {
    areas: [{
      id: "area-1", name: "North pit", geometry: FOOTPRINT, satellite: "landsat-8-9", start_date: "2025-01-01",
      end_date: "2025-06-30", max_cloud: 30, updated_at: "2026-11-30T00:00:00Z",
      images: [{ satellite: "sentinel-2", id: "OLDEST" }, { satellite: "sentinel-2", id: "GONE" }],
    }],
  });
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [FOUND[2]], missing: ["GONE"] } }));
  await sidebar(page).getByText("Saved areas (1)").click();
  await sidebar(page).getByRole("button", { name: /North pit/ }).click();
  await expect(switcher(page, /^Selected \(1\)$/)).toBeChecked();
  await expect(sidebar(page).getByText("No longer in the catalogue: GONE")).toBeVisible();
  await expect.poll(() => searches.at(-1)).toEqual({
    geometry: FOOTPRINT, satellite: "landsat-8-9", start_date: "2025-01-01", end_date: "2025-06-30", max_cloud: 30,
  });
  await expect(satellite(page)).toHaveValue("landsat-8-9");
});

test("loading, errors, no results and too many results are explained", async ({ page }) => {
  await openExplore(page, { reply: { images: FOUND, truncated: true } });
  await expect(sidebar(page).getByText("Too many results to display. Showing the newest 3.")).toBeVisible();

  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/explore/search", async (route) => {
    await held;
    await route.fulfill({ status: 502, json: { detail: "stand-in search error" } });
  });
  await satellite(page).selectOption({ label: "Landsat 8-9" });
  await expect(sidebar(page).locator(".image-skeleton")).toHaveCount(6);
  release();
  await expect(sidebar(page).getByRole("alert")).toContainText("stand-in search error");

  await page.route("**/api/mining/explore/search", (route) => route.fulfill({ json: { images: [], truncated: false } }));
  await sidebar(page).getByRole("button", { name: "Try again" }).click();
  await expect(sidebar(page).getByText("No images found.")).toBeVisible();
});

test("a slow reply for an earlier search is ignored", async ({ page }) => {
  await openExplore(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  await page.route("**/api/mining/explore/search", async (route) => {
    if (route.request().postDataJSON().satellite === "landsat-8-9") {
      waiting = true;
      await held;
      return route.fulfill({ json: { images: [image("STALE", "2026-11-29T00:00:00Z", 1)], truncated: false } }).catch(() => undefined);
    }
    return route.fulfill({ json: { images: [image("FRESH", "2026-11-28T00:00:00Z", 1)], truncated: false } });
  });
  await satellite(page).selectOption({ label: "Landsat 8-9" });
  await expect.poll(() => waiting).toBe(true);
  await satellite(page).selectOption({ label: "Sentinel-1 (RTC)" });
  await expect(rows(page)).toHaveAttribute("title", "FRESH");
  release();
  await page.waitForTimeout(500);
  await expect(rows(page)).toHaveAttribute("title", "FRESH");
});

test("Explore and New keep separate areas, and Explore never starts an analysis", async ({ page }) => {
  let jobs = 0;
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    jobs += 1;
    return route.fulfill({ status: 422, json: { detail: "stand-in" } });
  });
  const searches = await openExplore(page);
  const corners = map(page).locator(".marker-icon:not(.marker-icon-middle)");
  await tab(page, "New").click();
  await page.keyboard.press("Escape");
  await page.getByTestId("aoi-file").setInputFiles({
    name: "small.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ type: "Polygon", coordinates: [[[82.5, 22.3], [82.54, 22.3], [82.54, 22.34], [82.5, 22.34], [82.5, 22.3]]] })),
  });
  await expect(corners).toHaveCount(4);

  await tab(page, "Explore").click();
  await expect(corners).toHaveCount(0);
  await page.waitForTimeout(600);
  await drawArea(page);
  await rows(page).first().click();
  const explored = await page.getByTestId("explore-area-size").textContent();
  const sent = searches.length;

  await tab(page, "New").click();
  await expect(corners).toHaveCount(4); // still there, and still editable
  await expect(page.locator(".aoi-area")).toContainText("18.3 km²");
  await expect(drawnArea(page)).toHaveCount(0);
  await expect(topBar(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Draw AOI" }).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Rectangle", "Polygon"]);
  await page.keyboard.press("Escape");

  await tab(page, "Explore").click();
  await expect(page.getByTestId("explore-area-size")).toHaveText(explored!);
  await expect(switcher(page, /^Selected \(1\)$/)).toBeVisible();
  await page.waitForTimeout(900);
  expect(searches).toHaveLength(sent); // results are kept, not fetched again
  expect(jobs).toBe(0);
});

test("on a phone, Explore fits and its filters start closed", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExplore(page);
  await expect(filters(page)).toHaveCount(0);
  expect(await overflowsSideways(page)).toBe(false);
  await page.evaluate(() => window.scrollTo(0, 0));
  await drawArea(page);
  for (const name of ["Info", "Download", "Discard", "Save"]) {
    await expect(topBar(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  expect(await overflowsSideways(page)).toBe(false);
  await sidebar(page).getByRole("button", { name: "Filters" }).click();
  await expect(filters(page)).toBeVisible();
});
