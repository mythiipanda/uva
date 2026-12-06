import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/facade-speckle-proof";
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

const views = [
  {
    id: "lawn-colonnade-brick-walking",
    x: -36.54,
    z: 55.55,
    targetX: -52.6,
    targetZ: 43.3,
    purpose: "broad colonnade and brick/mineral wall at walking scale",
    crop: { x0: 0.18, y0: 0.17, x1: 0.83, y1: 0.59 },
  },
  {
    id: "mccormick-hancock-oblique-control",
    x: -715,
    z: -5,
    targetX: -715,
    targetZ: -40,
    purpose: "McCormick/Hancock oblique aperture control",
    crop: { x0: 0.18, y0: 0.15, x1: 0.86, y1: 0.66 },
  },
  {
    id: "kent-dabney-rhythm-control",
    x: -682,
    z: 62,
    targetX: -660,
    targetZ: 62,
    purpose: "Kent/Dabney aperture rhythm control",
    crop: { x0: 0.03, y0: 0.18, x1: 0.98, y1: 0.58 },
  },
  {
    id: "lawn-axis-distant-control",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
    purpose: "distant Lawn-axis brick/mineral control",
    crop: { x0: 0.05, y0: 0.30, x1: 0.95, y1: 0.54 },
  },
];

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
    let paleLowChroma = 0;
    let warmBrick = 0;
    let coolGlass = 0;
    let highFrequencySum = 0;
    let highFrequencySamples = 0;
    let isolatedBright = 0;
    let isolatedDark = 0;
    let isolatedSamples = 0;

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
      if (minimum > 0.16 && lum > 0.27 && chroma < 0.18) paleLowChroma += 1;
      if (r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78) warmBrick += 1;
      if (b > 0.14 && b > r + 0.025 && g > r + 0.005 && chroma > 0.025 && lum < 0.58) coolGlass += 1;
    }

    for (let y = 0; y < height - 1; y += 1) {
      for (let x = 0; x < width - 1; x += 1) {
        const index = y * width + x;
        const horizontal = Math.abs((luminance[index + 1] ?? 0) - (luminance[index] ?? 0));
        const vertical = Math.abs((luminance[index + width] ?? 0) - (luminance[index] ?? 0));
        highFrequencySum += (horizontal + vertical) * 0.5;
        highFrequencySamples += 1;
      }
    }

    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const index = y * width + x;
        const center = luminance[index] ?? 0;
        let neighborSum = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            neighborSum += luminance[(y + dy) * width + x + dx] ?? 0;
          }
        }
        const neighborMean = neighborSum / 8;
        if (center - neighborMean > 0.075 && center > 0.28) isolatedBright += 1;
        if (neighborMean - center > 0.075 && center < 0.62) isolatedDark += 1;
        isolatedSamples += 1;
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
    const roundMetric = (value) => Number(value.toFixed(5));
    return {
      width: image.width,
      height: image.height,
      crop: region,
      sampleCount,
      warmBrickShare: roundMetric(warmBrick / sampleCount),
      coolGlassShare: roundMetric(coolGlass / sampleCount),
      paleLowChromaShare: roundMetric(paleLowChroma / sampleCount),
      highFrequencyMean: roundMetric(highFrequencySamples === 0 ? 0 : highFrequencySum / highFrequencySamples),
      isolatedBrightShare: roundMetric(isolatedSamples === 0 ? 0 : isolatedBright / isolatedSamples),
      isolatedDarkShare: roundMetric(isolatedSamples === 0 ? 0 : isolatedDark / isolatedSamples),
      localContrastMean: roundMetric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
    };
  }, { pngBase64: base64, region: crop });
}

const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));
const proofQuality = process.env.UVA_PROOF_QUALITY ?? "high";
await page.addInitScript((qualityPreference) => {
  window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference, season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
}, proofQuality);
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
  const screenshotName = `${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, screenshotName), timeout: 60000 });
  const pixels = await analyzeScreenshotPixels(page, screenshot, view.crop);
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  results.push({
    ...view,
    yaw: round(yaw, 8),
    groundY: round(groundY, 5),
    raycastGroundY: raycastGroundY === null ? null : round(raycastGroundY, 5),
    roofDelta: roofDelta === null ? null : round(roofDelta, 5),
    circleHits,
    capsuleHits,
    collisionViolation,
    screenshot: screenshotName,
    pixels,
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
  lane: "brick-mineral-speckle-refinement-v1",
  url,
  generatedAt: new Date().toISOString(),
  zeroConsoleErrors: consoleErrors.length === 0,
  zeroPageErrors: pageErrors.length === 0,
  zeroCollisionViolations,
  consoleErrors,
  pageErrors,
  views: results,
};
await writeFile(path.join(outDir, "facade-speckle-proof.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  zeroConsoleErrors: report.zeroConsoleErrors,
  zeroPageErrors: report.zeroPageErrors,
  zeroCollisionViolations,
  views: results.map((view) => ({
    id: view.id,
    screenshot: view.screenshot,
    player: view.state.player,
    calls: view.state.renderer?.calls,
    triangles: view.state.renderer?.triangles,
    pixels: view.pixels,
    collisionViolation: view.collisionViolation,
  })),
}, null, 2));
if (consoleErrors.length > 0 || pageErrors.length > 0 || !zeroCollisionViolations) process.exitCode = 1;
