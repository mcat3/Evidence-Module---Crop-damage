import { readFile } from "node:fs/promises";

import type { Page } from "@playwright/test";

import { boxOnMap, choose, drawRectangle, expect, imagesOn, layersOn, optionsIn, overflowsSideways, showMonth, test, toasts } from "./helpers";

/** Searches, saves, previews and map tiles are all answered by stand-ins, so nothing is sent to the catalogue or saved. */

const map = (page: Page) => page.locator(".tp-map.maplibregl-map");
const sidebar = (page: Page) => page.locator("#mining-sidebar");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const rows = (page: Page) => sidebar(page).locator(".image-item");
const areaActions = (page: Page) => sidebar(page).getByRole("group", { name: "AOI actions" });
const dates = (page: Page) => filters(page).getByRole("button", { name: /^Date range/ });
const calendar = (page: Page) => page.getByRole("dialog", { name: "Choose dates" });
/** For example, day(page, "3/10/2025") is 10 March 2025. */
const day = (page: Page, date: string) => calendar(page).locator(`button[data-day="${date}"]`);
const switcher = (page: Page, name: RegExp) => sidebar(page).getByRole("radio", { name });
const filters = (page: Page) => page.getByRole("region", { name: "Image filters" });
const satellite = (page: Page) => filters(page).getByRole("combobox", { name: "Satellites" });
const frequency = (page: Page) => filters(page).getByRole("combobox", { name: "Frequency" });
const areaLayers = async (page: Page) => (await layersOn(map(page))).filter((id) => id === "explore-aoi-0").length;
const footprints = async (page: Page) => (await layersOn(map(page))).filter((id) => id === "explore-footprint-0").length;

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
  satellite: string; start_date: string; end_date: string; max_cloud: number; frequency: string; frequency_days: number | null;
}

async function openExplore(page: Page, { reply = { images: FOUND, truncated: false, checked: 88 }, areas = [] as unknown[] } = {}) {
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
  await page.route("**/api/mining/explore/crops/preview", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/mining/explore/crops", (route) => route.fulfill({ json: { crop: "a".repeat(32) } }));
  await page.goto("/mining");
  await expect(page.locator(".tp-map.maplibregl-map")).toBeAttached(); // it loads behind the AOIs page
  await page.waitForTimeout(700);
  expect(searches).toHaveLength(0); // nothing is sent until Explore is opened
  await tab(page, "Explore").click();
  await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled();
  await expect.poll(() => searches.length).toBe(1);
  return searches;
}

async function chooseTool(page: Page, name: string) {
  await sidebar(page).getByRole("button", { name, exact: true }).click();
  await page.evaluate(() => window.scrollTo(0, 0)); // on phones, the tools are below the map
}

/** Opens the calendar at March 2025. */
async function openMarch2025(page: Page) {
  await dates(page).click();
  await showMonth(page, calendar(page), 2025, 3);
}

async function drawArea(page: Page) {
  await chooseTool(page, "Rectangle");
  await drawRectangle(page, map(page), [0.5, 0.4], [0.6, 0.55]);
  await expect(areaActions(page)).toBeVisible();
  await expect(switcher(page, /^All \(3\)$/)).toBeVisible();
}

test("Explore is the first button, and opening it searches the map view over the last 12 months", async ({ page }) => {
  const searches = await openExplore(page);
  await expect(page.getByRole("tablist", { name: "Mining tools" }).getByRole("tab").first()).toHaveAccessibleName("Explore");
  const today = new Date().toISOString().slice(0, 10);
  const lastYear = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
  expect(searches[0]).toMatchObject({ satellite: "sentinel-2", end_date: today, max_cloud: 100, geometry: { type: "Polygon" } });
  if (!today.endsWith("02-29")) expect(searches[0].start_date).toBe(lastYear);
  const shown = (iso: string) => {
    const [year, month, date] = iso.split("-").map(Number);
    return `${date} ${new Date(year, month - 1).toLocaleString("en-GB", { month: "long" }).slice(0, 3)} ${year}`;
  };
  await expect(dates(page)).toHaveText(`${shown(searches[0].start_date)} – ${shown(today)}`);
  expect(await optionsIn(page, satellite(page))).toEqual(SATELLITES.map(({ name }) => name));
  await expect(satellite(page)).toHaveText("Sentinel-2");
  await expect(rows(page)).toHaveCount(3);

  // There's no top bar. Like the AOI, the tabs come later.
  await expect(page.locator(".topbar")).toHaveCount(0);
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
  const heights = await head.locator('[data-slot="toggle-group"], button.tool-button').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
  expect(heights).toEqual([24, 24, 24]); // the tabs match the buttons
  await head.getByRole("radio", { name: "Selected (0)" }).click();
  await expect(rows(page)).toHaveCount(0);

  // Discarding the AOI while Selected is open hides the tabs and goes back to the search results.
  await areaActions(page).getByRole("button", { name: "Discard" }).click();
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

  await choose(page, satellite(page), "Landsat 8-9");
  await expect.poll(() => searches.at(-1)).toMatchObject({ satellite: "landsat-8-9", geometry });
  await openMarch2025(page);
  await day(page, "3/10/2025").click();
  await day(page, "3/20/2025").click();
  await expect.poll(() => searches.at(-1)).toMatchObject({ start_date: "2025-03-10", end_date: "2025-03-20", geometry });
  await filters(page).getByRole("slider").focus();
  await page.keyboard.press("Home");
  await expect.poll(() => searches.at(-1)).toMatchObject({ max_cloud: 0, geometry });

  await choose(page, satellite(page), "Sentinel-1 (RTC)");
  await expect(filters(page).getByRole("slider")).toHaveAttribute("data-disabled");
  await expect.poll(() => searches.at(-1)?.satellite).toBe("sentinel-1");

  await filters(page).getByRole("button", { name: "Reset filters" }).click();
  await expect.poll(() => searches.at(-1)).toMatchObject({ satellite: "sentinel-2", max_cloud: 100, geometry });
});

for (const timezoneId of ["America/Los_Angeles", "Asia/Kolkata"]) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId });

    test("dates are chosen in either order, and an unfinished choice changes nothing", async ({ page }) => {
      const searches = await openExplore(page);
      const before = await dates(page).textContent();
      await openMarch2025(page);
      await day(page, "3/10/2025").click();
      await expect(calendar(page)).toContainText("From 10 Mar 2025. Now choose the other date.");
      await page.keyboard.press("Escape");
      await expect(calendar(page)).toHaveCount(0);
      await expect(dates(page)).toHaveText(before!);
      await page.waitForTimeout(900);
      expect(searches).toHaveLength(1); // an unfinished choice is never sent

      await openMarch2025(page);
      await day(page, "4/5/2025").click(); // two months are shown
      await day(page, "3/31/2025").click();
      await expect(calendar(page)).toHaveCount(0);
      await expect(dates(page)).toHaveText("31 Mar 2025 – 5 Apr 2025");
      await expect.poll(() => searches.at(-1)).toMatchObject({ start_date: "2025-03-31", end_date: "2025-04-05" });
    });
  });
}

test("frequency can be all, daily, weekly, monthly or a custom number of days", async ({ page }) => {
  const searches = await openExplore(page);
  expect(searches[0]).toMatchObject({ frequency: "all", frequency_days: null });
  await drawArea(page);
  expect(await optionsIn(page, frequency(page))).toEqual(["All", "Daily", "Weekly", "Monthly", "Custom"]);
  await expect(frequency(page)).toHaveAccessibleDescription("Shows every image.");
  const days = filters(page).getByLabel("Number of days");

  for (const [id, text] of [["daily", "one image per day:"], ["weekly", "one image per 7 days, counted from your start date:"], ["monthly", "one image per calendar month:"]]) {
    await choose(page, frequency(page), id[0].toUpperCase() + id.slice(1));
    await expect.poll(() => searches.at(-1)).toMatchObject({ frequency: id, frequency_days: null });
    await expect(filters(page).locator("#frequency-about")).toContainText(text);
    await expect(days).toHaveCount(0);
  }
  await expect(sidebar(page).getByText("3 of 88 images shown, based on your frequency.")).toBeVisible();

  await choose(page, frequency(page), "Custom");
  await expect(days).toHaveValue("10");
  await expect.poll(() => searches.at(-1)).toMatchObject({ frequency: "custom", frequency_days: 10 });
  await days.fill("45");
  await expect.poll(() => searches.at(-1)).toMatchObject({ frequency: "custom", frequency_days: 45 });
  await expect(filters(page).locator("#frequency-about")).toContainText("one image per 45 days, counted from your start date:");

  const sent = searches.length;
  for (const invalid of ["", "0", "366", "2.5", "-1", "abc"]) {
    await days.fill(invalid);
    await expect(filters(page).getByRole("alert"), invalid).toHaveText("Enter a whole number from 1 to 365.");
  }
  await page.waitForTimeout(900);
  expect(searches).toHaveLength(sent); // invalid days are never sent
  await days.blur();
  await expect(days).toHaveValue("45");
  await expect(filters(page).getByRole("alert")).toHaveCount(0);

  await choose(page, satellite(page), "Sentinel-1 (RTC)");
  await expect(filters(page).locator("#frequency-about")).toContainText("the one covering the most of your area.");
  await filters(page).getByRole("button", { name: "Reset filters" }).click();
  await expect(frequency(page)).toHaveText("All");
  await expect.poll(() => searches.at(-1)).toMatchObject({ frequency: "all", frequency_days: null });
});

test("text and icon sizes follow the chosen scale", async ({ page }) => {
  await openExplore(page);
  await drawArea(page);
  const text = (selector: string) => page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el);
    return `${s.fontSize}/${s.lineHeight}/${s.fontWeight}`;
  });
  const icon = (selector: string) => page.locator(selector).first().evaluate((el) => (el as HTMLElement).getBoundingClientRect().width);
  expect(await text("#explore-filters h2")).toBe("14px/20px/500");
  expect(await text("#explore-filters label")).toBe("12px/16px/500");
  expect(await text('#explore-filters [role="combobox"]')).toBe("12px/16px/500");
  expect(await text('#explore-filters button[aria-label^="Date range"]')).toBe("12px/16px/500");
  expect(await text('#explore-filters button:has-text("Reset")')).toBe("11px/14px/500");
  expect(await text('.sidebar-head [role="radio"]')).toBe("12px/16px/500");
  expect(await text(".job-fact")).toBe("12px/16px/400");
  expect(await icon(".rail-item svg")).toBe(16);
  expect(await icon('.sidebar-head [aria-label^="Sort"] svg')).toBe(15);
  expect(await icon('.sidebar-head [aria-label="Filters"] svg')).toBe(16);
  expect(await icon('.explore-area [aria-label="Info"] svg')).toBe(15);
  expect(await icon('#explore-filters [aria-label="Close filters"] svg')).toBe(16);
  expect(await icon('#explore-filters [aria-label^="Date range"] svg')).toBe(15);
  expect(await icon(".job-fact svg")).toBe(12);
  expect(await icon('[aria-label="Background map"] svg')).toBe(16);
  expect(await icon('[aria-label="Zoom in"] svg')).toBe(16);

  await rows(page).first().hover();
  await sidebar(page).getByRole("button", { name: /^More for/ }).first().click();
  await page.waitForTimeout(400); // let the menu finish opening
  expect(await text('[role="menuitem"]')).toBe("12px/16px/400");
  expect(await icon('[role="menuitem"] svg')).toBe(15);
  await page.keyboard.press("Escape");
  await dates(page).click();
  await page.waitForTimeout(400);
  expect(await text('.date-calendar [role="combobox"]')).toBe("11px/14px/500");
  expect(await text(".rdp-weekday")).toBe("10px/12px/500");
  expect(await text("button[data-day]")).toBe("12px/16px/500");
  expect(await icon('.date-calendar [role="combobox"] svg')).toBe(15);
  expect(await icon(".date-calendar nav svg")).toBe(16);
});

test("future dates can't be chosen", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  await openExplore(page);
  await dates(page).click();
  await expect(day(page, "11/15/2026")).toBeEnabled();
  await expect(day(page, "11/16/2026")).toBeDisabled();
});

test("the satellite list shows details of the chosen satellite", async ({ page }) => {
  await openExplore(page);
  for (const { name, about } of SATELLITES) {
    await choose(page, satellite(page), name);
    await expect(filters(page).locator("#satellite-about")).toHaveText(about);
    await expect(satellite(page)).toHaveAccessibleDescription(about);
  }
});

test("the tick and remove badges are circles", async ({ page }) => {
  await openExplore(page);
  await drawArea(page);
  await rows(page).first().click();
  await switcher(page, /^Selected \(1\)$/).click();
  // Selected in grey with no outline, and a blue tick (the user's choice). Colours as red, green and blue, however they're written.
  const rgb = (selector: string, property: string) => sidebar(page).locator(selector).first().evaluate((el, name) => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = getComputedStyle(el).getPropertyValue(name);
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data];
  }, property);
  await page.mouse.move(900, 600); // not hovering it
  const [fill, outline, tick, remove] = [await rgb(".image-item", "background-color"), await rgb(".image-item", "border-top-color"),
    await rgb(".image-tick", "background-color"), await rgb(".image-remove", "background-color")];
  expect(Math.max(...fill.slice(0, 3)) - Math.min(...fill.slice(0, 3))).toBeLessThan(6); // grey
  expect(fill[0]).toBeLessThan(245);
  expect(outline[3]).toBe(0);
  expect(tick[2]).toBeGreaterThan(tick[0] + 60); // blue
  expect(remove[0]).toBeGreaterThan(remove[2] + 60); // red
  for (const badge of [".image-tick", ".image-remove"]) {
    const found = sidebar(page).locator(badge);
    await expect(found).toBeVisible();
    await expect(found).toHaveCSS("border-radius", "50%");
    const { width, height } = (await found.boundingBox())!;
    expect(width).toBe(height);
  }
});

test("images are selected, switched between All and Selected, and removed", async ({ page }) => {
  await openExplore(page);
  await drawArea(page);
  const save = areaActions(page).getByRole("button", { name: "Save" });
  await expect(save).toBeDisabled();
  await expect(switcher(page, /^All/)).toBeChecked();

  await rows(page).nth(0).click();
  await rows(page).nth(1).click();
  await expect(switcher(page, /^Selected \(2\)$/)).toBeVisible();
  await expect(sidebar(page).locator(".image-tick")).toHaveCount(2);
  await expect(save).toBeEnabled();
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("blob:");
  expect(await layersOn(map(page))).toContain("explore-image");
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
  await choose(page, satellite(page), "Landsat 8-9");
  await expect(switcher(page, /^Selected \(1\)$/)).toBeVisible();
  await sidebar(page).getByRole("button", { name: /^Remove/ }).click();
  await expect(sidebar(page).getByText("No images selected")).toBeVisible();
  await expect(save).toBeDisabled();
  await switcher(page, /^All/).click();
  await expect(rows(page)).toHaveCount(3);
});

test("every AOI tool works and shows the size while drawing", async ({ page }) => {
  const searches = await openExplore(page);
  const discard = () => areaActions(page).getByRole("button", { name: "Discard" }).click();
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
    await expect.poll(() => areaLayers(page)).toBe(1);
    await expect.poll(() => searches.at(-1)!.geometry.coordinates[0].length, name).toBe(name === "Circle" ? 65 : 5);
    await discard();
    await expect.poll(() => areaLayers(page)).toBe(0);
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
  await expect.poll(() => areaLayers(page)).toBe(1);
});

/** Where the size label is compared with the AOI's outline on screen. */
async function labelPosition(page: Page) {
  const label = (await page.locator(".aoi-size").boundingBox())!;
  const area = (await boxOnMap(map(page), "explore-aoi"))!;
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
    await page.waitForTimeout(500); // let the zoom finish
  }
  expect((await labelPosition(page)).above).toBe(true);
  await page.getByRole("button", { name: "Zoom to area" }).click();
  await expect.poll(async () => (await labelPosition(page)).inside).toBe(true);

  await areaActions(page).getByRole("button", { name: "Discard" }).click();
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
  const area = (await boxOnMap(map(page), "explore-aoi"))!;
  const middle = (label.x + label.width / 2 - area.x) / area.width;
  expect(middle).toBeGreaterThan(0.8); // the middle of the wider arm, which spans 0.7 to 1
  expect(middle).toBeLessThan(0.9);
});

test("AOI info, download and discard work, and every action is only in the sidebar", async ({ page }) => {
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
    await expect(page.getByRole("button", { name, exact: true })).toHaveCount(1);
    await expect(areaActions(page).getByRole("button", { name, exact: true })).toBeVisible();
  }

  await areaActions(page).getByRole("button", { name: "Info" }).click();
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
  await areaActions(page).getByRole("button", { name: "Discard" }).click();
  await expect.poll(() => areaLayers(page)).toBe(0);
  await expect(areaActions(page)).toHaveCount(0);
  await expect.poll(() => footprints(page)).toBe(0);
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
  await expect.poll(() => footprints(page)).toBe(1);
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
  await expect(toasts(page).getByText("Image ID copied.")).toBeVisible();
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
  await expect(areaActions(page)).toBeVisible();
  await expect.poll(() => searches.at(-1)!.geometry).toEqual(FOOTPRINT);
});

test("with an AOI, the map only shows the image cropped to it, with its credit", async ({ page }) => {
  await openExplore(page);
  const previews: { satellite: string; id: string; geometry: unknown }[] = [];
  const fullTiles: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/tiles/") && request.url().includes("item=")) fullTiles.push(request.url()); });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/explore/crops/preview", async (route) => {
    previews.push(route.request().postDataJSON());
    await held;
    await route.fulfill({ body: PIXEL, contentType: "image/png" }).catch(() => undefined);
  });
  const hexagon = { type: "Polygon", coordinates: [[[82.5, 22.3], [82.6, 22.28], [82.65, 22.35], [82.6, 22.42], [82.5, 22.4], [82.5, 22.3]]] };
  await page.getByTestId("aoi-file").setInputFiles({
    name: "area.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(hexagon)),
  });
  await expect(switcher(page, /^All \(3\)$/)).toBeVisible();
  await rows(page).first().click();
  await expect(page.getByText("Cropping image…")).toBeVisible();
  expect(await layersOn(map(page))).not.toContain("explore-image"); // never the full image first
  expect(previews[0]).toEqual({ satellite: "sentinel-2", id: "NEWEST", geometry: hexagon });
  release();
  await expect.poll(() => layersOn(map(page))).toContain("explore-image");
  await expect(page.getByText("Cropping image…")).toHaveCount(0);
  expect((await imagesOn(map(page))).filter((url) => url.includes("item="))).toEqual([]);
  expect(await footprints(page)).toBe(0);
  await expect(map(page).getByText("Stand-in credit")).toBeVisible();
  await page.waitForTimeout(800); // let the map finish moving
  const [crop, area] = [(await boxOnMap(map(page), "explore-image"))!, (await boxOnMap(map(page), "explore-aoi"))!];
  for (const side of ["x", "y", "width", "height"] as const) expect(crop[side]).toBeCloseTo(area[side], 1);
  expect(fullTiles).toEqual([]);

  await rows(page).first().click(); // deselects it
  await expect.poll(() => layersOn(map(page))).not.toContain("explore-image");
  await expect(map(page).getByText("Stand-in credit")).toHaveCount(0);
});

test("if an image can't be cropped, that's explained and the full image isn't shown instead", async ({ page }) => {
  await openExplore(page);
  await page.route("**/api/mining/explore/crops/preview", (route) => route.fulfill({
    status: 422, json: { detail: "This image has no data inside your AOI." },
  }));
  await drawArea(page);
  await rows(page).first().click();
  await expect(toasts(page).getByRole("alert")).toContainText("This image has no data inside your AOI.");
  await expect(page.getByText("Cropping image…")).toHaveCount(0);
  expect(await layersOn(map(page))).not.toContain("explore-image");
});

test("a slow crop of an earlier image is ignored", async ({ page }) => {
  await openExplore(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/explore/crops/preview", async (route) => {
    if (route.request().postDataJSON().id === "NEWEST") await held;
    await route.fulfill({ body: PIXEL, contentType: "image/png" }).catch(() => undefined);
  });
  await drawArea(page);
  await rows(page).nth(0).click();
  await expect(page.getByText("Cropping image…")).toBeVisible();
  await rows(page).nth(1).click();
  await expect.poll(() => layersOn(map(page))).toContain("explore-image");
  const shown = await imagesOn(map(page));
  release();
  await page.waitForTimeout(600);
  expect(await imagesOn(map(page))).toEqual(shown);
});

test("a point can't be cropped to, so its images are shown in full and saved without cropping", async ({ page }) => {
  await openExplore(page);
  const crops: string[] = [];
  page.on("request", (request) => { if (request.url().includes("/explore/crops")) crops.push(request.url()); });
  await page.route("**/api/mining/explore/areas", (route) => (route.request().method() === "POST"
    ? route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), id: "area-1", updated_at: "2026-11-30T00:00:00Z" } })
    : route.fulfill({ json: [] })));
  await chooseTool(page, "Point");
  const box = (await map(page).boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.5);
  await expect(switcher(page, /^All \(3\)$/)).toBeVisible();
  await rows(page).first().click();
  await expect.poll(async () => (await imagesOn(map(page))).join()).toContain("item=NEWEST");
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("A point has no outline to crop to");
  await dialog.getByLabel("Name").fill("Point");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByText("Saved “Point”.")).toBeVisible();
  expect(crops).toEqual([]);
});

test("saving crops every image first, and only then saves the AOI", async ({ page }) => {
  await openExplore(page);
  const steps: string[] = [];
  const outlines: unknown[] = [];
  const waiting: (() => void)[] = [];
  await page.route("**/api/mining/explore/crops", async (route) => {
    const { id, geometry } = route.request().postDataJSON();
    outlines.push(geometry);
    await new Promise<void>((resolve) => { waiting.push(resolve); });
    steps.push(`crop ${id}`);
    await route.fulfill({ json: { crop: "a".repeat(32) } });
  });
  let saved: { geometry: unknown } | undefined;
  await page.route("**/api/mining/explore/areas", (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: [] });
    steps.push("save");
    saved = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { ...saved, id: "area-1", updated_at: "2026-11-30T00:00:00Z" } });
  });
  await drawArea(page);
  for (const i of [0, 1, 2]) await rows(page).nth(i).click();
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Crops 3 selected images to your AOI");
  await dialog.getByLabel("Name").fill("North pit");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => waiting.length).toBe(3);
  await expect(dialog.getByRole("status")).toHaveText("Cropping 1 of 3…");
  await page.keyboard.press("Escape"); // doesn't hide the progress
  await expect(dialog).toBeVisible();
  waiting[0]();
  await expect(dialog.getByRole("status")).toHaveText("Cropping 2 of 3…");
  expect(steps).toHaveLength(1);
  waiting[1]();
  waiting[2]();
  await expect(toasts(page).getByText("Saved “North pit”.")).toBeVisible();
  expect(steps.slice(0, 3).sort()).toEqual(["crop CLEAR", "crop NEWEST", "crop OLDEST"]);
  expect(steps.slice(3)).toEqual(["save"]);
  for (const outline of outlines) expect(outline).toEqual(saved!.geometry);
});

test("if some images can't be cropped, nothing is saved until they're removed, and saving can be cancelled", async ({ page }) => {
  await openExplore(page);
  let saves = 0;
  let hold = false;
  await page.route("**/api/mining/explore/crops", async (route) => {
    if (hold) return; // never answered
    if (route.request().postDataJSON().id !== "CLEAR") return route.fulfill({ json: { crop: "a".repeat(32) } });
    return route.fulfill({ status: 422, json: { detail: "This image has no data inside your AOI." } });
  });
  await page.route("**/api/mining/explore/areas", (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: [] });
    saves += 1;
    return route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), id: "area-1", updated_at: "2026-11-30T00:00:00Z" } });
  });
  await drawArea(page);
  for (const i of [0, 1, 2]) await rows(page).nth(i).click();
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("North pit");

  hold = true;
  await dialog.getByRole("button", { name: "Save" }).click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByRole("status")).toHaveCount(0);
  await expect(toasts(page).getByRole("alert")).toHaveCount(0);
  expect(saves).toBe(0);

  hold = false;
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByRole("alert")).toContainText("1 of 3 images couldn't be cropped, so the AOI wasn't saved.");
  await expect(toasts(page).getByRole("alert")).toContainText("Oct 1, 2026: This image has no data inside your AOI.");
  expect(saves).toBe(0);
  await dialog.getByRole("button", { name: "Remove the image that couldn't be cropped" }).click();
  await expect(dialog).toContainText("Crops 2 selected images");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByText("Saved “North pit”.")).toBeVisible();
  expect(saves).toBe(1);
  await expect(sidebar(page).getByText("Create an AOI", { exact: true })).toBeVisible(); // saved without the removed image, then cleared
});

test("with an AOI, exporting saves the cropped image", async ({ page }) => {
  await openExplore(page);
  await drawArea(page);
  await rows(page).first().hover();
  await sidebar(page).getByRole("button", { name: /^More for/ }).first().click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Export cropped image" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("NEWEST_cropped.png");
  expect(await readFile(await file.path())).toEqual(PIXEL);
});

test("a newly saved AOI can be opened straight away, then analysed", async ({ page }) => {
  await openExplore(page);
  const saved: Record<string, unknown>[] = [];
  const started: Record<string, unknown>[] = [];
  await page.route(/\/api\/mining\/explore\/areas(\/[^/]+)?$/, (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: saved });
    saved.push({ ...route.request().postDataJSON(), id: "area-1", updated_at: "2026-11-30T00:00:00Z" });
    return route.fulfill({ status: 201, json: saved[0] });
  });
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [FOUND[0]], missing: [] } }));
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    started.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: "stand-in" } });
  });
  await page.getByTestId("aoi-file").setInputFiles({
    name: "small.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ type: "Polygon", coordinates: [[[82.5, 22.3], [82.54, 22.3], [82.54, 22.34], [82.5, 22.34], [82.5, 22.3]]] })),
  });
  await expect(switcher(page, /^All \(3\)$/)).toBeVisible();
  await rows(page).first().click();
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("open the saved AOI and choose Run analysis");
  await dialog.getByLabel("Name").fill("North pit");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByText("Saved “North pit”.")).toBeVisible();
  expect(started).toEqual([]); // saving doesn't start one

  await toasts(page).getByRole("button", { name: "Open AOI" }).click();
  await expect(page).toHaveURL(/\?aoi=area-1&tool=scenes$/);
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await dialog.getByRole("button", { name: "Run analysis" }).click();
  await expect(toasts(page).getByRole("alert")).toHaveText("stand-in");
  expect(started).toEqual([expect.objectContaining({ site_name: "North pit", aoi_geojson: saved[0].geometry })]);
});

test("an AOI is saved, Explore starts again, and the saved AOI can be updated", async ({ page }) => {
  await openExplore(page);
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  let fail = true;
  await page.route(/\/api\/mining\/explore\/areas(\/[^/]+)?$/, (route) => {
    const saved = sent.length ? [{ ...sent.at(-1)!.body, id: "area-1", updated_at: "2026-11-30T00:00:00Z" }] : [];
    if (route.request().method() !== "POST") return route.fulfill({ json: saved });
    if (fail) return route.fulfill({ status: 503, json: { detail: "stand-in save error" } });
    const body = route.request().postDataJSON();
    sent.push({ url: new URL(route.request().url()).pathname, body });
    return route.fulfill({ status: 201, json: { ...body, id: "area-1", updated_at: "2026-11-30T00:00:00Z" } });
  });
  await drawArea(page);
  await rows(page).first().click();
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("This AOI is too large to analyse: the limit is 150 km²."); // but it can be saved
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await dialog.getByLabel("Name").fill("North pit");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByRole("alert")).toHaveText("stand-in save error");
  fail = false;
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(toasts(page).getByText("Saved “North pit”.")).toBeVisible();
  expect(sent[0].url).toBe("/api/mining/explore/areas");
  expect(sent[0].body).toMatchObject({
    name: "North pit", satellite: "sentinel-2", max_cloud: 100, frequency: "all", frequency_days: null, geometry: { type: "Polygon" },
    images: [{ satellite: "sentinel-2", id: "NEWEST" }],
  });

  // Ready for the next AOI. Only the message is left, with a way to open this one.
  await expect(sidebar(page).getByText("Create an AOI", { exact: true })).toBeVisible();
  await expect(areaActions(page)).toHaveCount(0);
  await expect(switcher(page, /^Selected/)).toHaveCount(0);
  await expect.poll(() => areaLayers(page)).toBe(0);
  await expect(toasts(page).getByRole("button", { name: "Open AOI" })).toBeVisible();

  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [FOUND[0]], missing: [] } }));
  await sidebar(page).getByText("Saved areas (1)").click();
  await sidebar(page).getByRole("button", { name: /^North pit/ }).click();
  await expect(switcher(page, /^Selected \(1\)$/)).toBeChecked();
  await switcher(page, /^All/).click();
  await rows(page).nth(1).click();
  await sidebar(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog.getByLabel("Name")).toHaveValue("North pit");
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1].url).toBe("/api/mining/explore/areas/area-1");
  expect(sent[1].body.images).toHaveLength(2);
  await expect(sidebar(page).getByText("Create an AOI", { exact: true })).toBeVisible(); // it starts again after updating too
});

test("a saved area reopens with its filters and images, and missing images are explained", async ({ page }) => {
  const searches = await openExplore(page, {
    areas: [{
      id: "area-1", name: "North pit", geometry: FOOTPRINT, satellite: "landsat-8-9", start_date: "2025-01-01",
      end_date: "2025-06-30", max_cloud: 30, frequency: "custom", frequency_days: 21, updated_at: "2026-11-30T00:00:00Z",
      images: [{ satellite: "sentinel-2", id: "OLDEST" }, { satellite: "sentinel-2", id: "GONE" }],
    }],
  });
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [FOUND[2]], missing: ["GONE"] } }));
  await sidebar(page).getByText("Saved areas (1)").click();
  await sidebar(page).getByRole("button", { name: /North pit/ }).click();
  await expect(switcher(page, /^Selected \(1\)$/)).toBeChecked();
  await expect(toasts(page).getByText("No longer in the catalogue: GONE")).toBeVisible();
  await expect.poll(() => searches.at(-1)).toEqual({
    geometry: FOOTPRINT, satellite: "landsat-8-9", start_date: "2025-01-01", end_date: "2025-06-30", max_cloud: 30,
    frequency: "custom", frequency_days: 21,
  });
  await expect(frequency(page)).toHaveText("Custom");
  await expect(filters(page).getByLabel("Number of days")).toHaveValue("21");
  await expect(satellite(page)).toHaveText("Landsat 8-9");
});

test("loading, errors, no results and too many results are explained", async ({ page }) => {
  await openExplore(page, { reply: { images: FOUND, truncated: true, checked: 3 } });
  await expect(sidebar(page).getByText("Too many results to display. Showing the newest 3.")).toBeVisible();

  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/mining/explore/search", async (route) => {
    await held;
    await route.fulfill({ status: 502, json: { detail: "stand-in search error" } });
  });
  await choose(page, satellite(page), "Landsat 8-9");
  await expect(sidebar(page).locator(".image-skeleton")).toHaveCount(6);
  release();
  await expect(toasts(page).getByRole("alert")).toContainText("The images couldn't be loaded. stand-in search error");
  await expect(sidebar(page).getByRole("alert")).toHaveCount(0); // a toast, not a box in the sidebar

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
  await choose(page, satellite(page), "Landsat 8-9");
  await expect.poll(() => waiting).toBe(true);
  await choose(page, satellite(page), "Sentinel-1 (RTC)");
  await expect(rows(page)).toHaveAttribute("title", "FRESH");
  release();
  await page.waitForTimeout(500);
  await expect(rows(page)).toHaveAttribute("title", "FRESH");
});

test("Explore keeps its AOI while other sections are open, and never starts an analysis", async ({ page }) => {
  let jobs = 0;
  await page.route("**/api/mining/jobs", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    jobs += 1;
    return route.fulfill({ status: 422, json: { detail: "stand-in" } });
  });
  const searches = await openExplore(page);
  await drawArea(page);
  await rows(page).first().click();
  const explored = await page.getByTestId("explore-area-size").textContent();
  const sent = searches.length;

  await tab(page, "AOIs").click();
  await expect.poll(() => areaLayers(page)).toBe(0);
  await expect(areaActions(page)).toHaveCount(0);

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
  await areaActions(page).scrollIntoViewIfNeeded();
  for (const name of ["Info", "Download", "Discard", "Save"]) {
    await expect(areaActions(page).getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  expect(await overflowsSideways(page)).toBe(false);
  await sidebar(page).getByRole("button", { name: "Filters" }).click();
  await expect(filters(page)).toBeVisible();
  await dates(page).click();
  await expect(calendar(page).getByRole("grid")).toHaveCount(1); // one month at a time
  await expect(calendar(page)).toBeInViewport({ ratio: 1 });
});
