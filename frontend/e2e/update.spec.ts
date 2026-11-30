import type { Page } from "@playwright/test";

import { choose, drawRectangle, expect, test } from "./helpers";

const notice = (page: Page) => page.getByRole("status", { name: "Site update" });
const button = (page: Page, name: string) => notice(page).getByRole("button", { name, exact: true });
const AREA = { type: "Polygon", coordinates: [[[82.5, 22.3], [82.54, 22.3], [82.54, 22.34], [82.5, 22.34], [82.5, 22.3]]] };

/** The site seems up to date until `update` is called. Coming back to the tab makes it check. */
async function standInVersion(page: Page) {
  let updated = false;
  await page.route("**/api/version", (route) => (updated ? route.fulfill({ json: { version: "a-newer-build" } }) : route.continue()));
  return {
    update: async () => {
      updated = true;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await expect(notice(page)).toContainText("A new version of Solaris is available.");
    },
    /** The refreshed page gets the new build, so it's up to date again. */
    finish: () => { updated = false; },
  };
}

/** Set on the page, so it's gone after a refresh. */
const mark = (page: Page) => page.evaluate(() => { (window as { marked?: boolean }).marked = true; });
const isMarked = (page: Page) => page.evaluate(() => !!(window as { marked?: boolean }).marked);

async function standInExplore(page: Page) {
  const image = {
    id: "IMAGE", satellite: "sentinel-2", date: "2026-11-25T05:00:00Z", cloud: 5, geometry: AREA, collection: "Sentinel-2",
    platform: "Sentinel-2B", gsd: 10, bands: 12, sun_azimuth: null, sun_elevation: null, off_nadir: null, max_zoom: 14,
    credit: "Credit", thumbnail: "/sputnik.svg", export: "/sputnik.svg", tiles: "/sputnik.svg?{z}/{x}/{y}",
  };
  await page.route("**/api/mining/explore/search", (route) => route.fulfill({ json: { images: [image], truncated: false, checked: 1 } }));
  await page.route("**/api/mining/explore/crops/preview", (route) => route.fulfill({ status: 422, json: { detail: "stand-in" } }));
  await page.route("**/api/mining/explore/crops", (route) => route.fulfill({ json: { crop: "a".repeat(32) } }));
  await page.route("**/api/mining/explore/images", (route) => route.fulfill({ json: { images: [image], missing: [] } }));
  await page.route("**/api/mining/explore/areas", (route) => (route.request().method() === "POST"
    ? route.fulfill({ status: 201, json: { ...route.request().postDataJSON(), id: "area-1", updated_at: "2026-11-30T00:00:00Z" } })
    : route.fulfill({ json: [] })));
}

const upload = (page: Page) => page.getByTestId("aoi-file").setInputFiles({
  name: "area.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(AREA)),
});

test("each page knows its own build, and the message stays hidden while it's up to date", async ({ page }) => {
  for (const path of ["/", "/agri", "/mining"]) {
    const reply = page.waitForResponse("**/api/version");
    await page.goto(path);
    const response = await reply;
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect((await response.json()).version).toMatch(/^[0-9a-f-]{36}$/);
    await page.waitForTimeout(500);
    await expect(notice(page), path).toHaveCount(0);
  }
});

test("after an update, every page offers to refresh, and nothing refreshes by itself", async ({ page }) => {
  const version = await standInVersion(page);
  for (const path of ["/", "/agri", "/mining"]) {
    version.finish();
    await page.goto(path);
    await mark(page);
    await version.update();
    await page.waitForTimeout(500);
    expect(await isMarked(page), path).toBe(true);
  }
  version.finish();
  await button(page, "Refresh").click(); // nothing is unsaved, so it doesn't ask
  await expect.poll(() => isMarked(page).catch(() => true)).toBe(false);
  await expect(page.locator(".aoi-row").first()).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("the message can wait, and comes back later", async ({ page }) => {
  await page.clock.install();
  const version = await standInVersion(page);
  await page.goto("/");
  await version.update();
  await button(page, "Later").click();
  await expect(notice(page)).toHaveCount(0);
  await page.clock.runFor(10 * 60_000);
  await expect(notice(page)).toHaveCount(0);
  await page.clock.runFor(6 * 60_000);
  await expect(notice(page)).toBeVisible();
});

test("an open tab finds an update by itself, and problems with the check never show the message", async ({ page }) => {
  await page.clock.install();
  let reply: "offline" | "error" | "nonsense" | "page" | "new" = "offline";
  await page.route("**/api/version", (route) => {
    if (reply === "offline") return route.abort();
    if (reply === "error") return route.fulfill({ status: 502, json: { version: "x" } });
    if (reply === "nonsense") return route.fulfill({ json: { version: 5 } });
    if (reply === "page") return route.fulfill({ body: "<html>" });
    return route.fulfill({ json: { version: "a-newer-build" } });
  });
  await page.goto("/");
  for (const problem of ["offline", "error", "nonsense", "page"] as const) {
    reply = problem;
    await page.clock.runFor(61_000);
    await page.waitForTimeout(200);
    await expect(notice(page), problem).toHaveCount(0);
  }
  reply = "new";
  await page.clock.runFor(61_000);
  await expect(notice(page)).toBeVisible();
});

test("a slow reply to an earlier check doesn't hide the message", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let checks = 0;
  await page.route("**/api/version", async (route) => {
    checks += 1;
    if (checks > 1) return route.fulfill({ json: { version: "a-newer-build" } });
    const reply = await route.fetch(); // the build from before the update
    await held;
    return route.fulfill({ response: reply });
  });
  await page.goto("/");
  await expect.poll(() => checks).toBe(1);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(notice(page)).toBeVisible();
  const late = page.waitForResponse("**/api/version");
  release();
  await late;
  await page.waitForTimeout(500);
  await expect(notice(page)).toBeVisible();
});

test("refreshing asks first if it would clear an AOI in Explore, but not once it's saved", async ({ page }) => {
  await standInExplore(page);
  const version = await standInVersion(page);
  await page.goto("/mining");
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await upload(page);
  const row = page.locator(".image-item").first();
  await row.click();
  await mark(page);
  await version.update();
  await button(page, "Refresh").click();
  await expect(notice(page)).toContainText("Refreshing will clear your unsaved AOI in Explore.");
  expect(await isMarked(page)).toBe(true);
  await button(page, "Keep working").click();
  await expect(notice(page)).toContainText("A new version of Solaris is available."); // still there for later
  await expect(page.getByRole("radio", { name: "Selected (1)" })).toBeVisible();

  const save = async (label: string) => {
    await page.getByRole("group", { name: "AOI actions" }).getByRole("button", { name: "Save" }).click();
    await page.getByRole("dialog").getByLabel("Name").fill("North pit");
    await page.getByRole("dialog").getByRole("button", { name: label }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  };
  await save("Save");
  await row.click(); // changes the saved AOI
  await button(page, "Refresh").click();
  await expect(notice(page)).toContainText("your unsaved AOI in Explore");
  await row.click(); // and changes it back
  await expect(notice(page)).toContainText("A new version of Solaris is available.");
  version.finish();
  await button(page, "Refresh").click();
  await expect.poll(() => isMarked(page).catch(() => true)).toBe(false);
});

test("opening a saved AOI in Explore isn't unsaved work until it's changed", async ({ page }) => {
  await standInExplore(page);
  await page.route("**/api/mining/explore/areas", (route) => route.fulfill({ json: [{
    id: "area-1", name: "North pit", geometry: AREA, satellite: "sentinel-2", start_date: "2025-11-30", end_date: "2026-11-30",
    max_cloud: 40, frequency: "custom", frequency_days: 21, updated_at: "2026-11-30T08:00:00Z", images: [{ satellite: "sentinel-2", id: "IMAGE" }],
  }] }));
  const version = await standInVersion(page);
  await page.goto("/mining?aoi=area-1");
  await page.getByRole("button", { name: "More for North pit" }).click();
  await page.getByRole("menuitem", { name: "Edit in Explore" }).click();
  await expect(page.getByRole("radio", { name: "Selected (1)" })).toBeVisible();
  await mark(page);
  await version.update();
  await choose(page, page.getByRole("region", { name: "Image filters" }).getByRole("combobox", { name: "Frequency" }), "Monthly");
  await button(page, "Refresh").click();
  await expect(notice(page)).toContainText("your unsaved AOI in Explore");
  await choose(page, page.getByRole("region", { name: "Image filters" }).getByRole("combobox", { name: "Frequency" }), "Custom");
  await expect(notice(page)).toContainText("A new version of Solaris is available.");
  version.finish();
  await button(page, "Refresh").click();
  await expect.poll(() => isMarked(page).catch(() => true)).toBe(false);
});

test("refreshing lists everything it would clear, and can still go ahead", async ({ page }) => {
  await standInExplore(page);
  const version = await standInVersion(page);
  await page.goto("/mining");
  await page.getByRole("tab", { name: "New", exact: true }).click();
  await upload(page);
  await expect(page.locator(".aoi-area")).toContainText("km²");
  await page.getByRole("tab", { name: "Explore", exact: true }).click();
  await upload(page);
  await expect(page.locator(".image-item").first()).toBeVisible();
  await mark(page);
  await version.update();
  await button(page, "Refresh").click();
  await expect(notice(page)).toContainText(/Refreshing will clear your (area in New and your unsaved AOI in Explore|unsaved AOI in Explore and your area in New)\./);
  version.finish();
  await button(page, "Refresh anyway").click();
  await expect.poll(() => isMarked(page).catch(() => true)).toBe(false);
});

test("in Agri, a drawn area is unsaved work but a finished assessment isn't", async ({ page }) => {
  const version = await standInVersion(page);
  await page.goto("/agri?demo=beed");
  await expect(page.getByTestId("evidence")).toBeVisible();
  await version.update();
  await page.getByRole("button", { name: /rectangle/i }).first().click();
  await drawRectangle(page, page.locator(".agri-map"), [0.3, 0.3], [0.5, 0.5]);
  await expect(page.getByTestId("evidence")).toBeVisible();
  await button(page, "Refresh").click();
  await expect(notice(page)).toContainText("Refreshing will clear your area in Agri.");
});

test("on a phone, the message fits", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const version = await standInVersion(page);
  await page.goto("/mining");
  await page.getByRole("tab", { name: "New", exact: true }).click();
  await upload(page);
  await version.update();
  await button(page, "Refresh").click();
  await expect(button(page, "Refresh anyway")).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Keep working")).toBeInViewport({ ratio: 1 });
});
