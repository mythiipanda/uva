import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/residential-districts-proof";
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

const views = [
  {
    id: "mccormick-kent-dabney-court-arrival",
    x: -682,
    z: 62,
    targetX: -660,
    targetZ: 62,
  },
  {
    id: "mccormick-kent-entrance-close",
    x: -645.5,
    z: 94.5,
    targetX: -650.5,
    targetZ: 87.5,
  },
  {
    id: "ohill-hereford-residential-approach",
    x: -1336,
    z: 722,
    targetX: -1296,
    targetZ: 712,
  },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
await page.addInitScript(() => {
  window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /enter the grounds/i }).first().click({ timeout: 60000 });
await page.waitForTimeout(2500);

const results = [];
for (const view of views) {
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  const groundY = terrain.sampleHeight(view.x, view.z);
  const raycastGroundY = collision.raycastDown(view.x, view.z, 80);
  const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
  const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits > 0 || capsuleHits > 0;
  const teleport = await page.evaluate(async ({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    const perf = window.__UVA_PERF__;
    if (!perf || typeof perf.teleport !== "function") return { hookAvailable: false };
    perf.teleport(x, z, nextYaw, nextGroundY);
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
    return { hookAvailable: true, player: perf.getPlayer?.() ?? null };
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1400);
  const screenshot = `${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, screenshot), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  results.push({
    ...view,
    yaw,
    groundY,
    raycastGroundY,
    roofDelta,
    circleHits,
    capsuleHits,
    collisionViolation,
    screenshot,
    teleport,
    state,
    consoleErrors: consoleErrors.slice(consoleStart),
    pageErrors: pageErrors.slice(pageStart),
  });
}
await browser.close();
const zeroCollisionViolations = results.every((view) => !view.collisionViolation);
const report = {
  schemaVersion: 1,
  lane: "residential-districts-v1",
  url,
  generatedAt: new Date().toISOString(),
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  zeroCollisionViolations,
  consoleErrors,
  pageErrors,
  views: results,
};
await writeFile(path.join(outDir, "residential-districts-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ zeroConsoleErrors: report.zeroConsoleErrors, zeroPageErrors: report.zeroPageErrors, zeroCollisionViolations, views: results.map((view) => ({ id: view.id, screenshot: view.screenshot, player: view.state.player, triangles: view.state.renderer?.triangles, collisionViolation: view.collisionViolation })) }, null, 2));
if (consoleErrors.length > 0 || pageErrors.length > 0 || !zeroCollisionViolations) process.exitCode = 1;
