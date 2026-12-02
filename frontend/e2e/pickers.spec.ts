import type { Page } from "@playwright/test";

import { choose, chooseDate, dateButton, expect, optionsIn, overflowsSideways, showMonth, test } from "./helpers";

const calendar = (page: Page, label: string) => page.getByRole("dialog", { name: `Choose ${label}` });
const day = (page: Page, date: string) => page.locator(`button[data-day="${date}"]`);
const combobox = (page: Page, name: string) => page.getByRole("combobox", { name });

/** Opens the analysis form for a saved AOI whose dates go past today, so its target date is today. */
async function openRun(page: Page) {
  const geometry = { type: "Polygon", coordinates: [[[82.5, 22.3], [82.54, 22.3], [82.54, 22.34], [82.5, 22.34], [82.5, 22.3]]] };
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [], missing: [] } }));
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [{
    id: "area-1", name: "North pit", geometry, satellite: "sentinel-2", start_date: "2020-01-01", end_date: "2099-01-01",
    max_cloud: 100, frequency: "all", frequency_days: null, updated_at: "2026-11-30T08:00:00Z", images: [],
  }] }));
  await page.goto("/mining?aoi=area-1");
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await expect(dateButton(page, "Target date")).toBeVisible();
}

/** Opens Agriculture's Run assessment form for the Beed demo parcel. `jobs` can replace the parcels list. */
async function openAgriForm(page: Page) {
  const jobs: { job_id: string; case_id?: string }[] = await (await page.request.get("/api/agri/jobs?limit=500")).json();
  const beed = jobs.find((j) => j.case_id === "beed_soybean_2023")!;
  await page.goto(`/agriculture?job=${beed.job_id}`);
  await page.locator("#agri-sidebar").getByRole("button", { name: "Run assessment" }).click();
  const form = page.getByRole("dialog", { name: "Run assessment" });
  await expect(form.getByRole("combobox", { name: "Crop" })).toBeVisible();
  return form;
}

async function openFilter(page: Page) {
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [] }));
  await page.goto("/mining");
  await expect(page.locator(".aoi-row").first()).toBeVisible();
  await page.getByRole("button", { name: "Filter" }).click();
  return page.getByRole("dialog", { name: "Filter" });
}

test("neither app uses the browser's own dropdowns or date fields", async ({ page }) => {
  // Radix adds a hidden list to dropdowns in forms, for submitting them. Nobody can see or reach it.
  const own = () => page.locator('select:not([aria-hidden="true"]), input[type="date"]').count();
  await openAgriForm(page);
  expect(await own()).toBe(0);
  await dateButton(page, "Target date").click();
  await expect(calendar(page, "target date")).toBeVisible();
  expect(await own()).toBe(0);
  await openRun(page);
  expect(await own()).toBe(0);
  await openFilter(page);
  expect(await own()).toBe(0);
});

test("dropdowns show their value straight away, and work with the keyboard", async ({ page }) => {
  await openAgriForm(page);
  const crop = combobox(page, "Crop");
  expect(await optionsIn(page, crop)).toEqual(["Soybean (Kharif)", "Cotton (Kharif)", "Sugarcane", "Wheat (Rabi)"]);
  await expect(crop).toHaveText("Soybean (Kharif)"); // Escape keeps the old value
  await expect(crop).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "Soybean (Kharif)" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("option", { name: "Cotton (Kharif)" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(crop).toHaveText("Cotton (Kharif)");
  await crop.press("w"); // typing finds an option
  await expect(crop).toHaveText("Wheat (Rabi)");
});

test("dates can be chosen with the keyboard, and focus goes back to the field", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  await openRun(page);
  const target = dateButton(page, "Target date");
  await expect(target).toHaveAccessibleName("Target date: 15 Nov 2026");
  await target.press("Enter");
  await expect(day(page, "11/15/2026")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(target).toHaveText("14 Nov 2026");
  await expect(target).toBeFocused();

  await target.press("Enter");
  const month = calendar(page, "target date").getByRole("combobox", { name: "Choose the Month" });
  await month.press("Enter");
  await page.getByRole("option", { name: "Aug", exact: true }).press("Enter");
  await expect(month).toHaveText("Aug");
  await expect(month).toBeFocused(); // it isn't replaced when the month changes
  await month.press("Enter");
  await page.keyboard.press("Escape"); // only closes the list
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(calendar(page, "target date")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar(page, "target date")).toHaveCount(0);
  await expect(target).toHaveText("14 Nov 2026"); // looking at another month doesn't change the date
  await expect(page.getByRole("dialog", { name: /^Run / })).toBeVisible(); // Escape only closed the calendar
});

test("the page still loads without errors long after it was built, with today's date", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2027-03-20T12:00:00Z")); // page errors fail every test
  await openRun(page);
  await expect(dateButton(page, "Target date")).toHaveText("20 Mar 2027");
  await expect(dateButton(page, "Baseline date")).toHaveText("1 Jan 2020");
  expect(await (await page.request.get("/mining")).text()).not.toContain("Target date: ");
  await openAgriForm(page);
});

test("a calendar's list stays open when the page updates", async ({ page }) => {
  // A running job makes the page poll the list, and the second reply is held until the calendar's list is open.
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  const real = await (await page.request.get("/api/agri/jobs?limit=500")).json();
  const running = { ...real[0], job_id: "00000000-0000-4000-8000-0000000000aa", aoi_key: "running", status: "RUNNING" };
  let calls = 0;
  await page.route("**/api/agri/jobs?limit=500", async (route) => {
    if (calls++ > 0) await held;
    await route.fulfill({ json: [running, ...real] });
  });
  await openAgriForm(page);
  await dateButton(page, "Baseline date").click();
  const open = calendar(page, "baseline date");
  await open.locator('[data-slot="calendar"]').evaluate((el) => { el.dataset.original = "yes"; });
  await open.getByRole("combobox", { name: "Choose the Year" }).click();
  await expect(page.getByRole("option", { name: "2023" })).toBeFocused();
  const reply = page.waitForResponse("**/api/agri/jobs?limit=500");
  release();
  await reply;
  await page.waitForTimeout(500);
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect(page.locator('[data-original="yes"]')).toHaveCount(1); // the calendar wasn't replaced
  await page.getByRole("option", { name: "2020" }).click();
  await expect(open.getByRole("combobox", { name: "Choose the Year" })).toHaveText("2020");
});

test("choosing the same date again keeps it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  await openRun(page);
  await dateButton(page, "Target date").click();
  await day(page, "11/15/2026").click();
  await expect(dateButton(page, "Target date")).toHaveText("15 Nov 2026");
  await expect(calendar(page, "target date")).toHaveCount(0);
});

test("only dates with images can be chosen, and an unused baseline can't be changed", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  await openRun(page);
  await dateButton(page, "Target date").click();
  await expect(day(page, "11/15/2026")).toBeEnabled();
  await expect(day(page, "11/16/2026")).toBeDisabled();
  const years = calendar(page, "target date").getByRole("combobox", { name: "Choose the Year" });
  expect(await optionsIn(page, years)).toEqual(Array.from({ length: 10 }, (_, i) => String(2017 + i)));
  await showMonth(page, calendar(page, "target date"), 2017, 3);
  await expect(day(page, "3/27/2017")).toBeDisabled();
  await expect(day(page, "3/28/2017")).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByLabel("Compare with a baseline date").uncheck();
  await expect(dateButton(page, "Baseline date")).toBeDisabled();
  await page.getByLabel("Compare with a baseline date").check();

  await openAgriForm(page);
  await dateButton(page, "Baseline date").click();
  await showMonth(page, calendar(page, "baseline date"), 2017, 4);
  await expect(day(page, "4/1/2017")).toBeEnabled();
});

test("the AOI filter stays open around its lists and calendars, and its dates limit each other and can be cleared", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-11-15T12:00:00Z"));
  const filter = await openFilter(page);
  await choose(page, filter.getByRole("combobox", { name: "Type" }), "Analysis");
  await expect(filter).toBeVisible();
  await expect(dateButton(filter, "From")).toHaveText("Any date");
  await chooseDate(page, filter, "From", "2026-02-10");
  await expect(filter).toBeVisible();

  await dateButton(filter, "To").click();
  await showMonth(page, calendar(page, "to"), 2026, 2);
  await expect(day(page, "2/9/2026")).toBeDisabled(); // before From
  await expect(calendar(page, "to").getByRole("button", { name: "Clear date" })).toHaveCount(0); // there's nothing to clear
  await day(page, "2/10/2026").click();
  await expect(dateButton(filter, "To")).toHaveText("10 Feb 2026");
  await expect(calendar(page, "to")).toHaveCount(0);
  await dateButton(filter, "From").click();
  await expect(day(page, "2/11/2026")).toBeDisabled(); // after To
  await calendar(page, "from").getByRole("button", { name: "Clear date" }).click();
  await expect(dateButton(filter, "From")).toHaveText("Any date");
  await expect(filter).toBeVisible();
  await filter.getByRole("button", { name: "Clear filters" }).click();
  await expect(dateButton(filter, "To")).toHaveText("Any date");
  await expect(filter.getByRole("combobox", { name: "Type" })).toHaveText("All types");
});

for (const timezoneId of ["Pacific/Honolulu", "Asia/Kolkata", "Pacific/Auckland"]) {
  test.describe(`in ${timezoneId}`, () => {
    test.use({ timezoneId });
    test("the date clicked is the date sent", async ({ page }) => {
      let sent: { baseline_date?: string; crop_type?: string } = {};
      await page.route("**/api/agri/assess", (route) => {
        sent = route.request().postDataJSON();
        return route.fulfill({ status: 422, json: { detail: "stand-in" } });
      });
      const form = await openAgriForm(page);
      await chooseDate(page, form, "Baseline date", "2023-07-01");
      await expect(dateButton(form, "Baseline date")).toHaveText("1 Jul 2023");
      await choose(page, form.getByRole("combobox", { name: "Crop" }), "Sugarcane");
      await form.getByRole("button", { name: "Run assessment" }).click();
      await expect.poll(() => sent).toMatchObject({ baseline_date: "2023-07-01", crop_type: "sugarcane" });
    });
  });
}

test("lists and calendars fit on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const open of [() => openAgriForm(page), () => openRun(page)]) {
    await open();
    for (const label of ["Baseline date", "Target date"]) {
      await dateButton(page, label).click();
      const box = (await calendar(page, label.toLowerCase()).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
      await page.keyboard.press("Escape");
      await expect(calendar(page, label.toLowerCase())).toHaveCount(0);
    }
    expect(await overflowsSideways(page)).toBe(false);
  }
});
