import type { Page } from "@playwright/test";
import type { Map as MapLibreMap } from "maplibre-gl";

import { boxOnMap, choose, chooseDate, drawRectangle, expect, layersOn, test } from "./helpers";

const evidence = (page: Page) => page.getByTestId("evidence");
const response = (page: Page) => page.getByTestId("response");
const map = (page: Page) => page.locator(".agri-map");
const run = (page: Page) => page.getByRole("button", { name: "Run assessment" });

async function loadBeed(page: Page): Promise<string> {
  await page.goto("/agri?demo=beed");
  await expect(evidence(page)).toBeVisible();
  return (await evidence(page).getAttribute("data-job"))!;
}

/** Answers new assessments with an error and records what was sent, so no job is started. */
async function captureAssess(page: Page) {
  const sent: { aoi: { type: string; coordinates: number[][][] }; [key: string]: unknown }[] = [];
  await page.route("**/api/agri/assess", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({ status: 422, json: { detail: [{ loc: ["body", "aoi"], msg: "stand-in reply" }] } });
  });
  return sent;
}

test("the Beed demo shows all the evidence and its warnings", async ({ page }) => {
  const job = await loadBeed(page);
  await expect(response(page)).toContainText("HTTP 200");
  await expect(response(page)).toContainText("OVERLAP_HIT");
  await expect(page.getByRole("region", { name: "17-feature evidence vector" }).locator("tbody tr:not(.group-row)")).toHaveCount(17);
  await expect(page.getByTestId("simulation-notice")).toContainText("NOT real-world field accuracy");
  await expect(page.getByTestId("simulation-notice")).toContainText("SIMULATED");
  await expect(evidence(page).getByText("NO_FIELD_HARVEST_GROUND_TRUTH_PROVIDED").first()).toBeVisible();
  await expect(evidence(page).locator(".not-measured-row").first()).toContainText("NOT MEASURED");
  await expect(page.getByRole("region", { name: "Held-out evaluation" }).locator("tbody tr")).toHaveCount(2);
  await expect(page.locator(".disclosures li").first()).toBeVisible();
  const pixels = () => map(page).evaluate((el) => (el as HTMLElement & { maplibre?: MapLibreMap }).maplibre
    ?.querySourceFeatures("damage").length ?? 0);
  await expect.poll(pixels).toBeGreaterThan(100);
  await expect(page.locator(".damage-legend")).toContainText("NOT MEASURED");
  await expect(page.frameLocator('iframe[title="HTML Evidence Dossier"]').locator("body")).toContainText(job);
  await expect(page).toHaveURL(new RegExp(`job=${job}`));
});

test("the town demo withholds the damage estimate", async ({ page }) => {
  await page.goto("/agri?demo=town");
  await expect(evidence(page).locator(".card").first()).toContainText("AOI_NOT_CROPLAND");
  await expect(page.locator(".damage-legend")).toHaveCount(0);
});

test("a saved job opens from its link and from the history", async ({ page }) => {
  const job = await loadBeed(page);
  await page.goto(`/agri?job=${job}`);
  await expect(evidence(page)).toHaveAttribute("data-job", job);
  const other = page.locator(".history li button:not([aria-current])").filter({ hasText: "COMPLETED" }).first();
  await other.click();
  await expect(evidence(page)).not.toHaveAttribute("data-job", job);
});

test("integrity, JSON and download work", async ({ page }) => {
  const job = await loadBeed(page);
  await page.getByRole("button", { name: "Verify integrity" }).click();
  await expect(page.getByTestId("verification")).toContainText("VERIFIED");
  await expect(page.getByTestId("verification")).toContainText("hmac_signature_valid: passed");
  await page.getByRole("button", { name: "Inspect JSON" }).click();
  const dialog = page.getByRole("dialog", { name: "JSON evidence package" });
  await expect(dialog).toContainText(job);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download JSON" }).click();
  expect((await download).suggestedFilename()).toBe(`agriproof-evidence-${job}.json`);
});

test("duplicate detection works for shifted and exact copies", async ({ page }) => {
  await loadBeed(page);
  const button = page.getByRole("button", { name: "Test Duplicate AOI Detection" });
  await button.click();
  await expect(response(page)).toContainText("AOI shifted 15 m east");
  await expect(response(page)).toContainText("SPATIOTEMPORAL_OVERLAP");
  await choose(page, page.getByRole("combobox", { name: "Duplicate test mode" }), "exact resubmit");
  await button.click();
  await expect(response(page)).toContainText("exact resubmission");
  await expect(response(page)).toContainText("EXACT_FINGERPRINT");
  await page.goto("/agri?demo=beed&dup=1");
  await expect(response(page)).toContainText("AOI shifted 15 m east");
});

test("a drawn area is submitted with the form values", async ({ page }) => {
  const sent = await captureAssess(page);
  await page.goto("/agri");
  await expect(run(page)).toBeDisabled();
  await page.getByRole("button", { name: "Draw rectangle" }).click();
  await drawRectangle(page, page.locator(".agri-map"), [0.45, 0.4], [0.6, 0.6]);
  await expect(page.getByTestId("aoi-hint")).toContainText("Parcel ready");
  await choose(page, page.getByRole("combobox", { name: "Crop" }), "Cotton (Kharif)");
  await chooseDate(page, page, "Baseline date", "2023-08-01");
  await page.getByLabel("Force recompute").check();
  await run(page).click();
  await expect(response(page)).toContainText("422 REQUEST FAILED");
  await expect(response(page)).toContainText("aoi: stand-in reply");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    crop_type: "cotton", baseline_date: "2023-08-01", target_date: "2023-09-15", force_recompute: true, aoi: { type: "Polygon" },
  });
  expect(sent[0].aoi.coordinates[0]).toHaveLength(5);
});

test("integrity can still be checked after drawing a new area", async ({ page }) => {
  const job = await loadBeed(page);
  await page.getByRole("button", { name: "Draw rectangle" }).click();
  await drawRectangle(page, page.locator(".agri-map"), [0.2, 0.2], [0.3, 0.3]);
  await expect(page.getByRole("button", { name: "Test Duplicate AOI Detection" })).toBeDisabled();
  const request = page.waitForRequest("**/verify");
  await page.getByRole("button", { name: "Verify integrity" }).click();
  expect((await request).url()).toContain(job);
  await expect(page.getByTestId("verification")).toContainText("VERIFIED");
});

test("editing a loaded area changes what is submitted", async ({ page }) => {
  await loadBeed(page);
  const original = (await (await page.request.get("/api/agri/demo/cases")).json())
    .find((c: { case_id: string }) => c.case_id === "beed_soybean_2023").request.aoi;
  const ring: number[][] = (original.geometry ?? original).coordinates[0];
  const sent = await captureAssess(page);
  await page.waitForTimeout(800); // let the zoom animation finish
  await page.getByRole("button", { name: "Edit area" }).click();
  const corner = map(page).locator(".area-corner").first();
  const box = (await corner.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y + 24, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Test Duplicate AOI Detection" })).toBeDisabled();
  await run(page).click();
  await expect(response(page)).toContainText("stand-in reply");
  const moved = sent[0].aoi.coordinates[0].filter(([lon, lat]) =>
    !ring.some(([a, b]) => Math.abs(a - lon) < 1e-6 && Math.abs(b - lat) < 1e-6));
  expect(moved.length).toBeGreaterThan(0);
});

test("areas with holes and precise coordinates can be edited, but can't cross themselves", async ({ page }) => {
  const square = (lon: number, lat: number, size: number) =>
    [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];
  const outer = square(75.7001234567891, 18.9, 0.004);
  const hole = square(75.7015, 18.9015, 0.001);
  await page.route("**/api/agri/demo/cases", async (route) => {
    const cases = await (await route.fetch()).json();
    return route.fulfill({
      json: cases.map((c: { request: object }) => ({ ...c, request: { ...c.request, aoi: { type: "Polygon", coordinates: [outer, hole] } } })),
    });
  });
  const sent = await captureAssess(page);
  await page.goto("/agri?demo=beed"); // also sends the area, which the stand-in refuses
  await expect(response(page)).toContainText("stand-in reply");
  await page.waitForTimeout(1000); // let the zoom animation finish
  await page.getByRole("button", { name: "Edit area" }).click();
  const corners = map(page).locator(".area-corner");
  const midpoints = map(page).locator(".area-midpoint");
  await expect(corners).toHaveCount(8);
  await expect(midpoints).toHaveCount(8);
  const drag = async (handle: ReturnType<typeof map>, dx: number, dy: number) => {
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  const submit = async () => {
    const count = sent.length;
    await run(page).click();
    await expect.poll(() => sent.length).toBe(count + 1);
    await expect(response(page)).toContainText("stand-in reply");
    return sent.at(-1)!.aoi.coordinates;
  };
  const box = (await boxOnMap(map(page), "aoi"))!;
  await drag(corners.first(), box.width * 0.5, -box.height - 35); // past the top edge, so it would cross itself
  expect(await submit()).toEqual([outer, hole]);
  await drag(corners.first(), -20, 15);
  await drag(midpoints.first(), 0, 15); // adds a corner
  await expect(corners).toHaveCount(9);
  await corners.nth(1).click({ button: "right" }); // removes it
  await expect(corners).toHaveCount(8);
  const [ring, inner] = await submit();
  expect(inner).toEqual(hole);
  expect(ring.slice(1, 4)).toEqual(outer.slice(1, 4));
  expect(ring[0]).not.toEqual(outer[0]);
  expect(ring[4]).toEqual(ring[0]);
});

test("a slow job cannot replace a newer report", async ({ page }) => {
  const town = (await (await page.request.get("/api/agri/jobs")).json()).map((j: { job_id: string }) => j.job_id);
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let answered = false;
  await page.route("**/api/agri/jobs?limit=25", (route) => route.fulfill({
    json: [{
      job_id: "slow-job", status: "RUNNING", source: "api", crop_type: "soybean", baseline_date: "2023-07-15",
      target_date: "2023-09-15", aoi_area_ha: 4, lat: 18.9, lon: 75.7,
    }],
  }));
  await page.route("**/api/agri/evidence/slow-job/json", async (route) => {
    await held;
    // Real evidence for a different job: exactly what would wrongly replace the report.
    const current = await page.getByTestId("evidence").getAttribute("data-job");
    const other = town.find((id: string) => id !== current);
    const reply = await page.request.get(`/api/agri/evidence/${other}/json`);
    await route.fulfill({ status: 200, body: await reply.body(), contentType: "application/json" });
    answered = true;
  });
  await page.goto("/agri");
  await page.locator(".history li button").click();
  await expect(page.getByText("Opening job slow-job")).toBeVisible();
  await page.getByRole("button", { name: /^Load Demo Parcel/ }).click();
  await expect(evidence(page)).toBeVisible();
  const job = (await evidence(page).getAttribute("data-job"))!;
  release();
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(500);
  await expect(evidence(page)).toHaveAttribute("data-job", job);
});

test("API text that looks like HTML is shown as text", async ({ page }) => {
  const attack = '<img src=x onerror="window.__injected = true">';
  const jobs = await (await page.request.get("/api/agri/jobs")).json();
  const seeded = jobs.filter((j: { source: string }) => j.source === "demo_seed");
  await page.route("**/api/agri/evidence/*/json", async (route) => {
    const body = await (await route.fetch()).json();
    const ev = body.package.evidence;
    ev.case.title = attack;
    ev.disclosures = [attack];
    for (const row of ev.features) Object.assign(row, { status: "NOT_MEASURED", reason: attack, detail: attack });
    if (ev.pixel_level_damage.status === "MEASURED") {
      const grid = ev.pixel_level_damage.grid.values_damage_pct;
      ev.pixel_level_damage.grid.values_damage_pct = grid.map((r: unknown[]) => r.map(() => `NOT_MEASURED:${attack}`));
    }
    await route.fulfill({ json: body });
  });
  let tooltips = 0;
  for (const { job_id } of seeded) {
    await page.goto(`/agri?job=${job_id}`);
    await expect(evidence(page).locator(".disclosures li")).toHaveText(attack);
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeEnabled(); // the map has loaded
    if (await page.locator(".damage-legend").count()) {
      tooltips += 1;
      await page.waitForTimeout(1500); // let the zoom finish
      const box = (await boxOnMap(map(page), "aoi"))!;
      await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.45);
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 4 });
      await expect(page.locator(".map-tooltip")).toContainText("<img");
    }
    expect(await page.locator('img[src="x"]').count()).toBe(0);
  }
  expect(tooltips).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as { __injected?: boolean }).__injected)).toBeUndefined();
});

test("the map's background and layers can be changed, and the area can be removed", async ({ page }) => {
  await loadBeed(page);
  await expect.poll(() => layersOn(map(page))).toContain("damage-0");
  expect(await layersOn(map(page))).toContain("satellite:imagery");
  expect(await layersOn(map(page))).not.toContain("satellite:labels"); // its dashed borders could look like evidence
  await page.getByRole("button", { name: "Map layers" }).click();
  await page.getByRole("radio", { name: "Streets (OpenFreeMap)" }).check();
  await expect.poll(() => layersOn(map(page))).toContain("streets:water");
  expect(await layersOn(map(page))).toEqual(expect.arrayContaining(["damage-0", "aoi-0"]));
  await page.getByRole("checkbox", { name: "Pixel damage" }).uncheck();
  await expect.poll(() => layersOn(map(page))).not.toContain("damage-0");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Remove area" }).click();
  await expect.poll(() => boxOnMap(map(page), "aoi")).toBeNull();
  await expect(run(page)).toBeDisabled();
});
