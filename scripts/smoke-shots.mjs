import { chromium } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const url = process.argv[2] ?? "http://127.0.0.1:4173";
const outDir = process.argv[3] ?? ".artifacts/smoke";
await mkdir(outDir, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (err) => pageErrors.push(err.message));

await page.goto(url, { waitUntil: "domcontentloaded" });
await page.waitForSelector(".engraved-veil", { timeout: 15000 }).catch(() => {});
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 20000 });
await page.screenshot({ path: `${outDir}/shot-menu.png` });
await menuButton.click();
await page.waitForTimeout(4000);
await page.screenshot({ path: `${outDir}/shot-world.png` });

const info = await page.evaluate(() => ({
  perf: typeof window.__UVA_PERF__ === "object" ? window.__UVA_PERF__.getRendererInfo() : null,
  world: typeof window.__UVA_PERF__ === "object" ? window.__UVA_PERF__.getWorldInfo() : null,
}));
console.log(JSON.stringify({ info, consoleErrors, pageErrors }, null, 2));
await browser.close();
