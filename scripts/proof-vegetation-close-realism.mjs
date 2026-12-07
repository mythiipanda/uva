import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

const LANE_ID = "vegetation-close-realism-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const CHROMIUM_ARGS = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-vegetation-close-realism.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(LOCK_OWNER, LANE_ID);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    sleepSync(500);
  }
}

function releaseBrowserProofLock() {
  try {
    if (readFileSync(LOCK_OWNER, "utf8") !== LANE_ID) return;
    rmSync(LOCK_OWNER);
    rmdirSync(LOCK_DIR);
  } catch {
    // Another lane may legitimately own a replacement lock after this one is released.
  }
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
    id: "lawn-axis-canopy",
    district: "central-grounds",
    note: "Lawn-axis canopy ensemble: repeated measured crowns should remain coherent volumetric species masses rather than cardboard sheets",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
  },
  {
    id: "close-individual-lawn-tree",
    district: "central-grounds",
    note: "collision-safe close measured Lawn tree: continuous trunk, bark value structure, branch emergence, interior shade, and leaf-scale edge breakup",
    x: close.x,
    z: close.z,
    targetX: close.targetX,
    targetZ: close.targetZ,
    targetTreeId: close.targetTreeId,
  },
  {
    id: "shaded-colonnade-garden-edge",
    district: "central-grounds",
    note: "shaded colonnade/garden edge: foliage over the garden margin should keep dark interior separation without black sticks, white trunk gaps, or confetti cards",
    x: -20,
    z: 205,
    targetX: -25.3,
    targetZ: 182.2,
  },
  {
    id: "outer-walking-route",
    district: "outer-route",
    note: "outer walking route/Brandon edge: ordinary roadside trees should read as woody vegetation at walking scale while preserving route openness",
    x: -84,
    z: 613,
    targetX: -89,
    targetZ: 627,
  },
  {
    id: "madison-bowl-perimeter",
    district: "madison",
    note: "Madison Bowl: open sunken turf should stay clear while perimeter trees form restrained layered canopy on the bowl skyline",
    x: 102,
    z: -249,
    targetX: 63,
    targetZ: -176,
  },
  {
    id: "scott-athletics-edge",
    district: "scott-athletics",
    note: "Scott/athletics edge: roadside crowns and trunks should remain species-varied woody vegetation over terrain rather than detached polygon shells",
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
acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);
let browser = null;
let summary = null;
try {
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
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

  const frameTimes = await sampleFrameTimes(page);
  summary = {
    schemaVersion: 1,
    artifact: "vegetation-close-realism-v1-proof",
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
      chromiumArgs: CHROMIUM_ARGS,
    },
    evidenceLabels: {
      treePlacementAndCanopyDimensions: "measured where measured evidence exists; deterministic procedural inference otherwise",
      cameraViews: "authored fixed walking-scale proof views",
      collisionAndTerrainSupport: "measured from production collision and terrain systems",
      barkCanopyColorAndSilhouette: "visual/derived evidence, not a new measured species or bark survey",
    },
    acceptance: {
      views: "Lawn-axis canopy, close individual Lawn tree, shaded colonnade/garden edge, outer walking route, Madison Bowl, and Scott/athletics edge",
      collision: "zero circle/capsule hits and terrain raycast support within 0.03m at every camera destination",
      errors: "zero console and page errors",
      cost: "renderer.info calls, triangles, geometries, textures, and programs recorded per view for matched before/after comparison",
    },
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
      rendererGeometries: results.map((result) => result.renderer?.geometries ?? 0),
      rendererTextures: results.map((result) => result.renderer?.textures ?? 0),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
    },
    frameTimes,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-vegetation-close-realism-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close();
  releaseBrowserProofLock();
}
process.exit(summary?.ok ? 0 : 1);
