import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import {
  betaBridgeLocalToWorld,
  createBetaBridgeLayout,
} from "../src/game/world/landmarks/beta-bridge-layout.ts";
import { createBetaRailCorridorModel } from "../src/game/world/landmarks/beta-rail-corridor.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const LANE_ID = "beta-bridge-corridor-fidelity-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const VIEWPORT = { width: 1280, height: 800 };
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const url = process.argv[2] ?? "http://localhost:4466";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/beta-bridge-corridor-latest";
const phaseLabel = process.argv[4] ?? "unlabeled";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function activePerformanceMatrixProcesses() {
  const output = execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" });
  return output
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .filter((line) => !line.startsWith(`${process.pid} `))
    .filter((line) => line.includes("perf-attribution-batch") || line.includes("perf-harness"));
}

async function waitForPerformanceMatrix() {
  const waits = [];
  for (;;) {
    const active = activePerformanceMatrixProcesses();
    if (active.length === 0) {
      if (waits.length > 0) console.log(JSON.stringify({ perfMatrixWaitSamples: waits }));
      return;
    }
    waits.push({ at: new Date().toISOString(), active: active.slice(0, 3) });
    await sleep(5000);
  }
}

async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, LANE_ID, "utf8");
      const owner = await readFile(LOCK_OWNER, "utf8");
      if (owner === LANE_ID) return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    await sleep(1500);
  }
}

async function releaseBrowserLock() {
  const owner = await readFile(LOCK_OWNER, "utf8");
  if (owner !== LANE_ID) {
    throw new Error(`browser proof lock ownership changed: expected ${LANE_ID}, found ${owner}`);
  }
  await import("node:fs/promises").then(async ({ unlink, rmdir }) => {
    await unlink(LOCK_OWNER);
    await rmdir(LOCK_DIR);
  });
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function nearestStation(model, s) {
  let best = model.stations[0];
  for (const station of model.stations) {
    if (Math.abs(station.s - s) < Math.abs(best.s - s)) best = station;
  }
  return best;
}

function railPoint(model, s, lateral = 0) {
  const station = nearestStation(model, s);
  return {
    x: station.x + station.nx * lateral,
    z: station.z + station.nz * lateral,
    station,
    lateral,
  };
}

function localPoint(layout, u, v) {
  const [x, z] = betaBridgeLocalToWorld(layout, u, v);
  return { x, z, u, v };
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const layout = createBetaBridgeLayout(terrain);
const model = createBetaRailCorridorModel(layout, terrain);
const collision = createCollisionSystem(world);

const bridgeCenter = localPoint(layout, 0, 0);
const deckTarget = localPoint(layout, 4.5, -1.25);
const paintTarget = localPoint(layout, 5.5, -4.2);
const underTarget = railPoint(model, 4, 0);
const openTarget = railPoint(model, -8, 0);

const viewSpecs = [
  {
    id: "00-deck-road-approach",
    kind: "deck/approach",
    position: localPoint(layout, -24, -1.25),
    target: deckTarget,
    groundMode: "terrain",
    note: "walking-scale road approach showing deck thickness, fascia, parapet/paint wall, end pylons, abutment contact, and road continuity",
  },
  {
    id: "01-deck-paint-parapet",
    kind: "deck/paint-parapet",
    position: localPoint(layout, -7, 2.8),
    target: paintTarget,
    groundMode: "deck",
    note: "on-deck walking view across the measured roadway toward repaintable panels and parapet cap",
  },
  {
    id: "02-pass-under-oblique-underside",
    kind: "pass-under/oblique underside",
    position: railPoint(model, -24, -1.15),
    target: underTarget,
    groundMode: "terrain",
    note: "walking-scale down-corridor pass-under view for track continuity, open clearance, soffit beams, bearings, and abutment relationship",
  },
  {
    id: "03-open-rail-corridor-context",
    kind: "rail-corridor context",
    position: railPoint(model, -42, 0),
    target: openTarget,
    groundMode: "terrain",
    note: "open measured-corridor view isolating continuous rails, ties, ballast section, and cutting approach",
  },
  {
    id: "04-glancing-terrain-contact",
    kind: "glancing terrain-contact",
    position: railPoint(model, 13, -5.2),
    target: bridgeCenter,
    groundMode: "terrain",
    note: "low glancing side view for wing walls, ballast shoulder, terrain contact, abutment edge, and bridge context",
  },
];

const views = viewSpecs.map((view) => {
  const groundY = view.groundMode === "deck" ? layout.deckTopY : terrain.sampleHeight(view.position.x, view.position.z);
  return {
    ...view,
    x: view.position.x,
    z: view.position.z,
    targetX: view.target.x,
    targetZ: view.target.z,
    groundY,
    yaw: yawToward(view.position.x, view.position.z, view.target.x, view.target.z),
  };
});

await mkdir(outDir, { recursive: true });
await waitForPerformanceMatrix();
await acquireBrowserLock();

let browser;
let summary;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: VIEWPORT });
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
  const menuButton = page.getByRole("button", { name: /enter (the )?grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 30000 });
  await page.screenshot({ path: path.join(outDir, "menu-entry.png"), timeout: 60000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2200);

  const results = [];
  for (const view of views) {
    await page.evaluate(({ x, z, yaw, groundY }) => {
      globalThis.window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
    }, view);
    await page.waitForTimeout(1250);
    const screenshotPath = path.join(outDir, `${view.id}.png`);
    await page.screenshot({ path: screenshotPath, timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: globalThis.window.__UVA_PERF__?.getPlayer?.() ?? null,
      renderer: globalThis.window.__UVA_PERF__?.getRendererInfo?.() ?? null,
      world: globalThis.window.__UVA_PERF__?.getWorldInfo?.() ?? null,
    }));
    const collisionCircleHits = collision.resolveCircle(view.x, view.z, 0.36, view.groundY).map((hit) => hit.id);
    const collisionCapsuleHits = collision.resolveCapsule(view.x, view.z, 0.36, view.groundY, view.groundY + 1.68).map((hit) => hit.id);
    results.push({
      id: view.id,
      kind: view.kind,
      note: view.note,
      x: view.x,
      z: view.z,
      targetX: view.targetX,
      targetZ: view.targetZ,
      yaw: view.yaw,
      groundY: view.groundY,
      groundMode: view.groundMode,
      screenshot: path.basename(screenshotPath),
      screenshotBytes: (await stat(screenshotPath)).size,
      player: state.player,
      renderer: state.renderer,
      collisionCircleHits,
      collisionCapsuleHits,
      collisionFree: collisionCircleHits.length === 0 && collisionCapsuleHits.length === 0,
    });
  }

  const worldInfo = await page.evaluate(() => globalThis.window.__UVA_PERF__?.getWorldInfo?.() ?? null);
  summary = {
    schemaVersion: 1,
    laneId: LANE_ID,
    phaseLabel,
    generatedAt: new Date().toISOString(),
    url,
    viewport: VIEWPORT,
    browserArgs: VULKAN_ARGS,
    evidenceLabels: {
      bridgeLayout: "measured OSM way 1282280413 footprint/orientation; vertical construction details are design inference unless already typed as measured evidence",
      railCenterline: "measured OSM centerline ways 259324937 and 1221880024 projected into simulator local coordinates",
      railSection: "measured gauge plus explicitly labeled single-track visual design constants",
    },
    layout: {
      center: layout.center,
      lengthMeters: layout.length,
      widthMeters: layout.width,
      deckTopY: layout.deckTopY,
      deckUndersideY: layout.deckUndersideY,
      parapetTopY: layout.parapetTopY,
    },
    corridor: {
      lengthMeters: model.centerline.lengthMeters,
      nearestToBridge: model.centerline.nearestToBridge,
      sourceWayIds: model.centerline.sourceWayIds,
      tieCount: model.ties.length,
      tieSpacingMeters: model.tieSpacingMeters,
      formationMaxDeviationFromTerrain: model.formationMaxDeviationFromTerrain,
      maxFormationGrade: model.maxFormationGrade,
    },
    views: results,
    worldInfo,
    consoleErrors,
    pageErrors,
  };
  summary.ok = consoleErrors.length === 0 && pageErrors.length === 0 && results.every((view) => view.collisionFree && view.screenshotBytes > 1024);
} finally {
  if (browser) await browser.close().catch(() => {});
  collision.dispose();
  await releaseBrowserLock();
}

await writeFile(path.join(outDir, "beta-bridge-corridor-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary, null, 2));
if (!summary.ok) process.exitCode = 1;
