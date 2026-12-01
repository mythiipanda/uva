import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const url = process.argv[2] ?? "http://127.0.0.1:4173";
const outDir = process.argv[3] ?? ".artifacts/smoke";
await mkdir(outDir, { recursive: true });

const OX = -8.73, OZ = 0.24, DX = -0.367, DZ = -0.930;
const at = (t, l = 0) => [OX + DX * t - DZ * l, OZ + DZ * t + DX * l];
const YAW_TO_CABELL = 0.376;
const YAW_TO_ROTUNDA = -2.766;

const spots = [
  { id: "colonnade-close", ...(() => { const [x, z] = at(120, -14); return { x, z }; })(), yaw: YAW_TO_CABELL },
  { id: "lawn-stripes", ...(() => { const [x, z] = at(170, 0); return { x, z }; })(), yaw: YAW_TO_ROTUNDA },
  { id: "pavilion-side", ...(() => { const [x, z] = at(60, 18); return { x, z }; })(), yaw: YAW_TO_CABELL },
];

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 20000 });
await menuButton.click();
await page.waitForTimeout(3500);

for (const vp of spots) {
  await page.evaluate(async (v) => {
    const hook = globalThis.__UVA_PERF__ ?? globalThis.__UVA_PERF_HOOKS__;
    if (hook?.setViewpoint) await hook.setViewpoint({ position: { x: v.x, z: v.z }, yaw: v.yaw });
  }, vp);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${outDir}/shot-${vp.id}.png` });
  console.log(`captured ${vp.id}`);
}
await browser.close();
