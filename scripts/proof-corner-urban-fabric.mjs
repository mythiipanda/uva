import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const url = process.argv[2] ?? "http://localhost:4444";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/corner-urban-fabric-proof";
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);

const views = [
  {
    id: "close-corner-building-anchor",
    purpose: "close manual-anchor Corner Building storefront, entrance, upper domestic windows, and roofline",
    x: 310,
    z: 212,
    targetX: 299,
    targetZ: 199,
    crop: { x0: 0.16, y0: 0.12, x1: 0.86, y1: 0.78 },
  },
  {
    id: "oblique-university-avenue-streetwall",
    purpose: "oblique walking view along the University Avenue storefront streetwall",
    x: 238,
    z: 72,
    targetX: 220,
    targetZ: 10,
    crop: { x0: 0.12, y0: 0.12, x1: 0.9, y1: 0.76 },
  },
  {
    id: "glancing-storefront-facade",
    purpose: "glancing view across storefront glazing, piers, sign band, and wall plane stability",
    x: 232,
    z: 62,
    targetX: 226,
    targetZ: 32,
    crop: { x0: 0.14, y0: 0.13, x1: 0.88, y1: 0.76 },
  },
  {
    id: "small-house-wertland-control",
    purpose: "small-house side-street control: domestic punched windows and stoop without continuous storefront glazing",
    x: 328,
    z: 95,
    targetX: 352,
    targetZ: 85,
    crop: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.78 },
  },
  {
    id: "distant-context-west-main",
    purpose: "distant/context control over the connected Corner commercial and small-house fabric",
    x: 293,
    z: 149,
    targetX: 214,
    targetZ: 34,
    crop: { x0: 0.05, y0: 0.16, x1: 0.95, y1: 0.72 },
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
const browser = await chromium.launch({ headless: true });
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
      discoveredLandmarks: [],
      foundMarks: [],
    },
  }));
});
await page.goto(url, { waitUntil: "domcontentloaded" });
await page.getByRole("button", { name: /enter the grounds/i }).first().click({ timeout: 60000 });
await page.waitForTimeout(2500);

const requestedViewIds = new Set(process.argv.slice(4));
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
const report = {
  schemaVersion: 1,
  lane: "corner-urban-fabric-depth-v1-20261206a",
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
