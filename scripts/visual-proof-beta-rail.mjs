import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createBetaBridgeLayout } from "../src/game/world/landmarks/beta-bridge-layout.ts";
import { createBetaRailCorridorModel } from "../src/game/world/landmarks/beta-rail-corridor.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const url = globalThis.process.argv[2] ?? "http://localhost:4444";
const outDir = globalThis.process.argv[3] ?? ".artifacts/verify-uva/beta-rail-latest";
const world = JSON.parse(await readFile(path.join(globalThis.process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const layout = createBetaBridgeLayout(terrain);
const model = createBetaRailCorridorModel(layout, terrain);
const collision = createCollisionSystem(world);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function stationAt(s) {
  let best = model.stations[0];
  for (const station of model.stations) {
    if (Math.abs(station.s - s) < Math.abs(best.s - s)) best = station;
  }
  return best;
}

function lateral(station, amount) {
  return {
    x: station.x + station.nx * amount,
    z: station.z + station.nz * amount,
  };
}

const openEast = stationAt(-42);
const openEastTarget = stationAt(-62);
const eastApproach = stationAt(-26);
const westApproach = stationAt(26);
const closeDetail = stationAt(-14);
const bridgeCenter = stationAt(0);
const sideBase = stationAt(13);
const sidePosition = lateral(sideBase, -5.2);

const views = [
  {
    id: "00-open-corridor-east",
    x: openEast.x,
    z: openEast.z,
    targetX: openEastTarget.x,
    targetZ: openEastTarget.z,
    note: "unshadowed player-scale track view away from the bridge isolating rails, ties, and ballast",
  },
  {
    id: "01-underpass-east-approach",
    x: eastApproach.x,
    z: eastApproach.z,
    targetX: bridgeCenter.x,
    targetZ: bridgeCenter.z,
    note: "player-scale view along the curated single-track corridor into the Beta Bridge underpass",
  },
  {
    id: "02-underpass-west-approach",
    x: westApproach.x,
    z: westApproach.z,
    targetX: bridgeCenter.x,
    targetZ: bridgeCenter.z,
    note: "reverse player-scale view proving rails continue through the underpass without a gap",
  },
  {
    id: "03-close-track-detail",
    x: closeDetail.x,
    z: closeDetail.z,
    targetX: stationAt(12).x,
    targetZ: stationAt(12).z,
    note: "close gauge, tie, ballast, and static edge-detail inspection view",
  },
  {
    id: "04-cut-sidewall-context",
    x: sidePosition.x,
    z: sidePosition.z,
    targetX: layout.center[0],
    targetZ: layout.center[1],
    note: "side cut view for abutment facing, wing-wall treatment, ballast shoulders, and bridge context",
  },
];

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

await page.addInitScript(() => {
  globalThis.window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: {
        qualityPreference: "high",
        season: "autumn",
        timeOfDay: "day",
        sound: false,
        reducedMotion: true,
        firstPerson: true,
      },
      customization: {
        displayName: "Proof",
        skinTone: "#C68642",
        shirtColor: "#E57200",
        pantsColor: "#232D4B",
        hat: "cap",
      },
      discoveredLandmarks: ["beta-bridge"],
      foundMarks: [],
    },
  }));
});

await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 20000 });
await page.screenshot({ path: path.join(outDir, "menu-entry.png"), timeout: 60000 });
await menuButton.click({ timeout: 60000 });
await page.waitForTimeout(2500);
await page.mouse.move(640, 400);
await page.mouse.down();
await page.mouse.move(640, 465, { steps: 10 });
await page.mouse.up();
await page.waitForTimeout(300);

const results = [];
for (const view of views) {
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw }) => {
    globalThis.window.__UVA_PERF__?.teleport(x, z, nextYaw);
  }, { x: view.x, z: view.z, yaw });
  await page.waitForTimeout(1100);
  const screenshotPath = path.join(outDir, `${view.id}.png`);
  await page.screenshot({ path: screenshotPath, timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: globalThis.window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: globalThis.window.__UVA_PERF__?.getRendererInfo() ?? null,
    memory: globalThis.performance.memory
      ? {
        usedJSHeapSize: globalThis.performance.memory.usedJSHeapSize,
        totalJSHeapSize: globalThis.performance.memory.totalJSHeapSize,
        jsHeapSizeLimit: globalThis.performance.memory.jsHeapSizeLimit,
      }
      : null,
  }));
  const groundY = terrain.sampleHeight(view.x, view.z);
  results.push({
    ...view,
    yaw,
    screenshot: path.basename(screenshotPath),
    screenshotBytes: (await stat(screenshotPath)).size,
    player: state.player,
    renderer: state.renderer,
    memory: state.memory,
    collisionCircleHits: collision.resolveCircle(view.x, view.z, 0.36, groundY).map((hit) => hit.id),
    collisionCapsuleHits: collision.resolveCapsule(view.x, view.z, 0.36, groundY, groundY + 1.68).map((hit) => hit.id),
  });
}

const worldInfo = await page.evaluate(() => globalThis.window.__UVA_PERF__?.getWorldInfo() ?? null);
await browser.close();
collision.dispose();

const summary = {
  ok: consoleErrors.length === 0 && pageErrors.length === 0,
  url,
  worldInfo,
  centerline: {
    lengthMeters: model.centerline.lengthMeters,
    nearestToBridge: model.centerline.nearestToBridge,
    sourceWayIds: model.centerline.sourceWayIds,
  },
  track: {
    gaugeMeters: 1.435,
    tieCount: model.ties.length,
    tieSpacingMeters: model.tieSpacingMeters,
    formationMaxDeviationFromTerrain: model.formationMaxDeviationFromTerrain,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, "beta-rail-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
globalThis.console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) globalThis.process.exitCode = 1;
