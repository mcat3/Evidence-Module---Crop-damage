import type { Page } from "@playwright/test";

import { choose, expect, imagesOn, optionsIn, test, toasts } from "./helpers";

/**
 * Explore in Agriculture (the user's request, 2026-12-03). Searches, crops, saved parcels and map tiles are stand-ins, so
 * nothing is sent to the catalogue or saved. Assessments are refused by a stand-in, so none is started.
 */

const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const IMAGES = "https://planetarycomputer.microsoft.com/api/data/v1/item";
const sidebar = (page: Page) => page.locator("#agri-sidebar");
const map = (page: Page) => page.locator(".agri-map");
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });
const rows = (page: Page) => sidebar(page).locator("#section-explore .image-item");
const areaActions = (page: Page) => sidebar(page).getByRole("group", { name: "AOI actions" });
const assessDialog = (page: Page) => page.getByRole("dialog", { name: "Run assessment" });

// Near the Beed demo, but not its outline, so it's its own parcel.
const OUTLINE = { type: "Polygon", coordinates: [[[75.75, 18.97], [75.752, 18.97], [75.752, 18.972], [75.75, 18.972], [75.75, 18.97]]] };
const FOOTPRINT = { type: "Polygon", coordinates: [[[75, 18], [76, 18], [76, 19], [75, 19], [75, 18]]] };
const S2_JUL = "S2B_MSIL2A_20230710T051659_R062_T43QEB";
const S2_SEP = "S2B_MSIL2A_20230901T052649_R105_T43QEB";
const S1_NEAR = "S1A_IW_GRDH_1SDV_20230905T004700_rtc";
const S1_FAR = "S1A_IW_GRDH_1SDV_20230922T005506_rtc";

const image = (id: string, date: string, satellite: "sentinel-2" | "sentinel-1", cloud: number | null) => ({
  id, satellite, date, cloud, geometry: FOOTPRINT, collection: satellite === "sentinel-2" ? "Sentinel-2" : "Sentinel-1 (RTC)",
  platform: satellite === "sentinel-2" ? "Sentinel-2B" : "Sentinel-1A", gsd: 10, bands: satellite === "sentinel-2" ? 12 : 2,
  sun_azimuth: null, sun_elevation: null, off_nadir: null, max_zoom: 14, credit: "Stand-in credit",
  thumbnail: `${IMAGES}/preview.jpg?item=${id}`, export: `${IMAGES}/preview.jpg?item=${id}&max_size=1024`,
  tiles: `${IMAGES}/tiles/{z}/{x}/{y}?item=${id}`,
});
const FOUND = [image(S2_SEP, "2023-09-01T05:26:49Z", "sentinel-2", 28), image(S2_JUL, "2023-07-10T05:16:59Z", "sentinel-2", 56)];
const RADAR = [image(S1_FAR, "2023-09-22T00:55:06Z", "sentinel-1", null), image(S1_NEAR, "2023-09-05T00:47:00Z", "sentinel-1", null)];

const savedArea = (images: { satellite: string; id: string }[], name = "North field") => ({
  id: "area-1", name, geometry: OUTLINE, satellite: "sentinel-2", start_date: "2023-07-01", end_date: "2023-09-30",
  max_cloud: 100, frequency: "all", frequency_days: null, images, created_at: "2026-12-03T00:00:00Z",
  updated_at: "2026-12-03T00:00:00Z", aoi_key: "saved-key", area_ha: 4.6, lat: 18.971, lon: 75.751,
});

/** Stand-ins for Agriculture's Explore. `areas` is what the saved parcels list says, and saving adds to it. */
async function standIns(page: Page, areas: Record<string, unknown>[] = []) {
  const sent = { searches: [] as Record<string, unknown>[], crops: [] as Record<string, unknown>[], mining: 0 };
  await page.route("https://planetarycomputer.microsoft.com/**", (route) => route.fulfill({
    body: PIXEL, contentType: "image/png", headers: { "access-control-allow-origin": "*" },
  }));
  await page.route("**/api/mining/explore/**", (route) => {
    sent.mining += 1;
    return route.fulfill({ status: 500, json: { detail: "Agriculture must not use Mining's Explore" } });
  });
  await page.route("**/api/agri/explore/search", (route) => {
    sent.searches.push(route.request().postDataJSON());
    const { satellite } = route.request().postDataJSON();
    return route.fulfill({ json: { images: satellite === "sentinel-1" ? RADAR : FOUND, truncated: false, checked: 2 } });
  });
  await page.route("**/api/agri/explore/crops/preview", (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/agri/explore/crops", (route) => {
    sent.crops.push(route.request().postDataJSON());
    return route.fulfill({ json: { crop: "c".repeat(32), cropped_by: null } });
  });
  await page.route(/\/api\/agri\/explore\/crops\/[0-9a-f]{32}$/, (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route(/\/api\/agri\/explore\/areas\/area-1\/images\//, (route) => route.fulfill({ body: PIXEL, contentType: "image/png" }));
  await page.route("**/api/agri/explore/areas", (route) => {
    if (route.request().method() !== "POST") return route.fulfill({ json: areas });
    const body = route.request().postDataJSON();
    const saved = { ...savedArea(body.images, body.name), geometry: body.geometry };
    areas.unshift(saved);
    return route.fulfill({ status: 201, json: saved });
  });
  await page.route("**/api/agri/explore/images", (route) => {
    const { images } = route.request().postDataJSON() as { images: { id: string }[] };
    const all = [...FOUND, ...RADAR];
    return route.fulfill({ json: {
      images: images.flatMap(({ id }) => all.filter((each) => each.id === id).map((each) => ({ ...each, crop: "c".repeat(32) }))),
      missing: [],
    } });
  });
  return sent;
}

test("Explore is Agriculture's first section, and offers only the satellites the assessment reads", async ({ page }) => {
  const sent = await standIns(page);
  await page.goto("/agriculture");
  await expect(page.getByRole("tablist", { name: "Agriculture tools" }).getByRole("tab").first()).toHaveAccessibleName("Explore");
  await page.waitForTimeout(500);
  expect(sent.searches).toHaveLength(0); // nothing is searched until Explore is opened
  await tab(page, "Explore").click();
  await expect(page).toHaveURL(/\?explore=1$/);
  await expect.poll(() => sent.searches.length).toBe(1);
  expect(sent.searches[0]).toMatchObject({ satellite: "sentinel-2", geometry: { type: "Polygon" } });
  await expect(rows(page)).toHaveCount(2);

  const satellite = page.getByRole("region", { name: "Image filters" }).getByRole("combobox", { name: "Satellites" });
  expect(await optionsIn(page, satellite)).toEqual(["Sentinel-2", "Sentinel-1 (RTC)"]);
  // A parcel needs an outline, so there's no Point tool.
  const create = sidebar(page).getByRole("group", { name: "Create an AOI" });
  expect(await create.getByRole("button").evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")))).toEqual(
    ["Rectangle", "Circle", "Polygon", "Upload"]);
  expect(sent.mining).toBe(0);

  // Leaving and coming back keeps Explore as it was; the link opens it.
  await tab(page, "Parcels").click();
  await expect(page.locator(".parcel-table")).toBeVisible();
  await page.goto("/agriculture?explore=1");
  await expect(rows(page)).toHaveCount(2);
});

test("a parcel saved in Explore crops its images, is listed, and opens with them and their indices", async ({ page }) => {
  const sent = await standIns(page);
  await page.goto("/agriculture?explore=1");
  await page.getByTestId("aoi-file").setInputFiles({
    name: "field.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(OUTLINE)),
  });
  await expect(areaActions(page)).toBeVisible();
  for (const i of [0, 1]) await rows(page).nth(i).click();
  await areaActions(page).getByRole("button", { name: "Save" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("It doesn't start an assessment.");
  await expect(dialog).toContainText("choose Run assessment, where you choose which of these images it reads");
  await dialog.getByLabel("Name").fill("North field");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(toasts(page).getByText("Saved “North field”.")).toBeVisible();
  expect(sent.crops.map(({ id }) => id).sort()).toEqual([S2_SEP, S2_JUL].sort());

  await toasts(page).getByRole("button", { name: "Open AOI" }).click();
  await expect(page).toHaveURL(/\?parcel=saved-key$/);
  const runs = sidebar(page).getByRole("region", { name: "Assessments" });
  await expect(runs.getByRole("heading", { name: "North field" })).toBeVisible();
  await expect(runs).toContainText("No assessments of this parcel yet.");
  const saved = sidebar(page).getByRole("list", { name: "Saved images" }).locator(".image-item");
  await expect(saved).toHaveCount(2);

  // An image is shown cropped to the parcel, then as an index with its scale.
  await saved.first().click();
  await expect.poll(() => imagesOn(map(page))).toContainEqual(expect.stringContaining("/api/agri/explore/crops/"));
  await choose(page, sidebar(page).getByRole("combobox", { name: "Show on the map" }), "NDVI");
  await expect.poll(async () => (await imagesOn(map(page))).join(" ")).toMatch(/\/api\/agri\/explore\/areas\/area-1\/images\/sentinel-2\/.+\/ndvi\?v=/);
  await expect(sidebar(page).getByRole("group", { name: "NDVI scale" })).toContainText("The assessment uses it as ndvi_target.");
  expect(sent.mining).toBe(0);

  // The table lists it, with its images and no assessment yet.
  await tab(page, "Parcels").click();
  const row = page.locator('.parcel-table [data-parcel="saved-key"]');
  await expect(row).toContainText("North field");
  await expect(row).toContainText("2 images");
  await expect(row.locator('[data-column="crop"]')).toHaveText("—");
  await expect(row.getByTitle("Not assessed yet")).toBeAttached();
});

test("Run assessment reads the images chosen for the parcel", async ({ page }) => {
  await standIns(page, [savedArea([...FOUND, ...RADAR].map(({ satellite, id }) => ({ satellite, id })))]);
  const assessed: Record<string, unknown>[] = [];
  await page.route("**/api/agri/assess", (route) => {
    assessed.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: [{ loc: ["body", "aoi"], msg: "stand-in reply" }] } });
  });
  await page.goto("/agriculture?parcel=saved-key");
  await expect(sidebar(page).getByRole("list", { name: "Saved images" }).locator(".image-item")).toHaveCount(4);
  await sidebar(page).getByRole("button", { name: "Run assessment" }).click();
  const form = assessDialog(page);

  // Sentinel-2 starts as the oldest and newest images, which set the dates.
  await expect(form.getByRole("combobox", { name: "Baseline image" })).toContainText("10 Jul 2023");
  await expect(form.getByRole("combobox", { name: "Target image" })).toContainText("1 Sept 2023");
  await expect(form).toContainText("the image's date");
  await expect(form).toContainText("no other image is used instead");
  await expect(form.getByRole("combobox", { name: "Target radar" })).toContainText("Search near the date");

  // A radar image too far from its date is refused before anything is sent.
  await choose(page, form.getByRole("combobox", { name: "Target radar" }), "22 Sept 2023 · Sentinel-1A");
  await expect(form.getByRole("alert")).toHaveText("The target radar image must be within 12 days of the target date.");
  await expect(form.getByRole("button", { name: "Run assessment" })).toBeDisabled();
  await choose(page, form.getByRole("combobox", { name: "Target radar" }), "5 Sept 2023 · Sentinel-1A");
  await form.getByRole("button", { name: "Run assessment" }).click();
  await expect.poll(() => assessed.length).toBe(1);
  expect(assessed[0]).toMatchObject({
    baseline_date: "2023-07-10", target_date: "2023-09-01",
    chosen_scenes: { "sentinel-2": { baseline: S2_JUL, target: S2_SEP }, "sentinel-1": { target: S1_NEAR } },
  });
  expect(assessed[0].chosen_scenes).not.toHaveProperty(["sentinel-1", "baseline"]);

  // Searching by date for the baseline brings its date picker back, and sends no baseline image.
  await sidebar(page).getByRole("button", { name: "Run assessment" }).click();
  await choose(page, form.getByRole("combobox", { name: "Baseline image" }), "Search near the date");
  await expect(form.getByRole("button", { name: /^Baseline date: / })).toBeVisible();
  await form.getByRole("button", { name: "Run assessment" }).click();
  await expect.poll(() => assessed.length).toBe(2);
  expect(assessed[1]).toMatchObject({ target_date: "2023-09-01", chosen_scenes: { "sentinel-2": { target: S2_SEP } } });
  expect(assessed[1].chosen_scenes).not.toHaveProperty(["sentinel-2", "baseline"]);
});

test("the evidence says which images were chosen in Explore, and shows their crops", async ({ page }) => {
  await standIns(page);
  await page.route("**/api/agri/evidence/*/json", async (route) => {
    const reply = await route.fetch();
    const envelope = await reply.json();
    const { sentinel2 } = envelope.package.evidence.provenance;
    sentinel2.target.selection = "chosen";
    sentinel2.baseline.selection = "pipeline";
    return route.fulfill({ response: reply, json: envelope });
  });
  await page.goto("/agriculture?demo=beed");
  const optical = page.getByTestId("evidence").getByRole("group", { name: "Sentinel-2 L2A (optical)" });
  await expect(optical).toContainText("Chosen in Explore");
  await expect(optical).toContainText("Picked by the assessment");
  await expect(optical.locator("img.chosen-crop")).toHaveAttribute("src", /\/api\/agri\/explore\/crops\/c{32}$/);
  await expect(page.getByTestId("evidence")).toContainText("no other image is used instead");
});
