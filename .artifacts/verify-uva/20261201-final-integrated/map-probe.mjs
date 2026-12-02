import { chromium } from "playwright";

const url = process.argv[2] ?? "http://127.0.0.1:4455";
const outDir = process.argv[3] ?? ".";
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /enter the grounds/i }).click({ timeout: 15000 });
await page.waitForTimeout(1000);
const pointerLockAfterEnter = await page.evaluate(() => document.pointerLockElement?.tagName ?? null);
await page.screenshot({ path: `${outDir}/map-hud.png` });

await page.getByRole("button", { name: "Open Grounds map" }).click({ timeout: 8000 });
await page.waitForSelector("[role=dialog]", { timeout: 8000 });
await page.waitForSelector('svg[aria-label="Map of the Grounds"]', { timeout: 8000 });
await page.screenshot({ path: `${outDir}/map-open.png` });

const viewBoxBefore = await page.locator('svg[aria-label="Map of the Grounds"]').getAttribute("viewBox");
await page.getByRole("button", { name: "Zoom in" }).click();
await page.waitForTimeout(150);
const viewBoxZoomed = await page.locator('svg[aria-label="Map of the Grounds"]').getAttribute("viewBox");
await page.getByRole("button", { name: "Show whole Grounds" }).click();
await page.waitForTimeout(150);
const viewBoxHome = await page.locator('svg[aria-label="Map of the Grounds"]').getAttribute("viewBox");

const before = await page.evaluate(() => window.__UVA_PERF__?.getPlayer?.() ?? null);
await page.locator("[role=dialog] ul button").filter({ hasText: "Rotunda" }).first().click({ timeout: 8000 });
await page.getByRole("button", { name: /walk there/i }).click({ timeout: 8000 });
await page.waitForTimeout(1000);
const after = await page.evaluate(() => window.__UVA_PERF__?.getPlayer?.() ?? null);
await page.screenshot({ path: `${outDir}/rotunda-arrival.png` });

const result = {
  pointerLockAfterEnter,
  minimapClickOpenedMap: true,
  zoomChangedViewBox: viewBoxBefore !== viewBoxZoomed,
  homeChangedViewBox: viewBoxZoomed !== viewBoxHome,
  before,
  after,
  movedMeters: before && after ? Math.hypot(after.x - before.x, after.z - before.z) : null,
  consoleErrors,
  pageErrors,
};
console.log(JSON.stringify(result, null, 2));
await browser.close();

if (consoleErrors.length || pageErrors.length || !result.zoomChangedViewBox || !result.homeChangedViewBox || !result.movedMeters) {
  process.exitCode = 1;
}
