import { expect, test as base, type Locator, type Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";

/**
 * Fails a test if the page throws an uncaught error. Open AOIs have no other analyses unless a test adds some, so results
 * don't depend on what's saved. A saved analysis is its own only run.
 */
export const test = base.extend<{ pageErrors: void; noOtherAnalyses: void }>({
  noOtherAnalyses: [async ({ page }, use) => {
    await page.route("**/api/mining/explore/areas/*/analyses", (route) => route.fulfill({ json: [] }));
    await page.route("**/api/mining/jobs/*/same-area", async (route) => {
      const id = new URL(route.request().url()).pathname.split("/").at(-2);
      try {
        const reply = await page.request.get(`/api/mining/jobs/${id}`);
        const job = reply.ok() ? await reply.json() : null;
        await route.fulfill({ json: job ? [{
          id: job.id, status: job.status, stage: job.stage, is_demo: job.is_demo, site_name: job.site_name, target_date: job.target_date,
          baseline_date: job.baseline_date, created_at: "2026-11-29T00:00:00Z", target_scene_id: job.result?.scenes.target.scene_id ?? null,
          target_cloud_pct: job.result?.scenes.target.aoi_cloud_pct ?? null,
        }] : [] });
      } catch {
        // The test finished while this was being answered.
      }
    });
    await use();
  }, { auto: true }],
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use();
    if (errors.length) throw new Error(`Uncaught page errors:\n${errors.join("\n")}`);
  }, { auto: true }],
});

export { expect };

/** The toasts at the bottom centre. Most are also in the notifications log, opened from the icon strip's bell; load errors aren't. */
export const toasts = (page: Page) => page.getByRole("region", { name: "Notifications" });

/** Clicks two opposite corners, as the rectangle tool expects. */
export async function drawRectangle(page: Page, map: Locator, from: [number, number], to: [number, number]) {
  const box = (await map.boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.click(...at(from));
  await page.mouse.move(...at(to), { steps: 8 });
  await page.mouse.click(...at(to));
}

type MapElement = HTMLElement & { maplibre?: MapLibreMap };

/** Our layers that are on a map and visible, lowest first. Background layers start with "streets:" or "satellite:". */
export const layersOn = (map: Locator) => map.evaluate((el) => {
  const shown = (el as MapElement).maplibre?.getStyle()?.layers ?? [];
  return shown.filter((l) => l.layout?.visibility !== "none").map((l) => l.id);
});

/** The addresses that a map's images and image tiles come from. */
export const imagesOn = (map: Locator) => map.evaluate((el) =>
  Object.values((el as MapElement).maplibre?.getStyle()?.sources ?? {}).flatMap((source) => {
    if (source.type === "image") return source.url ? [source.url] : [];
    return source.type === "raster" ? source.tiles ?? [] : [];
  }));

/** Where a map's shape or image is on screen, or null if it isn't there. */
export const boxOnMap = (map: Locator, source: string) => map.evaluate((el, id) => {
  const view = (el as MapElement).maplibre!;
  const found = view.getStyle().sources[id];
  if (!found) return null;
  const { coordinates } = found.type === "image" ? found : (found as unknown as { data: { coordinates: unknown[] } }).data;
  const numbers = (coordinates as unknown[]).flat(Infinity) as number[]; // polygons and multipolygons nest differently
  const places = numbers.flatMap((lng, i) => (i % 2 ? [] : [[lng, numbers[i + 1]]]));
  const frame = el.getBoundingClientRect();
  const points = places.map((place) => view.project(place as [number, number]));
  const [xs, ys] = [points.map((p) => p.x + frame.left), points.map((p) => p.y + frame.top)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}, source);

export const overflowsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);

/** Opens a dropdown and chooses an option by its text. */
export async function choose(page: Page, select: Locator, option: string) {
  await select.click();
  await page.getByRole("option", { name: option, exact: true }).click();
  await expect(page.getByRole("listbox")).toHaveCount(0);
}

/** The text of each option in a dropdown. */
export async function optionsIn(page: Page, select: Locator) {
  await select.click();
  await expect(page.getByRole("option").first()).toBeVisible();
  const texts = await page.getByRole("option").allTextContents();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  return texts;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Moves an open calendar to a month, numbered from 1. */
export async function showMonth(page: Page, calendar: Locator, year: number, month: number) {
  await choose(page, calendar.getByRole("combobox", { name: "Choose the Year" }).first(), String(year));
  await choose(page, calendar.getByRole("combobox", { name: "Choose the Month" }).first(), MONTHS[month - 1]);
}

/** A single date picker's button. */
export const dateButton = (parent: Page | Locator, label: string) => parent.getByRole("button", { name: new RegExp(`^${label}: `) });

/** Chooses a YYYY-MM-DD date. */
export async function chooseDate(page: Page, parent: Page | Locator, label: string, iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  await dateButton(parent, label).click();
  const calendar = page.getByRole("dialog", { name: `Choose ${label.toLowerCase()}` });
  await showMonth(page, calendar, year, month);
  await calendar.locator(`button[data-day="${month}/${day}/${year}"]`).click();
  await expect(calendar).toHaveCount(0);
}
