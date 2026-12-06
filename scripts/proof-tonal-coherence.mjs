/* global performance, console */
import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const WORLD_READY_TRIANGLES = 100000;
const ENTER_TIMEOUT_MS = 90000;
const WORLD_TIMEOUT_MS = 90000;
const SETTLE_MS = 1500;
const FRAME_SAMPLE_MS = 1200;

const VIEWS = [
  {
    id: "close-colonnade-day",
    proofRole: "close colonnade",
    season: "autumn",
    timeOfDay: "day",
    x: -36.54,
    z: 55.55,
    targetX: -52.6,
    targetZ: 43.3,
    crop: { x0: 0.12, y0: 0.12, x1: 0.88, y1: 0.82 },
  },
  {
    id: "lawn-axis-day",
    proofRole: "Lawn axis",
    season: "autumn",
    timeOfDay: "day",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
    crop: { x0: 0.08, y0: 0.12, x1: 0.92, y1: 0.82 },
  },
  {
    id: "tree-building-day",
    proofRole: "tree/building interaction",
    season: "autumn",
    timeOfDay: "day",
    x: -58,
    z: 124,
    targetX: -101.93198677694024,
    targetZ: 109.49445610488226,
    crop: { x0: 0.08, y0: 0.08, x1: 0.92, y1: 0.86 },
  },
  {
    id: "distant-context-day",
    proofRole: "distant context",
    season: "autumn",
    timeOfDay: "day",
    x: -113,
    z: 286,
    targetX: -20,
    targetZ: 40,
    crop: { x0: 0.06, y0: 0.08, x1: 0.94, y1: 0.78 },
  },
  {
    id: "shadow-sensitive-sunset",
    proofRole: "dusk/shadow-sensitive control",
    season: "autumn",
    timeOfDay: "sunset",
    x: -36.54,
    z: 55.55,
    targetX: -52.6,
    targetZ: 43.3,
    crop: { x0: 0.12, y0: 0.12, x1: 0.88, y1: 0.82 },
  },
  {
    id: "dawn-colonnade-control",
    proofRole: "dawn preservation control",
    season: "summer",
    timeOfDay: "dawn",
    x: -36.54,
    z: 55.55,
    targetX: -52.6,
    targetZ: 43.3,
    crop: { x0: 0.12, y0: 0.12, x1: 0.88, y1: 0.82 },
  },
];

function usage() {
  return "Usage: npx tsx scripts/proof-tonal-coherence.mjs <url> <artifact-dir> [label] [--only=view-id,view-id]";
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

function persistedState(view) {
  return {
    version: 2,
    state: {
      settings: {
        qualityPreference: "high",
        season: view.season,
        timeOfDay: view.timeOfDay,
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
  };
}

async function analyzeScreenshot(page, screenshot, crop) {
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

    const measureRegion = (x0f, y0f, x1f, y1f) => {
      const x0 = Math.max(0, Math.floor(image.width * x0f));
      const x1 = Math.min(image.width, Math.ceil(image.width * x1f));
      const y0 = Math.max(0, Math.floor(image.height * y0f));
      const y1 = Math.min(image.height, Math.ceil(image.height * y1f));
      const width = x1 - x0;
      const height = y1 - y0;
      const data = context.getImageData(x0, y0, width, height).data;
      const luminance = new Float32Array(width * height);
      const saturation = new Float32Array(width * height);
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let warmBrick = 0;
      let vegetation = 0;
      let cyanGlass = 0;
      let paleLowChroma = 0;
      let black = 0;
      let clipped = 0;
      for (let pixel = 0; pixel < width * height; pixel += 1) {
        const offset = pixel * 4;
        const r8 = data[offset] ?? 0;
        const g8 = data[offset + 1] ?? 0;
        const b8 = data[offset + 2] ?? 0;
        const r = r8 / 255;
        const g = g8 / 255;
        const b = b8 / 255;
        const maximum = Math.max(r, g, b);
        const minimum = Math.min(r, g, b);
        const chroma = maximum - minimum;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        const sat = maximum <= 0.0001 ? 0 : chroma / maximum;
        luminance[pixel] = lum;
        saturation[pixel] = sat;
        rSum += r;
        gSum += g;
        bSum += b;
        if (r > 0.15 && r > g * 1.14 && g > b * 0.98 && r - b > 0.055 && lum < 0.78) warmBrick += 1;
        if (g > r * 1.04 && g > b * 1.08 && lum > 0.035 && lum < 0.72) vegetation += 1;
        if (b > 0.14 && b > r + 0.025 && g > r + 0.005 && chroma > 0.025 && lum < 0.58) cyanGlass += 1;
        if (minimum > 0.16 && lum > 0.27 && chroma < 0.18) paleLowChroma += 1;
        if (lum < 0.018) black += 1;
        if (r8 >= 250 || g8 >= 250 || b8 >= 250) clipped += 1;
      }
      const sortedLum = Array.from(luminance).sort((a, b) => a - b);
      const sortedSat = Array.from(saturation).sort((a, b) => a - b);
      const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)))] ?? 0;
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
      const count = width * height;
      const metric = (value) => Number(value.toFixed(5));
      return {
        sampleCount: count,
        meanRgb: [metric(rSum / count), metric(gSum / count), metric(bSum / count)],
        luminance: {
          p1: metric(percentile(sortedLum, 1)),
          p5: metric(percentile(sortedLum, 5)),
          p50: metric(percentile(sortedLum, 50)),
          p95: metric(percentile(sortedLum, 95)),
          p99: metric(percentile(sortedLum, 99)),
        },
        saturation: {
          p50: metric(percentile(sortedSat, 50)),
          p90: metric(percentile(sortedSat, 90)),
        },
        warmBrickShare: metric(warmBrick / count),
        vegetationShare: metric(vegetation / count),
        cyanGlassShare: metric(cyanGlass / count),
        paleLowChromaShare: metric(paleLowChroma / count),
        blackShare: metric(black / count),
        clippedShare: metric(clipped / count),
        localContrastMean: metric(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
      };
    };

    return {
      width: image.width,
      height: image.height,
      central: measureRegion(region.x0, region.y0, region.x1, region.y1),
      sky: measureRegion(0.15, 0.02, 0.85, 0.24),
      foreground: measureRegion(0.18, 0.66, 0.82, 0.95),
    };
  }, { pngBase64: base64, region: crop });
}

async function sampleFrames(page, durationMs) {
  return page.evaluate(async (duration) => {
    const deltas = [];
    const started = performance.now();
    let last = started;
    await new Promise((resolve) => {
      let finished = false;
      const finish = () => {
        if (!finished) {
          finished = true;
          resolve();
        }
      };
      const tick = () => {
        const now = performance.now();
        deltas.push(now - last);
        last = now;
        if (now - started >= duration) finish();
        else globalThis.requestAnimationFrame(tick);
      };
      globalThis.requestAnimationFrame((now) => {
        last = now;
        globalThis.requestAnimationFrame(tick);
      });
      globalThis.setTimeout(finish, duration + 750);
    });
    const sorted = [...deltas].sort((a, b) => a - b);
    const pick = (p) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * sorted.length)))] ?? 0;
    const mean = deltas.reduce((sum, value) => sum + value, 0) / Math.max(1, deltas.length);
    return {
      samples: deltas.length,
      durationMs: Number((last - started).toFixed(1)),
      meanMs: Number(mean.toFixed(3)),
      medianMs: Number((pick(50) ?? 0).toFixed(3)),
      p95Ms: Number((pick(95) ?? 0).toFixed(3)),
      maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
    };
  }, durationMs);
}

const cliArgs = process.argv.slice(2);
const onlyArgument = cliArgs.find((arg) => arg.startsWith("--only="));
const positionalArgs = cliArgs.filter((arg) => !arg.startsWith("--only="));
const [url, outDirArgument, labelArgument] = positionalArgs;
if (!url || !outDirArgument) {
  console.error(usage());
  process.exit(2);
}
const onlyViews = onlyArgument ? new Set(onlyArgument.slice("--only=".length).split(",").filter(Boolean)) : null;
const selectedViews = onlyViews ? VIEWS.filter((view) => onlyViews.has(view.id)) : VIEWS;
if (selectedViews.length === 0) throw new Error("--only did not match any proof view");
const label = labelArgument ?? "candidate";
const outDir = path.resolve(outDirArgument);
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const browser = await chromium.launch({ headless: true, args: ["--enable-gpu"] });
const results = [];
const failures = [];

const scenarioGroups = [];
for (const view of selectedViews) {
  const key = `${view.season}:${view.timeOfDay}`;
  let group = scenarioGroups.find((entry) => entry.key === key);
  if (!group) {
    group = { key, views: [] };
    scenarioGroups.push(group);
  }
  group.views.push(view);
}

try {
  for (const group of scenarioGroups) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript((state) => {
      globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    }, persistedState(group.views[0]));

    await page.goto(url, { waitUntil: "domcontentloaded", timeout: ENTER_TIMEOUT_MS });
    const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
    await enter.waitFor({ state: "visible", timeout: ENTER_TIMEOUT_MS });
    await enter.click({ timeout: ENTER_TIMEOUT_MS });
    await page.waitForFunction((minimumTriangles) => {
      const info = globalThis.__UVA_PERF__?.getRendererInfo?.();
      return info && info.triangles > minimumTriangles && info.calls > 0;
    }, WORLD_READY_TRIANGLES, { timeout: WORLD_TIMEOUT_MS });

    for (const view of group.views) {
      const consoleStart = consoleErrors.length;
      const pageStart = pageErrors.length;
      const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
      const groundY = terrain.sampleHeight(view.x, view.z);
      const raycastGroundY = collision.raycastDown(view.x, view.z, 80);
      const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
      const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).length;
      const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).length;
      const collisionViolation = raycastGroundY === null || Math.abs(roofDelta ?? 1) > 0.03 || circleHits > 0 || capsuleHits > 0;
      await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
        globalThis.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      }, { x: view.x, z: view.z, yaw, groundY });
      await page.waitForTimeout(SETTLE_MS);

      const screenshotName = `${label}-${view.id}.png`;
      const screenshotPath = path.join(outDir, screenshotName);
      const screenshot = await page.screenshot({ path: screenshotPath, timeout: 60000 });
      const screenshotStats = await stat(screenshotPath);
      const pixels = await analyzeScreenshot(page, screenshot, view.crop);
      const frame = await sampleFrames(page, FRAME_SAMPLE_MS);
      const state = await page.evaluate(() => ({
        player: globalThis.__UVA_PERF__?.getPlayer?.() ?? null,
        renderer: globalThis.__UVA_PERF__?.getRendererInfo?.() ?? null,
        quality: globalThis.__UVA_PERF__?.getQualityStatus?.() ?? null,
      }));
      const viewConsoleErrors = consoleErrors.slice(consoleStart);
      const viewPageErrors = pageErrors.slice(pageStart);
      if (viewConsoleErrors.length > 0) failures.push(`${view.id}: ${viewConsoleErrors.length} console errors`);
      if (viewPageErrors.length > 0) failures.push(`${view.id}: ${viewPageErrors.length} page errors`);
      if (collisionViolation) failures.push(`${view.id}: collision/grounding violation`);
      results.push({
        ...view,
        yaw: round(yaw, 8),
        groundY: round(groundY, 5),
        raycastGroundY: raycastGroundY === null ? null : round(raycastGroundY, 5),
        roofDelta: roofDelta === null ? null : round(roofDelta, 5),
        circleHits,
        capsuleHits,
        collisionViolation,
        screenshot: { file: screenshotName, bytes: screenshotStats.size },
        pixels,
        frame,
        state,
        errors: {
          console: { count: viewConsoleErrors.length, messages: viewConsoleErrors },
          page: { count: viewPageErrors.length, messages: viewPageErrors },
        },
      });
    }
    await page.close();
  }
} finally {
  await browser.close();
  collision.dispose?.();
}

const report = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  url,
  label,
  settleMs: SETTLE_MS,
  frameSampleMs: FRAME_SAMPLE_MS,
  results,
  failures,
  pass: failures.length === 0,
};
await writeFile(path.join(outDir, `${label}-tonal-coherence-report.json`), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({
  pass: report.pass,
  failures,
  views: results.map((result) => ({
    id: result.id,
    screenshot: result.screenshot.file,
    frame: result.frame,
    renderer: result.state.renderer,
    central: result.pixels.central,
    sky: result.pixels.sky,
    errors: result.errors,
  })),
}, null, 2));
if (failures.length > 0) process.exit(1);
