import { test as base, type Locator, type Page } from "@playwright/test";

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

/** Clicks two opposite corners, as Leaflet-Geoman's rectangle tool expects. */
export async function drawRectangle(page: Page, map: Locator, from: [number, number], to: [number, number]) {
  const box = (await map.boundingBox())!;
  const at = ([x, y]: [number, number]) => [box.x + box.width * x, box.y + box.height * y] as const;
  await page.mouse.move(...at(from));
  await page.mouse.click(...at(from));
  await page.mouse.move(...at(to), { steps: 8 });
  await page.mouse.click(...at(to));
}

export const overflowsSideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
