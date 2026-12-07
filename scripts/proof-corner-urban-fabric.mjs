import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync, rmdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const LANE_ID = "corner-urban-fabric-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/corner-urban-fabric-proof";
const phase = process.argv[4] ?? (outDir.includes("after") ? "after" : outDir.includes("before") ? "before" : "unlabeled");
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

const views = [
  {
    id: "university-avenue-streetwall",
    purpose: "walking-scale oblique view along the University Avenue storefront streetwall: continuous ground-floor depth, piers, sign bands, upper windows, and parapets",
    x: 238,
    z: 72,
    targetX: 220,
    targetZ: 10,
    crop: { x0: 0.1, y0: 0.1, x1: 0.92, y1: 0.78 },
  },
  {
    id: "corner-threshold",
    purpose: "Corner threshold into the commercial row: storefront streetwall continuity, ground contact, and roofline accents without invented intersection geometry",
    x: 286,
    z: 151,
    targetX: 299.25,
    targetZ: 139.55,
    crop: { x0: 0.12, y0: 0.1, x1: 0.9, y1: 0.78 },
  },
  {
    id: "wertland-side-street",
    purpose: "Wertland side-street fabric: domestic punched windows, stoops, and narrow-lot variation rather than continuous storefront glazing",
    x: 328,
    z: 95,
    targetX: 352,
    targetZ: 85,
    crop: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.78 },
  },
  {
    id: "close-storefront-entry",
    purpose: "close selective-depth storefront and recessed entry on the University Avenue row",
    x: 231.4,
    z: 57.95,
    targetX: 239.65,
    targetZ: 52.3,
    crop: { x0: 0.12, y0: 0.1, x1: 0.9, y1: 0.78 },
  },
  {
    id: "non-corner-control",
    purpose: "non-Corner ordinary-fabric control: no Corner storefront signage, awning, or streetwall restyle outside the bounded district",
    x: 12.07,
    z: 216,
    targetX: 25.35,
    targetZ: 230.55,
    crop: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.78 },
  },
];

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
  for (;;) {
    const active = activePerformanceMatrixProcesses();
    if (active.length === 0) return;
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
  const { unlink, rmdir } = await import("node:fs/promises");
  await unlink(LOCK_OWNER);
  await rmdir(LOCK_DIR);
}

function releaseBrowserLockSync() {
  try {
    if (readFileSync(LOCK_OWNER, "utf8") !== LANE_ID) return;
    unlinkSync(LOCK_OWNER);
    rmdirSync(LOCK_DIR);
  } catch {
    // The normal async release path reports ownership errors; this exit hook is
    // only a best-effort guard against leaking the shared lock after a crash.
  }
}

process.on("exit", releaseBrowserLockSync);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

async function analyzeScreenshotPixels(page, screenshot, crop) {
  const base64 = screenshot.toString("base64");
  return page.evaluate(async ({ pngBase64, region }) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const x0 = Math.max(0, Math.floor(image.width * region.x0));
    const x1 = Math.min(image.width, Math.ceil(image.width * region.x1));
    const y0 = Math.max(0, Math.floor(image.height * region.y0));
    const y1 = Math.min(image.height, Math.ceil(image.height * region.y1));
    const width = x1 - x0;
    const height = y1 - y0;
    const data = context.getImageData(x0, y0, width, height).data;
    const luminance = new Float32Array(width * height);
    let warmBrick = 0;
    let coolGlass = 0;
    let paleLowChroma = 0;
    let darkTrim = 0;
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const offset = pixel * 4;
      const r = (data[offset] ?? 0) / 255;
      const g = (data[offset + 1] ?? 0) / 255;
      const b = (data[offset + 2] ?? 0) / 255;
      const maximum = Math.max(r, g, b);
      const minimum = Math.min(r, g, b);
      const chroma = maximum - minimum;
      const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
      luminance[pixel] = lum;
      if (r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78) warmBrick += 1;
      if (b > 0.14 && b > r + 0.025 && g > r + 0.005 && chroma > 0.025 && lum < 0.58) coolGlass += 1;
      if (minimum > 0.16 && lum > 0.27 && chroma < 0.18) paleLowChroma += 1;
      if (lum < 0.18) darkTrim += 1;
    }
    let edgeCount = 0;
    let edgeSamples = 0;
    for (let y = 0; y < height - 1; y += 1) {
      for (let x = 0; x < width - 1; x += 1) {
        const index = y * width + x;
        const horizontal = Math.abs((luminance[index + 1] ?? 0) - (luminance[index] ?? 0));
        const vertical = Math.abs((luminance[index + width] ?? 0) - (luminance[index] ?? 0));
        if (Math.max(horizontal, vertical) >= 0.075) edgeCount += 1;
        edgeSamples += 1;
      }
    }
    const blockSize = 8;
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    for (let blockY = 0; blockY + blockSize <= height; blockY += blockSize) {
      for (let blockX = 0; blockX + blockSize <= width; blockX += blockSize) {
        let minimum = 1;
        let maximum = 0;
        for (let y = 0; y < blockSize; y += 1) {
          for (let x = 0; x < blockSize; x += 1) {
            const value = luminance[(blockY + y) * width + blockX + x] ?? 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        localContrastSum += maximum - minimum;
        localContrastBlocks += 1;
      }
    }
    const sampleCount = width * height;
    const metric = (value) => Number(value.toFixed(5));
    return {
      crop: region,
      sampleCount,
      warmBrickShare: metric(warmBrick / sampleCount),
      coolGlassShare: metric(coolGlass / sampleCount),
      paleLowChromaShare: metric(paleLowChroma / sampleCount),
      darkTrimShare: metric(darkTrim / sampleCount),
      edgeDensity: metric(edgeSamples === 0 ? 0 : edgeCount / edgeSamples),
      localContrastMean: metric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
    };
  }, { pngBase64: base64, region: crop });
}

const consoleErrors = [];
const pageErrors = [];
await waitForPerformanceMatrix();
await acquireBrowserLock();
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (message) => {
  if (message.type() === "error") consoleErrors.push(message.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
await page.addInitScript(() => {
  window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: ["the-corner"],
      foundMarks: [],
    },
  }));
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 5,
    savedAt: new Date(0).toISOString(),
    progress: { discoveredLandmarks: ["the-corner"], betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /enter the grounds/i }).first().click({ timeout: 60000 });
await page.getByRole("button", { name: /^pause$/i }).first().click({ timeout: 60000 });
await page.waitForSelector('[role="dialog"][aria-label="Paused"]', { timeout: 10000 }).catch(() => null);
await page.evaluate(() => {
  const main = document.querySelector("main");
  if (main) {
    [...main.children].forEach((child, index) => {
      if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
    });
  }
  for (const child of document.body.children) {
    if (child instanceof HTMLElement && child.id !== "root" && child.tagName !== "SCRIPT") child.style.display = "none";
  }
});
await page.waitForTimeout(2500);

const requestedViewIds = new Set(process.argv.slice(5));
const selectedViews = requestedViewIds.size > 0 ? views.filter((view) => requestedViewIds.has(view.id)) : views;
if (selectedViews.length === 0) throw new Error(`No proof views matched: ${[...requestedViewIds].join(", ")}`);

const results = [];
for (const view of selectedViews) {
  const index = views.indexOf(view);
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const raycastGroundY = collision.raycastDown(view.x, view.z, terrainY + 80);
  const groundY = raycastGroundY ?? terrainY;
  const roofDelta = raycastGroundY === null ? null : raycastGroundY - terrainY;
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
  const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits > 0 || capsuleHits > 0;
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1400);
  const screenshotName = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, screenshotName), timeout: 60000 });
  const pixels = await analyzeScreenshotPixels(page, screenshot, view.crop);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const viewConsoleErrors = consoleErrors.slice(consoleStart);
  const viewPageErrors = pageErrors.slice(pageStart);
  results.push({
    id: view.id,
    purpose: view.purpose,
    ok: !collisionViolation && viewConsoleErrors.length === 0 && viewPageErrors.length === 0,
    screenshot: screenshotName,
    view: { x: view.x, z: view.z, yaw: round(yaw, 8), targetX: view.targetX, targetZ: view.targetZ, terrainY: round(terrainY), groundY: round(groundY) },
    collision: { violation: collisionViolation, roofDelta: roofDelta === null ? null : round(roofDelta), circleHits, capsuleHits },
    pixels,
    player: state.player,
    renderer: state.renderer,
    errors: { console: viewConsoleErrors, page: viewPageErrors },
  });
}
await browser.close();
await releaseBrowserLock();
const report = {
  schemaVersion: 1,
  lane: LANE_ID,
  phase,
  url,
  generatedAt: new Date().toISOString(),
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  zeroCollisionViolations: results.every((view) => !view.collision.violation),
  totals: {
    views: results.length,
    passedViews: results.filter((view) => view.ok).length,
    failedViews: results.filter((view) => !view.ok).length,
    collisionViolations: results.filter((view) => view.collision.violation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, "corner-urban-fabric-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  zeroConsoleErrors: report.zeroConsoleErrors,
  zeroPageErrors: report.zeroPageErrors,
  zeroCollisionViolations: report.zeroCollisionViolations,
  totals: report.totals,
  views: results.map((view) => ({
    id: view.id,
    screenshot: view.screenshot,
    calls: view.renderer?.calls,
    triangles: view.renderer?.triangles,
    pixels: view.pixels,
    collisionViolation: view.collision.violation,
  })),
}, null, 2));
if (!report.zeroConsoleErrors || !report.zeroPageErrors || !report.zeroCollisionViolations) process.exitCode = 1;
