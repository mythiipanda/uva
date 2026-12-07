import { chromium } from "@playwright/test";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";
import { buildGroundCover, TURF_CLUMP_TRIANGLE_COUNT } from "../src/game/world/groundCover.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const PROOF_LOCK_OWNER = "landscape-foliage-atmosphere-v1";
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function parentPerformanceMatrixActive() {
  try {
    return execSync("ps -eo args=", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n")
      .some((line) => (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("grep"));
  } catch {
    return false;
  }
}
function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(PROOF_LOCK_DIR);
      writeFileSync(path.join(PROOF_LOCK_DIR, "owner"), PROOF_LOCK_OWNER);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      sleepSync(500);
    }
  }
}
function releaseBrowserProofLock() {
  try {
    if (readFileSync(path.join(PROOF_LOCK_DIR, "owner"), "utf8") !== PROOF_LOCK_OWNER) return;
    rmSync(path.join(PROOF_LOCK_DIR, "owner"));
    rmdirSync(PROOF_LOCK_DIR);
  } catch {
    // Do not remove another lane's replacement lock.
  }
}

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-landscape-atmosphere.mjs <url> <out-dir> [label]");
  process.exit(2);
}

while (parentPerformanceMatrixActive()) {
  console.error("waiting for active parent performance matrix before browser/GPU proof");
  sleepSync(2000);
}
acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const detail = createGroundDetailLookup(world.areas, world.lines, world.points);
const closeTree = selectVegetationCloseViewpoint(world, collision);
if (!closeTree) throw new Error("no collision-safe measured-tree close viewpoint");

function pointAt(t, l) {
  const [x, z] = axisPoint(axis, t, l);
  return { x, z };
}
function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}
function lawnView(id, note, playerT, playerL, targetT, targetL, pitch) {
  const player = pointAt(playerT, playerL);
  const target = pointAt(targetT, targetL);
  return { id, note, ...player, targetX: target.x, targetZ: target.z, pitch };
}

const dayViews = [
  {
    id: "canopy-close-measured",
    note: "collision-safe measured-tree view: crown reads as a connected walking-scale canopy volume rather than detached brittle cards",
    x: closeTree.x,
    z: closeTree.z,
    targetX: closeTree.targetX,
    targetZ: closeTree.targetZ,
    pitch: 0,
  },
  {
    id: "canopy-lawn-axis",
    note: "Lawn-axis tree composition: repeated measured crowns remain coherent while preserving lawn/path/Rotunda depth",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
    pitch: 0.02,
  },
  lawnView(
    "turf-close-walking",
    "close walking-scale Lawn turf: continuous mown coverage without angular patches or crosshatch grain",
    150, -4, 158, 3, -0.42,
  ),
  lawnView(
    "turf-glancing-axis",
    "glancing Lawn-axis turf: minified fiber detail should dissolve into continuous grass rather than diagonal moire",
    115, -16, 190, 12, -0.08,
  ),
  lawnView(
    "turf-distant-control",
    "distant Lawn control: close-detail carrier ring should be invisible and broad turf should stay stable",
    70, 0, 310, 0, 0.02,
  ),
];
const eveningView = {
  id: "evening-lotl-canopy",
  note: "sunset Lighting-of-the-Lawn composition: warm installation response and low-sun canopy edge depth without extra lights or geometry",
  x: -42,
  z: 126,
  targetX: -4,
  targetZ: 24,
  pitch: 0.03,
};

const costProbeCover = buildGroundCover(world, terrain, { groundDetail: detail });
const turfCostView = dayViews.find((view) => view.id === "turf-close-walking") ?? dayViews[0];
costProbeCover.updateView(turfCostView.x, turfCostView.z);
const isolatedTurfCost = {
  measuredAtView: turfCostView.id,
  staticEntries: costProbeCover.stats.staticEntries,
  nearEntries: costProbeCover.stats.nearEntries,
  carrierTrianglesEach: TURF_CLUMP_TRIANGLE_COUNT,
  staticTriangles: costProbeCover.stats.staticEntries * TURF_CLUMP_TRIANGLE_COUNT,
  nearTriangles: costProbeCover.stats.nearEntries * TURF_CLUMP_TRIANGLE_COUNT,
  drawCalls: 2,
};
costProbeCover.dispose();

async function analyzeScreenshot(analysisPage, buffer) {
  return analysisPage.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("analysis canvas unavailable");
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height);
    const width = image.width;
    const height = image.height;
    const y0 = Math.floor(height * 0.52);
    const luminance = new Float32Array(width * height);
    let greenSamples = 0;
    let chroma = 0;
    let warmSamples = 0;
    for (let y = y0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        const offset = index * 4;
        const r = (pixels.data[offset] ?? 0) / 255;
        const g = (pixels.data[offset + 1] ?? 0) / 255;
        const b = (pixels.data[offset + 2] ?? 0) / 255;
        luminance[index] = r * 0.2126 + g * 0.7152 + b * 0.0722;
        if (g > r * 1.04 && g > b * 1.08) {
          greenSamples += 1;
          chroma += g - (r + b) * 0.5;
        }
        if (r > g * 1.03 && g > b * 1.15) warmSamples += 1;
      }
    }
    let gradientSum = 0;
    let gradientCount = 0;
    const gradients = [];
    for (let y = y0 + 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const magnitude = Math.hypot(
          ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5,
          ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5,
        );
        gradients.push(magnitude);
        gradientSum += magnitude;
        gradientCount += 1;
      }
    }
    gradients.sort((a, b) => a - b);
    const round = (value) => Number(value.toFixed(5));
    const lowerSamples = Math.max(1, (height - y0) * width);
    return {
      lowerHalfGreenShare: round(greenSamples / lowerSamples),
      greenMeanChrominance: round(chroma / Math.max(1, greenSamples)),
      warmLowerShare: round(warmSamples / lowerSamples),
      lowerHalfGradientMean: round(gradientSum / Math.max(1, gradientCount)),
      lowerHalfGradientP95: round(gradients[Math.floor((gradients.length - 1) * 0.95)] ?? 0),
    };
  }, buffer.toString("base64"));
}

async function sampleFrameTimes(page, frames = 36) {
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
    const round = (value) => Number(value.toFixed(3));
    return {
      frames: deltas.length,
      meanMs: round(deltas.reduce((sum, value) => sum + value, 0) / Math.max(1, deltas.length)),
      p50Ms: round(deltas[Math.floor((deltas.length - 1) * 0.5)] ?? 0),
      p95Ms: round(deltas[Math.floor((deltas.length - 1) * 0.95)] ?? 0),
      maxMs: round(deltas[deltas.length - 1] ?? 0),
    };
  }, frames);
}

async function configurePage(page, timeOfDay, consoleErrors, pageErrors) {
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((nextTimeOfDay) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: "autumn",
          timeOfDay: nextTimeOfDay,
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
  }, timeOfDay);
}

async function enterGrounds(page) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /enter the grounds/i }).first().waitFor({ state: "visible", timeout: 90000 });
  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    if (!button) throw new Error("Enter the Grounds button unavailable");
    button.click();
  });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);
}

let currentPitch = 0;
async function setPitch(page, targetPitch) {
  const deltaPixels = (currentPitch - targetPitch) / 0.0024;
  if (Math.abs(deltaPixels) >= 1) {
    await page.evaluate(({ delta }) => {
      const canvas = document.querySelector("canvas");
      if (!canvas) throw new Error("game canvas unavailable");
      const startX = 640;
      const startY = 400;
      canvas.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY,
      }));
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        window.dispatchEvent(new PointerEvent("pointermove", {
          bubbles: true,
          pointerId: 77,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY + (delta * step) / steps,
        }));
      }
      window.dispatchEvent(new PointerEvent("pointerup", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY + delta,
      }));
    }, { delta: deltaPixels });
    await page.waitForTimeout(160);
  }
  currentPitch = targetPitch;
}

async function captureView(page, analysisPage, outDirPath, view, ordinal, modeLabel) {
  const groundY = terrain.sampleHeight(view.x, view.z);
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await setPitch(page, view.pitch);
  await page.waitForTimeout(850);
  const filename = `${String(ordinal).padStart(2, "0")}-${label}-${modeLabel}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDirPath, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const metrics = await analyzeScreenshot(analysisPage, screenshot);
  return {
    id: view.id,
    mode: modeLabel,
    note: view.note,
    file: filename,
    x: view.x,
    z: view.z,
    groundY,
    yaw,
    pitch: view.pitch,
    targetX: view.targetX,
    targetZ: view.targetZ,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    metrics,
  };
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({
  headless: true,
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
const results = [];
try {
  const analysisPage = await browser.newPage();
  const dayPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await configurePage(dayPage, "day", consoleErrors, pageErrors);
  await enterGrounds(dayPage);
  currentPitch = 0;
  for (const [index, view] of dayViews.entries()) {
    results.push(await captureView(dayPage, analysisPage, outDir, view, index + 1, "day"));
  }
  const frameTimes = await sampleFrameTimes(dayPage);
  await dayPage.close();

  const eveningPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await configurePage(eveningPage, "sunset", consoleErrors, pageErrors);
  await enterGrounds(eveningPage);
  currentPitch = 0;
  results.push(await captureView(eveningPage, analysisPage, outDir, eveningView, dayViews.length + 1, "sunset"));
  // Let first-use sunset shader compilation settle before measuring steady
  // frame pacing; otherwise the sample conflates one-time program warm-up with
  // the recurring cost of the lighting change.
  await eveningPage.waitForTimeout(1000);
  const eveningFrameTimes = await sampleFrameTimes(eveningPage);
  await eveningPage.waitForTimeout(1000);
  const eveningFrameTimesSteady = await sampleFrameTimes(eveningPage);
  await eveningPage.close();

  const collisionHits = results.reduce((sum, result) => sum + result.collisionCircleHits.length + result.collisionCapsuleHits.length, 0);
  const output = {
    generatedAt: new Date().toISOString(),
    url,
    label,
    lane: PROOF_LOCK_OWNER,
    evidenceLabels: {
      terrainAndTreePositions: "measured/derived production world data",
      turfBladeScale: "derived coarse clump-scale inference, not measured blade imagery",
      canopyCore: "derived support geometry constrained by measured crown radii",
      eveningWarmth: "inference from documented warm low sun and Lighting-of-the-Lawn installation; coefficients are visual calibration, not measured irradiance",
    },
    isolatedTurfCost,
    results,
    frameTimes,
    eveningFrameTimes,
    eveningFrameTimesSteady,
    totals: {
      collisionHits,
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
    },
    consoleErrors,
    pageErrors,
    pass: collisionHits === 0 && consoleErrors.length === 0 && pageErrors.length === 0,
  };
  await writeFile(path.join(outDir, `${label}-landscape-atmosphere-proof.json`), `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ pass: output.pass, collisionHits, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, outDir }, null, 2));
  if (!output.pass) process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
