import { chromium, devices } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const url = process.argv[2] ?? "http://127.0.0.1:4199";
const outDir = process.argv[3] ?? ".artifacts/smoke-polish";
await mkdir(outDir, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });

// ---- boot veil under a throttled connection (real progress visible) ----
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 60,
    downloadThroughput: 80 * 1024,
    uploadThroughput: 80 * 1024,
  });
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[role="progressbar"]', { timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/shot-boot.png` });
  await page.close();
}

// ---- mobile (Pixel 7) ----
{
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const page = await ctx.newPage();
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter grounds/i }).first();
  try {
    await enter.waitFor({ state: "visible", timeout: 25000 });
  } catch {
    await page.screenshot({ path: `${outDir}/shot-mobile-stuck.png` });
    const state = await page.evaluate(() => ({
      veil: !!document.querySelector(".engraved-veil"),
      splash: !!document.getElementById("uva-splash"),
      note: document.getElementById("uva-splash-note")?.textContent ?? null,
      progress: document.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow") ?? null,
    }));
    console.log("STUCK:", JSON.stringify(state));
    throw new Error("mobile menu never appeared");
  }
  await page.screenshot({ path: `${outDir}/shot-mobile-menu.png` });
  await enter.tap();
  await page.waitForTimeout(4000);
  await page.screenshot({ path: `${outDir}/shot-mobile-world.png` });
  // pause overlay if a mobile pause control exists
  const pauseBtn = page.getByRole("button", { name: /pause/i }).first();
  if (await pauseBtn.isVisible().catch(() => false)) {
    // locator.tap() mis-reports canvas interception here; real CDP touches land fine.
    const box = await pauseBtn.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${outDir}/shot-mobile-pause.png` });
  }
  await ctx.close();
}

// ---- desktop ----
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 20000 });
  await enter.click();
  await page.waitForTimeout(4000);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/shot-pause.png` });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  await page.keyboard.press("m");
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/shot-map.png` });
  await page.close();
}

console.log(JSON.stringify({ consoleErrors, pageErrors }, null, 2));
await browser.close();
