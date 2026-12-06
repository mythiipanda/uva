import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-vegetation-canopy.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const close = selectVegetationCloseViewpoint(world, collision);
if (!close) {
  console.error("no collision-safe measured vegetation close viewpoint");
  process.exit(2);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

const targetX = close.targetX;
const targetZ = close.targetZ;
const views = [
  {
    id: "close-measured-tree",
    note: "collision-safe walking-scale measured-tree view for trunk, scaffold limbs, crown attachment, and close leaf structure",
    x: close.x,
    z: close.z,
    targetX,
    targetZ,
  },
  {
    id: "lawn-axis",
    note: "Lawn-axis composition toward the Rotunda for reading repeated trees as coherent high-branched canopy rather than trunks with detached pads",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
  },
  {
    id: "oblique-canopy",
    note: "open-lawn oblique view of the measured tree cluster for crown volume, branch connectivity, and asymmetric silhouette",
    x: -48,
    z: 83,
    targetX,
    targetZ,
  },
  {
    id: "glancing-canopy",
    note: "glancing view across the Lawn-edge tree row for edge-on leaf-card stability and continuous crown depth",
    x: -20,
    z: 100,
    targetX: -88,
    targetZ: 132,
  },
  {
    id: "distant-canopy",
    note: "open-lawn distant view for measured crown silhouette, far LOD value integration, and skyline continuity",
    x: -30,
    z: 60,
    targetX,
    targetZ,
  },
];

async function comparePngs(page, before, after) {
  return page.evaluate(async ({ beforeBase64, afterBase64 }) => {
    const load = async (base64) => {
      const image = new globalThis.Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const a = await load(beforeBase64);
    const b = await load(afterBase64);
    if (a.width !== b.width || a.height !== b.height) throw new Error("stability screenshot size mismatch");
    const width = a.width;
    const height = a.height;
    const count = width * height;
    let sum = 0;
    let changed012 = 0;
    let changed025 = 0;
    const values = new Float32Array(count);
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const diff = Math.max(
        Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
        Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
        Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
      ) / 255;
      values[pixel] = diff;
      sum += diff;
      if (diff >= 0.12) changed012 += 1;
      if (diff >= 0.25) changed025 += 1;
    }
    const blockSize = 8;
    let blocks = 0;
    let activeBlocks = 0;
    for (let y0 = 0; y0 + blockSize <= height; y0 += blockSize) {
      for (let x0 = 0; x0 + blockSize <= width; x0 += blockSize) {
        let blockSum = 0;
        for (let y = 0; y < blockSize; y += 1) {
          for (let x = 0; x < blockSize; x += 1) blockSum += values[(y0 + y) * width + x0 + x] ?? 0;
        }
        blocks += 1;
        if (blockSum / (blockSize * blockSize) >= 0.08) activeBlocks += 1;
      }
    }
    const sorted = Array.from(values).sort((left, right) => left - right);
    const quantile = (q) => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
    const round = (value) => Number(value.toFixed(5));
    return {
      meanAbsoluteDifference: round(sum / count),
      p95AbsoluteDifference: round(quantile(0.95)),
      changed012Share: round(changed012 / count),
      changed025Share: round(changed025 / count),
      activeBlockShare: round(activeBlocks / Math.max(1, blocks)),
    };
  }, { beforeBase64: before.toString("base64"), afterBase64: after.toString("base64") });
}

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
    const round = (value) => Number(value.toFixed(3));
    return {
      frames: deltas.length,
      meanMs: round(mean),
      p50Ms: round(pick(0.5)),
      p95Ms: round(pick(0.95)),
      maxMs: round(deltas[deltas.length - 1] ?? 0),
    };
  }, frames);
}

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
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1000);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    x: view.x,
    z: view.z,
    groundY,
    yaw,
    targetX: view.targetX,
    targetZ: view.targetZ,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
  });
}

const stabilityView = views[0];
const stabilityGroundY = terrain.sampleHeight(stabilityView.x, stabilityView.z);
const stabilityYaw = yawToward(stabilityView.x, stabilityView.z, stabilityView.targetX, stabilityView.targetZ);
await page.evaluate(({ x, z, yaw, groundY }) => {
  window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
}, { x: stabilityView.x, z: stabilityView.z, yaw: stabilityYaw, groundY: stabilityGroundY });
await page.waitForTimeout(1000);
const stabilityA = await page.screenshot({ path: path.join(outDir, `06-${label}-stationary-a.png`), timeout: 60000 });
const playerA = await page.evaluate(() => window.__UVA_PERF__?.getPlayer() ?? null);
await page.waitForTimeout(550);
const stabilityB = await page.screenshot({ path: path.join(outDir, `07-${label}-stationary-b.png`), timeout: 60000 });
const playerB = await page.evaluate(() => window.__UVA_PERF__?.getPlayer() ?? null);
const pixelStability = await comparePngs(page, stabilityA, stabilityB);
const frameTimes = await sampleFrameTimes(page);
const playerDriftMeters = playerA && playerB
  ? Math.hypot(playerB.x - playerA.x, playerB.y - playerA.y, playerB.z - playerA.z)
  : null;
const stabilityCollisionHits = collision.resolveCircle(stabilityView.x, stabilityView.z, 0.62, stabilityGroundY).length
  + collision.resolveCapsule(stabilityView.x, stabilityView.z, 0.62, stabilityGroundY + 0.03, stabilityGroundY + 1.95).length;
const stability = {
  files: [`06-${label}-stationary-a.png`, `07-${label}-stationary-b.png`],
  view: stabilityView,
  intervalMs: 550,
  playerA,
  playerB,
  playerDriftMeters,
  collisionHits: stabilityCollisionHits,
  pixelStability,
  frameTimes,
  pass: playerDriftMeters !== null
    && playerDriftMeters <= 0.01
    && stabilityCollisionHits === 0
    && pixelStability.changed025Share <= 0.2
    && pixelStability.activeBlockShare <= 0.35,
};

const summary = {
  schemaVersion: 1,
  artifact: "vegetation-high-canopy-proof",
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && results.every((result) => !result.collisionViolation)
    && stability.pass,
  environment: {
    viewport: { width: 1280, height: 800 },
    qualityPreference: "high",
    season: "autumn",
    timeOfDay: "day",
    firstPerson: true,
  },
  acceptance: {
    collision: "zero circle/capsule hits at every fixed camera destination",
    stationary: "player drift <=0.01m, zero collision hits, changed025Share <=0.2, activeBlockShare <=0.35 over a stationary 550ms pair",
    errors: "zero console and page errors",
  },
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
  },
  views: results,
  stability,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-vegetation-canopy-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
