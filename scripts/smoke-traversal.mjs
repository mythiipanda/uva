// Traversal smoke: boots the dev build in headless Chromium, enters Grounds,
// drives movement + a skyline hitch via synthetic input, and reports state.
import { chromium } from "playwright";

const BASE = process.env.UVA_BASE_URL ?? "http://localhost:5200";

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
page.on("pageerror", (e) => errors.push(e.message));

await page.goto(BASE, { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__UVA_PERF__ !== undefined, null, { timeout: 20000 });

// Wait for the boot veil to lift into the menu (rAF-driven).
await page.waitForFunction(
  () => document.body.innerText.toUpperCase().includes("ENTER"),
  null,
  { timeout: 30000 },
).catch(() => console.log("WARN: menu text not found; continuing"));

await page.screenshot({ path: ".artifacts/smoke-menu.png" });

// Enter the grounds.
const entered = await page.evaluate(() => {
  const btn = [...document.querySelectorAll("button,[role=button]")]
    .find((b) => /enter/i.test(b.innerText || ""));
  if (btn) { btn.click(); return true; }
  return false;
});
await page.keyboard.press("Enter");
await page.waitForTimeout(1500);

// Sprint forward for a moment (movement sanity).
await page.evaluate(() => window.__UVA_PERF__.teleport(-40, -60, -2.55));
await page.keyboard.down("w");
await page.keyboard.down("Shift");
await page.waitForTimeout(1200);
await page.screenshot({ path: ".artifacts/smoke-moving.png" });
await page.keyboard.press("Space");
await page.waitForTimeout(900);
await page.keyboard.up("Shift");
await page.keyboard.up("w");

// Pavilion V hitch: anchor at its roof centroid (-74.96, 8.0, -72.85), radius 16.
await page.evaluate(() => window.__UVA_PERF__.teleport(-75, -60, 0));
await page.waitForTimeout(900);
const promptText = await page.evaluate(() => {
  const els = [...document.querySelectorAll("*")].filter(
    (e) => e.children.length === 0 && /hitch|skyline|press/i.test(e.innerText || ""));
  return els.map((e) => (e.innerText || "").trim()).filter(Boolean).slice(0, 4);
});
await page.screenshot({ path: ".artifacts/smoke-hitch.png" });

// Press E to ride the hitch if prompted.
await page.keyboard.press("e");
await page.waitForTimeout(2600);
await page.screenshot({ path: ".artifacts/smoke-after-hitch.png" });

// Toast check (first-time mechanic cheer).
const toastText = await page.evaluate(() => {
  const els = [...document.querySelectorAll("*")].filter(
    (e) => e.children.length === 0 && /skyline|hitch|ride/i.test(e.innerText || ""));
  return els.map((e) => (e.innerText || "").trim()).filter(Boolean).slice(0, 4);
});

const fps = await page.evaluate(() => new Promise((resolve) => {
  const t0 = performance.now(); let frames = 0;
  const cb = () => { frames += 1; if (performance.now() - t0 < 2000) requestAnimationFrame(cb); else resolve(frames / 2); };
  requestAnimationFrame(cb);
}));

console.log(JSON.stringify({ entered, promptText, toastText, fps, errors }, null, 2));
await browser.close();
