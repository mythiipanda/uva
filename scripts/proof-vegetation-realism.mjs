import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

const LANE_ID = "vegetation-realism-v2";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-vegetation-realism.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    await sleep(1000);
  }
}

async function releaseBrowserLock() {
  await rm(LOCK_DIR, { recursive: true, force: true });
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function round(value, digits = 3) {
  return Number(value.toFixed(digits));
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const close = selectVegetationCloseViewpoint(world, collision);
if (!close) {
  console.error("no collision-safe measured vegetation close viewpoint");
  process.exit(2);
}

const views = [
  {
    id: "lawn-axis-canopy-ensemble",
    district: "central-grounds",
    note: "Lawn axis ensemble: repeated crowns must separate into species-varied continuous canopy volumes at walking scale",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
  },
  {
    id: "close-lawn-tree-walking-scale",
    district: "central-grounds",
    note: "collision-safe close measured tree: trunk union, scaffold limbs, layered crown interior, leaf granularity, and terrain contact",
    x: close.x,
    z: close.z,
    targetX: close.targetX,
    targetZ: close.targetZ,
    targetTreeId: close.targetTreeId,
  },
  {
    id: "corner-streetscape-trees",
    district: "corner",
    note: "Corner streetscape: row trees must read as branching urban canopy rather than repeated brown blobs above storefront fabric",
    x: 230,
    z: 82,
    targetX: 220,
    targetZ: 115,
  },
  {
    id: "mccormick-residential-grove",
    district: "mccormick",
    note: "McCormick residential grove: courtyard trees must keep measured positions while gaining coherent silhouettes and color/value separation",
    x: -682,
    z: 62,
    targetX: -724,
    targetZ: 100,
  },
  {
    id: "ohill-residential-woodland",
    district: "ohill",
    note: "O-Hill residential woodland edge: layered woodland canopy and trunks must remain legible without floating or collision intrusion",
    x: -1340,
    z: 680,
    targetX: -1380,
    targetZ: 665,
  },
  {
    id: "scott-athletics-corridor-trees",
    district: "scott-athletics",
    note: "Scott athletics corridor: roadside tree masses must read as species-varied crowns over terrain and routes, not detached polygon shells",
    x: -850,
    z: -870,
    targetX: -890,
    targetZ: -895,
  },
];

async function sampleFrameTimes(page, frames = 72) {
  return page.evaluate(async (frameCount) => {
    const deltas = [];
    let previous = performance.now();
    for (let frame = 0; frame < frameCount; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - previous);
      previous = now;
    }
    deltas.sort((a, b) => a - b);
    const pick = (q) => deltas[Math.min(deltas.length - 1, Math.floor((deltas.length - 1) * q))] ?? 0;
    const mean = deltas.reduce((sum, value) => sum + value, 0) / Math.max(1, deltas.length);
    const roundMs = (value) => Number(value.toFixed(3));
    return {
      frames: deltas.length,
      meanMs: roundMs(mean),
      p50Ms: roundMs(pick(0.5)),
      p95Ms: roundMs(pick(0.95)),
      maxMs: roundMs(deltas[deltas.length - 1] ?? 0),
    };
  }, frames);
}

await mkdir(outDir, { recursive: true });
await acquireBrowserLock();
let browser = null;
let summary = null;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({
    headless: true,
    args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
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
        discoveredLandmarks: [],
        foundMarks: [],
      },
    }));
  });

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);

  const results = [];
  for (const [index, view] of views.entries()) {
    const groundY = terrain.sampleHeight(view.x, view.z);
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1300);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus() ?? null,
    }));
    const raycastGroundY = collision.raycastDown(view.x, view.z, groundY + 80);
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const terrainSupportError = raycastGroundY === null ? null : Math.abs(raycastGroundY - groundY);
    results.push({
      id: view.id,
      district: view.district,
      note: view.note,
      file: filename,
      x: round(view.x),
      z: round(view.z),
      groundY: round(groundY),
      yaw: round(yaw, 5),
      targetX: round(view.targetX),
      targetZ: round(view.targetZ),
      targetTreeId: view.targetTreeId ?? null,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      terrainSupportError,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0 || terrainSupportError === null || terrainSupportError > 0.03,
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
      consoleErrors: consoleErrors.slice(consoleStart),
      pageErrors: pageErrors.slice(pageStart),
    });
  }

  await page.evaluate(() => {
    const view = { x: -66.11435545133666, z: 156.07282529143617 };
    window.__UVA_PERF__?.teleport(view.x, view.z, 0, 0);
  });
  const frameTimes = await sampleFrameTimes(page);

  summary = {
    schemaVersion: 1,
    artifact: "vegetation-realism-v2-proof",
    laneId: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    ok: consoleErrors.length === 0
      && pageErrors.length === 0
      && results.every((result) => !result.collisionViolation && result.consoleErrors.length === 0 && result.pageErrors.length === 0),
    environment: {
      viewport: { width: 1280, height: 800 },
      qualityPreference: "high",
      season: "autumn",
      timeOfDay: "day",
      firstPerson: true,
      chromiumArgs: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
    },
    evidenceLabels: {
      treePlacementAndCanopyDimensions: "measured where measured evidence exists; deterministic procedural inference otherwise",
      cameraViews: "authored fixed walking-scale proof views",
      collisionAndTerrainSupport: "measured from production collision and terrain systems",
      colorSilhouetteImprovement: "visual/derived evidence, not a new measured species survey",
    },
    acceptance: {
      views: "six fixed outdoor walking-scale views across Lawn, close Lawn tree, Corner, McCormick, O-Hill, and Scott athletics",
      collision: "zero circle/capsule hits and terrain raycast support within 0.03m at every camera destination",
      errors: "zero console and page errors",
      cost: "renderer.info draw calls and triangles recorded per view for matched before/after comparison",
    },
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    },
    frameTimes,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-vegetation-realism-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close();
  await releaseBrowserLock();
}
process.exit(summary?.ok ? 0 : 1);
