import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "atmosphere-light-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-atmosphere-light.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function activePerformanceMatrix() {
  try {
    const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
    return output.split("\n").filter((line) =>
      (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("proof-atmosphere-light"),
    );
  } catch {
    return [];
  }
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    const active = activePerformanceMatrix();
    if (active.length > 0) {
      if (Date.now() - started > 15 * 60 * 1000) throw new Error(`performance matrix still active: ${active[0].trim()}`);
      await sleep(2000);
      continue;
    }
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) return;
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function lineFrameAt(world, lineId, fraction, lateralOffset = 0) {
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw new Error(`missing proof line ${lineId}`);
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index];
    const b = line.points[index + 1];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  const station = Math.max(0, Math.min(length, fraction * length));
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1] < station) index += 1;
  const a = line.points[index];
  const b = line.points[index + 1];
  const segmentLength = Math.max(1e-7, cumulative[index + 1] - cumulative[index]);
  const t = (station - cumulative[index]) / segmentLength;
  const dx = (b[0] - a[0]) / segmentLength;
  const dz = (b[1] - a[1]) / segmentLength;
  return {
    x: a[0] + (b[0] - a[0]) * t + dz * lateralOffset,
    z: a[1] + (b[1] - a[1]) * t - dx * lateralOffset,
  };
}

function lineView(world, id, note, lineId, playerFraction, targetFraction, pitch) {
  const player = lineFrameAt(world, lineId, playerFraction, 0);
  const target = lineFrameAt(world, lineId, targetFraction, 0);
  return { id, note, ...player, targetX: target.x, targetZ: target.z, pitch };
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const views = [
  {
    id: "lawn-axis",
    note: "Lawn-axis walking composition toward the Rotunda: sky gradient, white trim, brick, turf, trees, and aerial depth",
    x: -66.11435545133666,
    z: 156.07282529143617,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
    pitch: 0.02,
  },
  {
    id: "mcintire-central-hardscape",
    note: "McIntire/central academic hardscape: raking outdoor depth and contact across court-scale masonry and pavement",
    x: -190,
    z: 220,
    targetX: -232,
    targetZ: 246,
    pitch: 0,
  },
  lineView(
    world,
    "corner-west-main",
    "Corner/West Main walking corridor: restrained horizon haze, brick/storefront shade, pavement contact, and natural outdoor separation",
    "w911087681",
    0.62,
    0.94,
    -0.06,
  ),
  lineView(
    world,
    "outer-walking-route",
    "outer Alderman walking route: terrain, road/sidewalk edges, trees, and horizon must retain depth without overfogging",
    "w929314306",
    0.45,
    0.86,
    -0.06,
  ),
  lineView(
    world,
    "scott-athletics-edge",
    "Scott athletics approach edge: large masses and open terrain need soft contact and aerial separation at walking scale",
    "w935852720",
    0.45,
    0.78,
    -0.04,
  ),
  {
    id: "madison-bowl",
    note: "Madison Bowl rim cross-view: open turf bowl, perimeter trees/buildings, sky gradient, and terrain contact",
    x: 40,
    z: -218,
    targetX: 128,
    targetZ: -238,
    pitch: 0.026,
  },
];

const modes = [
  { id: "winter-day", season: "winter", timeOfDay: "day" },
  { id: "winter-evening", season: "winter", timeOfDay: "sunset" },
  { id: "summer-day", season: "summer", timeOfDay: "day" },
  { id: "summer-evening", season: "summer", timeOfDay: "sunset" },
];

function persistedState(mode) {
  return {
    version: 2,
    state: {
      settings: {
        qualityPreference: "high",
        season: mode.season,
        timeOfDay: mode.timeOfDay,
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

async function analyzeScreenshot(page, screenshot) {
  return page.evaluate(async (pngBase64) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("analysis canvas unavailable");
    context.drawImage(image, 0, 0);
    const measure = (name, xf0, yf0, xf1, yf1) => {
      const x0 = Math.floor(image.width * xf0);
      const y0 = Math.floor(image.height * yf0);
      const width = Math.ceil(image.width * (xf1 - xf0));
      const height = Math.ceil(image.height * (yf1 - yf0));
      const data = context.getImageData(x0, y0, width, height).data;
      const luminance = [];
      let r = 0;
      let g = 0;
      let b = 0;
      let chroma = 0;
      let warm = 0;
      let blown = 0;
      let crushed = 0;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        const pr = (data[i] ?? 0) / 255;
        const pg = (data[i + 1] ?? 0) / 255;
        const pb = (data[i + 2] ?? 0) / 255;
        const lum = pr * 0.2126 + pg * 0.7152 + pb * 0.0722;
        luminance.push(lum);
        r += pr;
        g += pg;
        b += pb;
        chroma += Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
        warm += pr - pb;
        if (lum >= 0.965) blown += 1;
        if (lum <= 0.025) crushed += 1;
        count += 1;
      }
      luminance.sort((a, b) => a - b);
      const percentile = (p) => luminance[Math.min(luminance.length - 1, Math.floor((luminance.length - 1) * p))] ?? 0;
      const round = (value) => Number(value.toFixed(5));
      return {
        name,
        rgb: [round(r / count), round(g / count), round(b / count)],
        luminance: round((r * 0.2126 + g * 0.7152 + b * 0.0722) / count),
        luminanceP1: round(percentile(0.01)),
        luminanceP10: round(percentile(0.1)),
        luminanceP90: round(percentile(0.9)),
        luminanceP99: round(percentile(0.99)),
        luminanceContrast: round(percentile(0.9) - percentile(0.1)),
        chromaMean: round(chroma / count),
        warmthMean: round(warm / count),
        blownShare: round(blown / count),
        crushedShare: round(crushed / count),
      };
    };
    return {
      width: image.width,
      height: image.height,
      sky: measure("sky", 0.15, 0.03, 0.85, 0.27),
      horizon: measure("horizon", 0.1, 0.28, 0.9, 0.58),
      nearField: measure("nearField", 0.15, 0.62, 0.85, 0.96),
    };
  }, screenshot.toString("base64"));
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

async function enterGrounds(page, mode) {
  await page.addInitScript((state) => {
    globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
  }, persistedState(mode));
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter the grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(globalThis.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1400);
}

async function configurePage(page, consoleErrors, pageErrors) {
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
}

async function captureMode(browser, mode, consoleErrors, pageErrors) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await configurePage(page, consoleErrors, pageErrors);
  await enterGrounds(page, mode);
  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      await page.mouse.move(640, 400);
      await page.mouse.down();
      for (let step = 1; step <= 8; step += 1) {
        await page.mouse.move(640, 400 + (deltaPixels * step) / 8);
      }
      await page.mouse.up();
      await page.waitForTimeout(120);
    }
    currentPitch = targetPitch;
  }
  const captures = [];
  for (const view of views) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = collision.raycastDown(view.x, view.z, terrainY + 3) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      globalThis.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    await page.waitForTimeout(650);
    const filename = `${label}-${mode.id}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: globalThis.__UVA_PERF__?.getPlayer?.() ?? null,
      renderer: globalThis.__UVA_PERF__?.getRendererInfo?.() ?? null,
      quality: globalThis.__UVA_PERF__?.getQualityStatus?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    captures.push({
      id: view.id,
      mode: mode.id,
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
      metrics: await analyzeScreenshot(page, screenshot),
    });
  }
  await page.waitForTimeout(900);
  const frameTimes = await sampleFrameTimes(page);
  await page.close();
  return { mode, captures, frameTimes };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserProofLock();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
try {
  const modeResults = [];
  for (const mode of modes) {
    modeResults.push(await captureMode(browser, mode, consoleErrors, pageErrors));
  }
  const captures = modeResults.flatMap((result) => result.captures);
  const collisionHits = captures.reduce((sum, capture) => sum + capture.collisionCircleHits.length + capture.collisionCapsuleHits.length, 0);
  const maxBlownShare = Math.max(...captures.map((capture) => capture.metrics.sky.blownShare));
  const maxCrushedNearShare = Math.max(...captures.map((capture) => capture.metrics.nearField.crushedShare));
  const minHorizonContrast = Math.min(...captures.map((capture) => capture.metrics.horizon.luminanceContrast));
  const pass = collisionHits === 0 && consoleErrors.length === 0 && pageErrors.length === 0 && maxBlownShare < 0.08 && maxCrushedNearShare < 0.08;
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    url,
    label,
    lane: LANE_ID,
    chromiumArgs: VULKAN_ARGS,
    evidenceLabels: {
      geographyAndViewRoutes: "measured/derived production world data; fixed proof viewpoints only",
      atmosphereCoefficients: "authored visual calibration informed by seasonal solar geometry, not measured irradiance",
      pass: "machine sanity gate only; full-size image inspection remains required",
    },
    modes: modeResults.map((result) => ({
      ...result.mode,
      frameTimes: result.frameTimes,
      captures: result.captures,
    })),
    totals: {
      captureCount: captures.length,
      collisionHits,
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
      maxBlownSkyShare: maxBlownShare,
      maxCrushedNearShare,
      minHorizonContrast,
    },
    consoleErrors,
    pageErrors,
    pass,
  };
  await writeFile(path.join(outDir, `${label}-atmosphere-light-proof.json`), `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ pass, captures: captures.length, collisionHits, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, outDir }, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
