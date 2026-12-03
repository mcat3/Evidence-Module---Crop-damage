import { expect, layersOn, overflowsSideways, test } from "./helpers";

test("home shows both apps online, and the icon strip switches between them", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".home-card").getByRole("img", { name: "Online", exact: true })).toHaveCount(2);
  await expect(page.locator(".home-card").getByText("Online", { exact: true })).toHaveCount(0); // only the light (the user's choice)
  // No top bar: the page fills the window's height, and its width stays 960px (the user's choices).
  await expect(page.getByRole("banner")).toHaveCount(0);
  const [home, view] = [await page.locator(".home").boundingBox(), page.viewportSize()!];
  expect(home?.y).toBe(0);
  expect(home?.height).toBeGreaterThanOrEqual(view.height);
  expect(home?.width).toBe(Math.min(960, view.width));
  await page.locator(".home-card").getByRole("link", { name: "Agriculture Reports", exact: true }).click();
  await expect(page).toHaveURL(/\/agriculture\?explore=1$/);
  const menu = page.getByRole("navigation", { name: "Apps" });
  await menu.getByRole("link", { name: "Agriculture" }).click();
  await expect(page).toHaveURL(/\/agriculture$/);
  await expect(page.getByRole("heading", { level: 1, name: "Agriculture Reports" })).toBeVisible();
  await menu.getByRole("link", { name: "Mining" }).click();
  await expect(page).toHaveURL(/\/mining$/);
  await expect(page.getByRole("heading", { level: 1, name: "Mining Reports" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Mining" })).toHaveAttribute("aria-current", "page");
});

test("moving between apps does not change their styles", async ({ page }) => {
  const look = (selector: string) => page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el);
    return [s.display, s.padding, s.borderRadius, s.backgroundColor, s.borderTopWidth, s.borderBottomWidth, s.height];
  });
  await page.goto("/agriculture");
  await expect(page.locator(".agri-app .aoi-toolbar")).toBeVisible();
  const before = [await look(".agri-app .aoi-toolbar"), await look(".agri-app .rail")];
  const menu = page.getByRole("navigation", { name: "Apps" });
  await menu.getByRole("link", { name: "Mining" }).click();
  await expect(page.locator(".mining-app")).toBeVisible();
  // Both apps share the workspace's styles, so Mining's toolbar and icon strip look the same.
  expect([await look(".mining-app .aoi-toolbar"), await look(".mining-app .rail")]).toEqual(before);
  await menu.getByRole("link", { name: "Agriculture" }).click();
  await expect(page.locator(".agri-app .aoi-toolbar")).toBeVisible();
  expect([await look(".agri-app .aoi-toolbar"), await look(".agri-app .rail")]).toEqual(before);
});

test("each API path reaches its own app", async ({ request }) => {
  const agri = await (await request.get("/api/agri/jobs")).json();
  const mining = await (await request.get("/api/mining/jobs")).json();
  expect(agri[0]).toHaveProperty("job_id");
  expect(mining[0]).toHaveProperty("site_name");
  expect((await (await request.get("/api/agri/health")).json()).dependencies).toHaveProperty("model");
  expect((await (await request.get("/api/mining/health")).json()).services).toHaveProperty("postgis");
});

test("the API proxy rejects paths that climb out of the API", async ({ request }) => {
  for (const path of ["/api/agri/%2e%2e%2f%2e%2e%2fdocs", "/api/agri/jobs/..%2f..%2f..%2fdocs", "/api/mining/%2e%2e%2fdocs"]) {
    const res = await request.get(path);
    expect([400, 404], path).toContain(res.status());
    expect(await res.text(), path).not.toContain("swagger");
  }
});

test("every browser tab is named PSR and shows the black Sputnik icon", async ({ page }) => {
  for (const path of ["/", "/agriculture", "/mining"]) {
    await page.goto(path);
    await expect(page).toHaveTitle("PSR");
    await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", /^\/sputnik\.svg/);
  }
  const icon = await page.request.get("/sputnik.svg");
  expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  expect(await icon.text()).toContain('stroke="#000"');
});

test("links from before the merge still work", async ({ page, request }) => {
  await page.goto("/?demo=1");
  await expect(page).toHaveURL(/\/mining\?/);
  await page.goto("/?demo=beed");
  await expect(page).toHaveURL(/\/agriculture\?demo=beed$/);
  await page.goto("/agri?demo=beed&dup=1"); // the address before Agri was renamed Agriculture
  await expect(page).toHaveURL(/\/agriculture\?demo=beed&dup=1$/);
  expect((await (await request.get("/api/v1/jobs")).json())[0]).toHaveProperty("job_id");
  expect((await (await request.get("/api/jobs")).json())[0]).toHaveProperty("site_name");
  expect((await (await request.get("/api/health")).json()).services).toHaveProperty("postgis");
});

// [API name, page, name in the offline message]
const APPS = { agri: ["agri", "/agriculture", "agriculture"], mining: ["mining", "/mining", "mining"] } as const;
for (const [off, on] of [[APPS.agri, APPS.mining], [APPS.mining, APPS.agri]] as const) {
  test(`the site still works when ${off[2]} is offline`, async ({ page }) => {
    await page.route(`**/api/${off[0]}/**`, (route) =>
      route.fulfill({ status: 502, json: { detail: `${off[2]} API is offline`, offline: true } }));
    await page.goto("/");
    const card = (app: string) => page.locator(`section[aria-labelledby="${app}-title"]`);
    await expect(card(off[0]).getByRole("img", { name: "Offline", exact: true })).toBeVisible();
    await expect(card(on[0]).getByRole("img", { name: "Online", exact: true })).toBeVisible();
    await page.goto(off[1]);
    await expect(page.getByText(`The ${off[2]} app is offline.`)).toBeVisible();
    await page.goto(on[1]);
    await expect(page.locator(".aoi-row").first()).toBeVisible(); // neither app shows a status unless it's offline
    await expect(page.getByText(`The ${on[2]} app is offline.`)).toHaveCount(0);
  });
}

test("map credits are readable", async ({ page }) => {
  for (const [path, map] of [["/agriculture", ".agri-map"], ["/mining", ".tp-map"]]) {
    await page.goto(path);
    const credits = page.locator(`${map} .maplibregl-ctrl-attrib`);
    await expect(credits).toContainText(/Esri|OpenStreetMap/);
    const [text, background] = await credits.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.color, style.backgroundColor];
    });
    expect(text, path).toBe("rgb(51, 51, 51)"); // dark text on a light background
    expect(background, path).toMatch(/^rgba?\(255, 255, 255/);
  }
});

test("pages fit a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(await overflowsSideways(page)).toBe(false);
  await page.goto("/agriculture?demo=beed");
  await expect(page.getByTestId("evidence")).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
  await page.goto("/mining?demo=1&tool=report");
  await expect(page.getByRole("heading", { name: "Key metrics" })).toBeVisible();
  expect(await overflowsSideways(page)).toBe(false);
});

test("if Streets can't be loaded, a message says so and Satellite still works", async ({ page }) => {
  await page.route("https://tiles.openfreemap.org/**", (route) => route.abort());
  await page.goto("/mining?demo=1&tool=report");
  await expect(page.getByText("The Streets map couldn't be loaded.")).toBeVisible();
  await expect.poll(() => layersOn(page.locator(".tp-map"))).toContain("image-target_rgb.png"); // images don't depend on it
  await page.getByRole("button", { name: "Background map" }).click();
  await page.getByRole("button", { name: "Satellite", exact: true }).click();
  await expect.poll(() => layersOn(page.locator(".tp-map"))).toContain("satellite:imagery");
  await expect(page.getByText("The Streets map couldn't be loaded.")).toHaveCount(0);
});

test("without WebGL, a message replaces the map and the rest of the page works", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto("/mining?demo=1&tool=report");
  await expect(page.getByText(/WebGL isn't available/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Key metrics" })).toBeVisible();
  await page.goto("/agriculture?demo=beed");
  await expect(page.getByText(/WebGL isn't available/)).toBeVisible();
  await expect(page.getByTestId("evidence")).toBeVisible();
});
