import { test as base, type Locator, type Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";

/** Fails a test if the page throws an uncaught error. */
export const test = base.extend<{ pageErrors: void }>({
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use();
    if (errors.length) throw new Error(`Uncaught page errors:\n${errors.join("\n")}`);
  }, { auto: true }],
});

export { expect } from "@playwright/test";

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
