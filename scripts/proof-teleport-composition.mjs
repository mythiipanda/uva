import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createTeleportMassingVolumes, teleportMassingVolumesForLandmark } from "../src/game/world/teleport-massing.ts";
import { measureArrivalFraming } from "../src/game/world/teleport-framing.ts";
import { measureArrivalTerrainStability } from "../src/game/world/teleport-terrain.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "teleport-arrival-composition-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const SETTLE_MS = 4450;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 12 * 60 * 1000) {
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
  if (owner !== LANE_ID) throw new Error(`refusing to release browser proof lock owned by ${owner}`);
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

function assertNoPerformanceMatrix() {
  const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
  const active = output.split("\n").filter((line) =>
    (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("proof-teleport-composition"),
  );
  if (active.length > 0) throw new Error(`parent performance matrix active; browser proof must wait: ${active[0].trim()}`);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

async function analyzeScreenshotPixels(page, screenshot) {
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
    const measureRegion = (x0f, y0f, x1f, y1f) => {
      const x0 = Math.floor(width * x0f);
      const x1 = Math.ceil(width * x1f);
      const y0 = Math.floor(height * y0f);
      const y1 = Math.ceil(height * y1f);
      let samples = 0;
      let uniformLowChroma = 0;
      let darkLowChroma = 0;
      let paleLowChroma = 0;
      let greenForeground = 0;
      let sky = 0;
      const luminance = new Float32Array((x1 - x0) * (y1 - y0));
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const offset = (y * width + x) * 4;
          const r = (data[offset] ?? 0) / 255;
          const g = (data[offset + 1] ?? 0) / 255;
          const b = (data[offset + 2] ?? 0) / 255;
          const maximum = Math.max(r, g, b);
          const minimum = Math.min(r, g, b);
          const chroma = maximum - minimum;
          const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
          luminance[(y - y0) * (x1 - x0) + (x - x0)] = lum;
          samples += 1;
          if (chroma < 0.11) uniformLowChroma += 1;
          if (chroma < 0.11 && lum < 0.25) darkLowChroma += 1;
          if (chroma < 0.16 && lum > 0.42) paleLowChroma += 1;
          if (g > r * 1.08 && g > b * 1.25 && lum > 0.12) greenForeground += 1;
          if (b > r * 1.08 && b > 0.35 && lum > 0.35) sky += 1;
        }
      }
      const blockSize = 8;
      let contrastSum = 0;
      let contrastBlocks = 0;
      for (let blockY = 0; blockY + blockSize <= y1 - y0; blockY += blockSize) {
        for (let blockX = 0; blockX + blockSize <= x1 - x0; blockX += blockSize) {
          let minimum = 1;
          let maximum = 0;
          for (let yy = 0; yy < blockSize; yy += 1) {
            for (let xx = 0; xx < blockSize; xx += 1) {
              const lum = luminance[(blockY + yy) * (x1 - x0) + blockX + xx] ?? 0;
              minimum = Math.min(minimum, lum);
              maximum = Math.max(maximum, lum);
            }
          }
          contrastSum += maximum - minimum;
          contrastBlocks += 1;
        }
      }
      const metric = (value) => Number(value.toFixed(5));
      return {
        uniformLowChromaShare: metric(uniformLowChroma / samples),
        darkLowChromaShare: metric(darkLowChroma / samples),
        paleLowChromaShare: metric(paleLowChroma / samples),
        greenShare: metric(greenForeground / samples),
        skyShare: metric(sky / samples),
        localContrastMean: metric(contrastBlocks === 0 ? 0 : contrastSum / contrastBlocks),
      };
    };
    return {
      width,
      height,
      center: measureRegion(0.22, 0.18, 0.78, 0.72),
      lowerForeground: measureRegion(0.08, 0.58, 0.92, 0.96),
      upperContext: measureRegion(0.08, 0.05, 0.92, 0.45),
    };
  }, screenshot.toString("base64"));
}

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node scripts/proof-teleport-composition.mjs <url> <out-dir> [label]");
  process.exit(2);
}

assertNoPerformanceMatrix();
await acquireBrowserProofLock();
let browser;
try {
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const planner = createTeleportPlanner(world, collision);
  const massingVolumes = createTeleportMassingVolumes(world, terrain);
  const landmarkIds = [
    "scott-stadium",
    "mcintire-amphitheatre",
    "john-paul-jones-arena",
    "memorial-gymnasium",
    "new-cabell-hall",
    "shannon-library",
    "observatory-hill",
  ];
  const views = landmarkIds.map((landmarkId) => {
    const destination = planner.destinationFor(landmarkId, 0);
    if (!destination) throw new Error(`planner returned no destination for ${landmarkId}`);
    return { id: landmarkId, kind: "production-teleport", destination };
  });

  const campbell = world.buildings.find((building) => building.id === "w44528176");
  if (campbell) {
    const targetX = -41.8;
    const targetZ = -333.2;
    const x = -3.7;
    const z = -320.2;
    const groundY = collision.raycastDown(x, z, terrain.sampleHeight(x, z) + 80);
    if (groundY !== null) {
      views.push({
        id: "campbell-hall-context",
        kind: "fixed-diagnostic-not-a-production-teleport",
        destination: {
          x,
          z,
          yaw: yawToward(x, z, targetX, targetZ),
          targetX,
          targetZ,
          aimX: targetX,
          aimZ: targetZ,
          arrivalOffset: Math.hypot(x - targetX, z - targetZ),
          groundY,
        },
      });
    }
  }

  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((ids) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: ids,
        foundMarks: [],
      },
    }));
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 4,
      savedAt: new Date(0).toISOString(),
      progress: { discoveredLandmarks: ids, foundSevenMarks: [], unlockedGlide: false, unlockedFoamSaber: false, bestTimesMs: {}, betaBridgePaintIndex: 0 },
      gameplay: { sevenAwakened: false, bucketCompleted: [], paintsApplied: 0, saberTags: 0, saberComboBest: 0, emotesUsed: [], runsCompleted: [], eventsAttended: [], echoesFound: [], traditionsHonored: [], hecklersRepelled: 0 },
    }));
  }, world.landmarks.map((landmark) => landmark.id));

  const separator = url.includes("?") ? "&" : "?";
  await page.goto(`${url}${separator}${UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM}=1`, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 60000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2400);

  const results = [];
  for (const [index, view] of views.entries()) {
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    const destination = view.destination;
    const yaw = yawToward(destination.x, destination.z, destination.aimX, destination.aimZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, groundY);
    }, { x: destination.x, z: destination.z, yaw, groundY: destination.groundY });
    await page.waitForTimeout(SETTLE_MS);
    const filename = `${String(index + 1).padStart(2, "0")}-${view.id}.png`;
    const screenshotPath = path.join(outDir, filename);
    const screenshot = await page.screenshot({ path: screenshotPath, timeout: 60000 });
    const pixels = await analyzeScreenshotPixels(page, screenshot);
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const targetMassing = view.kind === "production-teleport" ? teleportMassingVolumesForLandmark(massingVolumes, view.id) : [];
    const framing = targetMassing.length > 0
      ? measureArrivalFraming(destination.x, destination.z, destination.groundY, destination.aimX, destination.aimZ, targetMassing)
      : null;
    const circleHits = collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY).length;
    const capsuleHits = collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95).length;
    const terrainY = terrain.sampleHeight(destination.x, destination.z);
    const stability = measureArrivalTerrainStability(terrain, destination.x, destination.z);
    const consoleDelta = consoleErrors.slice(consoleStart);
    const pageDelta = pageErrors.slice(pageStart);
    results.push({
      id: view.id,
      kind: view.kind,
      screenshot: filename,
      bytes: (await stat(screenshotPath)).size,
      destination: { ...destination, yaw },
      player: state.player,
      renderer: state.renderer,
      capture: state.capture,
      collision: { circleHits, capsuleHits },
      terrain: {
        terrainY: round(terrainY, 4),
        groundError: round(Math.abs((state.player?.y ?? destination.groundY) - terrainY), 4),
        maxSlope: round(stability.maxSlope, 4),
        relief: round(stability.relief, 4),
      },
      framing: framing ? {
        nearestClearance: round(framing.nearestClearance, 3),
        horizontalSpreadDegrees: round(framing.horizontalSpreadDegrees, 3),
        centralFrameFillRatio: round(framing.centralFrameFillRatio, 4),
        topElevationDegrees: round(framing.topElevationDegrees, 3),
      } : null,
      pixels,
      errors: { console: consoleDelta, page: pageDelta },
    });
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => result.collision.circleHits === 0 && result.collision.capsuleHits === 0),
    totals: {
      views: results.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      collisionHits: results.reduce((sum, result) => sum + result.collision.circleHits + result.collision.capsuleHits, 0),
    },
    results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, "teleport-composition-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = undefined;
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  releaseBrowserProofLock();
}
