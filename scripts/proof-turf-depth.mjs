import { chromium } from "@playwright/test";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-turf-depth.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const axis = lawnAxis(world);
if (!axis) throw new Error("Lawn axis unavailable");
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const detail = createGroundDetailLookup(world.areas, world.lines, world.points);

function worldPoint(t, l) {
  const [x, z] = axisPoint(axis, t, l);
  return { x, z };
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function viewDefinition(id, note, playerT, playerL, targetT, targetL, pitch, stabilityPair = false) {
  const player = worldPoint(playerT, playerL);
  const target = worldPoint(targetT, targetL);
  return {
    id,
    note,
    axis: { playerT, playerL, targetT, targetL },
    ...player,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    stabilityPair,
  };
}

const views = [
  viewDefinition(
    "close-turf-walking",
    "walking-scale close Lawn turf: foreground should read as overlapping fine grass clumps rather than isolated dark symbols",
    150,
    -4,
    158,
    3,
    -0.42,
    true,
  ),
  viewDefinition(
    "lawn-axis-context",
    "mid-range Lawn axis/context: turf texture should remain coherent without crowding the panel or path rhythm",
    115,
    -16,
    190,
    12,
    -0.06,
    true,
  ),
  viewDefinition(
    "path-edge-transition",
    "path-edge transition: turf should thicken toward the maintained edge while circulation corridors remain visibly excluded",
    167,
    5,
    176,
    5,
    -0.3,
    false,
  ),
  viewDefinition(
    "distant-control",
    "distant Lawn control: close clump detail should settle into clean turf rather than high-frequency noise",
    70,
    0,
    310,
    0,
    0.02,
    false,
  ),
];

async function analyzeScreenshotPixels(page, screenshot) {
  const base64 = screenshot.toString("base64");
  return page.evaluate(async (pngBase64) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const width = image.width;
    const height = image.height;
    const data = context.getImageData(0, 0, width, height).data;
    const lowerY0 = Math.floor(height * 0.48);
    let samples = 0;
    let greenSamples = 0;
    let darkGreenSamples = 0;
    let paleGreenSamples = 0;
    let lowLuminanceGreenSamples = 0;
    let luminanceSum = 0;
    let greenChrominanceSum = 0;
    const luminance = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        luminance[y * width + x] = r * 0.2126 + g * 0.7152 + b * 0.0722;
        if (y < lowerY0) continue;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (!greenish) continue;
        greenSamples += 1;
        const lum = luminance[y * width + x] ?? 0;
        luminanceSum += lum;
        greenChrominanceSum += g - (r + b) * 0.5;
        if (lum < 0.16) darkGreenSamples += 1;
        if (lum < 0.1) lowLuminanceGreenSamples += 1;
        if (lum > 0.28) paleGreenSamples += 1;
      }
    }
    const blockSize = 8;
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    for (let blockY = lowerY0; blockY + blockSize <= height; blockY += blockSize) {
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
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      lowerHalfGreenShare: round(samples === 0 ? 0 : greenSamples / samples),
      greenMeanLuminance: round(greenSamples === 0 ? 0 : luminanceSum / greenSamples),
      greenMeanChrominance: round(greenSamples === 0 ? 0 : greenChrominanceSum / greenSamples),
      darkGreenShare: round(greenSamples === 0 ? 0 : darkGreenSamples / greenSamples),
      veryDarkGreenShare: round(greenSamples === 0 ? 0 : lowLuminanceGreenSamples / greenSamples),
      paleGreenShare: round(greenSamples === 0 ? 0 : paleGreenSamples / greenSamples),
      lowerHalfLocalContrastMean: round(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
    };
  }, base64);
}

async function compareScreenshots(page, before, after) {
  return page.evaluate(async ([a64, b64]) => {
    const decode = async (pngBase64) => {
      const image = new globalThis.Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    };
    const a = await decode(a64);
    const b = await decode(b64);
    if (a.width !== b.width || a.height !== b.height) return { comparable: false, reason: "dimension-mismatch" };
    let sum = 0;
    let max = 0;
    let changed = 0;
    const count = a.width * a.height;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const diff = Math.max(
        Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
        Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
        Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
      );
      sum += diff;
      max = Math.max(max, diff);
      if (diff > 2) changed += 1;
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      maxChannelDifference: max,
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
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
await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
await page.waitForTimeout(1800);

let currentPitch = 0;
async function setPitch(targetPitch) {
  const deltaPixels = (currentPitch - targetPitch) / 0.0024;
  if (Math.abs(deltaPixels) >= 1) {
    await page.evaluate(({ delta }) => {
      const canvas = globalThis.document.querySelector("canvas");
      if (!canvas) throw new Error("game canvas unavailable");
      const startX = 640;
      const startY = 400;
      canvas.dispatchEvent(new globalThis.PointerEvent("pointerdown", {
        bubbles: true,
        pointerId: 77,
        pointerType: "mouse",
        button: 0,
        clientX: startX,
        clientY: startY,
      }));
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        globalThis.dispatchEvent(new globalThis.PointerEvent("pointermove", {
          bubbles: true,
          pointerId: 77,
          pointerType: "mouse",
          clientX: startX,
          clientY: startY + (delta * step) / steps,
        }));
      }
      globalThis.dispatchEvent(new globalThis.PointerEvent("pointerup", {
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

const results = [];
for (const [index, view] of views.entries()) {
  const groundY = terrain.sampleHeight(view.x, view.z);
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await setPitch(view.pitch);
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const screenshotStats = await stat(path.join(outDir, filename));
  const pixels = await analyzeScreenshotPixels(page, screenshot);
  let stability = null;
  if (view.stabilityPair) {
    await page.waitForTimeout(520);
    const stabilityFilename = filename.replace(".png", "-stability-b.png");
    const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
    stability = {
      firstFile: filename,
      secondFile: stabilityFilename,
      separationMs: 520,
      comparison: await compareScreenshots(page, screenshot, second),
    };
  }
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
  }));
  const placement = detail.samplePlacement(view.x, view.z);
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    bytes: screenshotStats.size,
    axis: view.axis,
    x: view.x,
    z: view.z,
    groundY,
    yaw,
    pitch: view.pitch,
    targetX: view.targetX,
    targetZ: view.targetZ,
    placement,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    pixels,
    stability,
  });
}

const summary = {
  schemaVersion: 1,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-turf-depth-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, outDir }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
