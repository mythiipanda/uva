import { chromium } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "atmosphere-light-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = `${LANE_ID}:${process.pid}`;
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after", baselineProofPath] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-atmosphere-light.mjs <url> <out-dir> [label] [baseline-proof-json]");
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
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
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

async function acquireHeavyValidationLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(HEAVY_LOCK_DIR);
      writeFileSync(path.join(HEAVY_LOCK_DIR, "owner"), `${LOCK_OWNER}\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 15 * 60 * 1000) {
        const owner = existsSync(path.join(HEAVY_LOCK_DIR, "owner")) ? readFileSync(path.join(HEAVY_LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for heavy validation lock owned by ${owner}`);
      }
      await sleep(1000);
    }
  }
}

function releaseOwnedLock(lockDir) {
  const ownerPath = path.join(lockDir, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LOCK_OWNER && owner !== LANE_ID) return;
  unlinkSync(ownerPath);
  rmdirSync(lockDir);
}

function releaseBrowserProofLock() {
  releaseOwnedLock(LOCK_DIR);
}

function releaseHeavyValidationLock() {
  releaseOwnedLock(HEAVY_LOCK_DIR);
}

function assertProofLocksHeld() {
  for (const lockDir of [HEAVY_LOCK_DIR, LOCK_DIR]) {
    const ownerPath = path.join(lockDir, "owner");
    if (!existsSync(ownerPath) || readFileSync(ownerPath, "utf8").trim() !== LOCK_OWNER) {
      throw new Error(`proof serialization lock lost during capture: ${lockDir}`);
    }
  }
}

async function captureWorldCanvas(page, pathOrOptions) {
  const canvas = page.locator('div[aria-label="Walkable UVA Grounds canvas"] canvas').first();
  await canvas.waitFor({ state: "visible", timeout: 30000 });
  return canvas.screenshot(pathOrOptions);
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
    id: "pavilion-v-colonnade",
    note: "Pavilion V colonnade edge: walking-scale brick, trim, columns, and photographic paver must remain unfilmed",
    x: -40.167823088404205,
    z: 101.20830722097458,
    targetX: -66.03114198189847,
    targetZ: 81.36268463529028,
    pitch: 0,
  },
  {
    id: "central-academic-backdrop",
    note: "ordinary central academic fabric: punched-window masonry identity and facade detail are the near/midfield negative control",
    x: 49.4,
    z: 118,
    targetX: 66.6,
    targetZ: 133.7,
    pitch: 0,
  },
  {
    id: "ohill-skyline",
    note: "O'Hill elevated distant Grounds skyline: far architecture and vegetation separate aerially while silhouettes survive",
    x: -1673.04,
    z: 338.48,
    targetX: -0.03876699246457678,
    targetZ: 0.4448510271856776,
    pitch: 0,
  },
  {
    id: "central-grounds-mid-skyline",
    note: "replacement south outdoor-room depth view: unobstructed 50-150m masonry/path layers with Central Grounds beyond; replaces the invalid obstructed west-slope probe",
    x: -700,
    z: 0,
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
      discoveredLandmarks: world.landmarks.map((landmark) => landmark.id),
      foundMarks: [],
    },
  };
}

async function analyzeScreenshot(page, screenshot, viewId) {
  return page.evaluate(async ({ pngBase64, proofViewId }) => {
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
      let detailSum = 0;
      let detailCount = 0;
      for (let i = 0; i < data.length; i += 4) {
        const pixelIndex = i / 4;
        const x = pixelIndex % width;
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
        if (x < width - 1) {
          const nr = (data[i + 4] ?? 0) / 255;
          const ng = (data[i + 5] ?? 0) / 255;
          const nb = (data[i + 6] ?? 0) / 255;
          detailSum += Math.abs((nr * 0.2126 + ng * 0.7152 + nb * 0.0722) - lum);
          detailCount += 1;
        }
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
        detailMean: round(detailSum / Math.max(1, detailCount)),
        blownShare: round(blown / count),
        crushedShare: round(crushed / count),
      };
    };
    const acceptance = {};
    if (proofViewId === "lawn-axis") {
      acceptance.distantRotunda = measure("distantRotunda", 0.44, 0.3, 0.58, 0.54);
      acceptance.nearTurf = measure("nearTurf", 0.66, 0.76, 0.94, 0.96);
      acceptance.nearColonnadeBrick = measure("nearColonnadeBrick", 0.03, 0.3, 0.25, 0.56);
      // True-close negative control: the lower west colonnade brick/trim at the
      // left image edge is the nearest architectural surface in this walking
      // composition (roughly 20-35m). The broad crop above is retained as a
      // 30-80m midrange control, not as the close negative gate.
      acceptance.nearColonnadeBrickClose = measure("nearColonnadeBrickClose", 0.0, 0.42, 0.18, 0.6);
    } else if (proofViewId === "pavilion-v-colonnade") {
      acceptance.paverNear = measure("paverNear", 0.5, 0.62, 0.95, 0.94);
      acceptance.brickTrim = measure("brickTrim", 0.42, 0.18, 0.88, 0.52);
      // True-close negative controls: the bottom-right paver band is foreground
      // pavement within a few meters, and the lower left side-colonnade crop is
      // the closest brick/trim surface before the pavilion recedes. The broader
      // paverNear/brickTrim crops remain as midrange response evidence.
      acceptance.paverClose = measure("paverClose", 0.55, 0.78, 0.95, 0.97);
      acceptance.brickTrimClose = measure("brickTrimClose", 0.0, 0.42, 0.32, 0.62);
    } else if (proofViewId === "ohill-skyline") {
      acceptance.distantSkyline = measure("distantSkyline", 0.6, 0.43, 0.98, 0.56);
      acceptance.cleanSky = measure("cleanSky", 0.25, 0.08, 0.7, 0.3);
    } else if (proofViewId === "central-grounds-mid-skyline") {
      acceptance.distantSkyline = measure("distantSkyline", 0.48, 0.36, 0.78, 0.58);
      acceptance.cleanSky = measure("cleanSky", 0.25, 0.08, 0.7, 0.3);
    } else if (proofViewId === "central-academic-backdrop") {
      acceptance.facade = measure("facade", 0.27, 0.25, 0.67, 0.59);
    }
    return {
      width: image.width,
      height: image.height,
      sky: measure("sky", 0.15, 0.03, 0.85, 0.27),
      horizon: measure("horizon", 0.1, 0.28, 0.9, 0.58),
      nearField: measure("nearField", 0.15, 0.62, 0.85, 0.96),
      acceptance,
    };
  }, { pngBase64: screenshot.toString("base64"), proofViewId: viewId });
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

function summarizeFrameCostSamples(samples) {
  const summarize = (values) => {
    const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
    if (sorted.length === 0) return null;
    return {
      count: sorted.length,
      meanMs: Number((sorted.reduce((sum, value) => sum + value, 0) / sorted.length).toFixed(3)),
      p95Ms: Number((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0).toFixed(3)),
      maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
    };
  };
  return {
    frame: summarize((samples ?? []).map((sample) => sample.durationMs)),
    webglRender: summarize((samples ?? []).map((sample) => sample.phases?.["webgl-render"])),
  };
}

async function enterGrounds(page, mode) {
  await page.addInitScript(({ state, landmarkIds }) => {
    globalThis.localStorage.setItem("uva-simulator:interface", JSON.stringify(state));
    globalThis.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 4,
      savedAt: new Date(0).toISOString(),
      progress: {
        discoveredLandmarks: landmarkIds,
        foundSevenMarks: [],
        unlockedGlide: false,
        unlockedFoamSaber: false,
        bestTimesMs: {},
        betaBridgePaintIndex: 0,
      },
      gameplay: {
        sevenAwakened: false,
        bucketCompleted: [],
        paintsApplied: 0,
        saberTags: 0,
        saberComboBest: 0,
        emotesUsed: [],
        runsCompleted: [],
        eventsAttended: [],
        echoesFound: [],
        traditionsHonored: [],
        hecklersRepelled: 0,
      },
    }));
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
  }, { state: persistedState(mode), landmarkIds: world.landmarks.map((landmark) => landmark.id) });
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const button = page.getByRole("button", { name: /enter the grounds/i }).first();
  await button.waitFor({ state: "visible", timeout: 90000 });
  await button.click({ timeout: 60000 });
  await page.evaluate(() => {
    const style = globalThis.document.createElement("style");
    style.id = "uva-proof-hide-ui";
    style.textContent = "main > *:not(:first-child){display:none!important} body > canvas{display:none!important}";
    globalThis.document.head.appendChild(style);
  });
  await page.waitForFunction(() => Boolean(globalThis.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.evaluate(() => {
    globalThis.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 240, userTiming: false });
    globalThis.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
  });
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
      globalThis.__UVA_PERF__?.resetPerfAttribution?.();
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    await page.waitForTimeout(650);
    assertProofLocksHeld();
    const frameCostSamples = await page.evaluate(() => globalThis.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? []);
    const filename = `${label}-${mode.id}-${view.id}.png`;
    const screenshot = await captureWorldCanvas(page, { path: path.join(outDir, filename), timeout: 60000 });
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
      frameCost: summarizeFrameCostSamples(frameCostSamples),
      metrics: await analyzeScreenshot(page, screenshot, view.id),
    });
  }
  await page.waitForTimeout(900);
  const frameTimes = await sampleFrameTimes(page);
  await page.close();
  return { mode, captures, frameTimes };
}

function captureFor(proof, modeId, viewId) {
  return proof?.modes?.find((mode) => mode.id === modeId)?.captures?.find((capture) => capture.id === viewId) ?? null;
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
}

function relativeMetricDelta(baselineProof, candidateProof, viewId, regionName, key) {
  const deltas = [];
  for (const mode of modes.filter((entry) => entry.id.endsWith("-day"))) {
    const before = captureFor(baselineProof, mode.id, viewId)?.metrics?.acceptance?.[regionName];
    const after = captureFor(candidateProof, mode.id, viewId)?.metrics?.acceptance?.[regionName];
    if (before && after && Math.abs(before[key] ?? 0) > 1e-7) deltas.push(((after[key] ?? 0) - before[key]) / before[key]);
  }
  return deltas.length === 0 ? null : mean(deltas);
}

function relativeChannelDelta(baselineProof, candidateProof, viewId, regionName) {
  const deltas = [];
  for (const mode of modes.filter((entry) => entry.id.endsWith("-day"))) {
    const before = captureFor(baselineProof, mode.id, viewId)?.metrics?.acceptance?.[regionName];
    const after = captureFor(candidateProof, mode.id, viewId)?.metrics?.acceptance?.[regionName];
    if (!before || !after) continue;
    for (let channel = 0; channel < 3; channel += 1) {
      if (Math.abs(before.rgb[channel] ?? 0) > 1e-7) deltas.push(((after.rgb[channel] ?? 0) - before.rgb[channel]) / before.rgb[channel]);
    }
  }
  return deltas.length === 0 ? null : Math.max(...deltas.map((value) => Math.abs(value)));
}

function maxRelativeMetricDelta(baselineProof, candidateProof, viewId, regionNames, keys) {
  const values = [];
  for (const regionName of regionNames) {
    for (const key of keys) {
      const value = key === "rgb"
        ? relativeChannelDelta(baselineProof, candidateProof, viewId, regionName)
        : relativeMetricDelta(baselineProof, candidateProof, viewId, regionName, key);
      if (value !== null) values.push(Math.abs(value));
    }
  }
  return values.length === 0 ? null : Math.max(...values);
}

function capturesExpectedCountForFrameMatrix(candidateProof) {
  return candidateProof?.modes?.reduce((sum, mode) => sum + (mode.captures?.length ?? 0), 0) ?? 0;
}

function evaluateAerialPerspectiveComparisons(candidateProof, baselineProof) {
  const checks = [];
  const failures = [];
  const add = (id, value, pass, target, detail = {}) => {
    const roundedValue = value === null || value === undefined ? null : Number(value.toFixed(5));
    checks.push({ id, value: roundedValue, pass, target, ...detail });
    if (!pass) failures.push(`${id}: value ${roundedValue} outside ${target}`);
  };
  const lawnDistantChromaDelta = relativeMetricDelta(baselineProof, candidateProof, "lawn-axis", "distantRotunda", "chromaMean");
  const lawnDistantReduction = lawnDistantChromaDelta === null ? null : -lawnDistantChromaDelta;
  add(
    "lawn-axis-distant-rotunda-chroma-reduction",
    lawnDistantReduction,
    lawnDistantReduction !== null && lawnDistantReduction >= 0.02 && lawnDistantReduction <= 0.1,
    "2-10% relative reduction",
  );
  const lawnNearColorStability = maxRelativeMetricDelta(baselineProof, candidateProof, "lawn-axis", ["nearTurf", "nearColonnadeBrickClose"], ["luminance", "chromaMean"]);
  add(
    "lawn-axis-near-field-color-stability",
    lawnNearColorStability,
    lawnNearColorStability !== null && lawnNearColorStability <= 0.025,
    "maximum absolute true-close luminance/chroma relative delta <=2.5%",
    {
      broadMidrangeBrickLuminanceChromaDelta: maxRelativeMetricDelta(baselineProof, candidateProof, "lawn-axis", ["nearColonnadeBrick"], ["luminance", "chromaMean"]),
      closeCrop: "nearColonnadeBrickClose x[0,0.18] y[0.42,0.60]: nearest lower west colonnade brick/trim at walking edge; broad crop retained as midrange control",
    },
  );
  const lawnBrickDetailDelta = relativeMetricDelta(baselineProof, candidateProof, "lawn-axis", "nearColonnadeBrickClose", "detailMean");
  add(
    "lawn-axis-brick-detail-retention",
    lawnBrickDetailDelta,
    lawnBrickDetailDelta !== null && lawnBrickDetailDelta >= -0.02,
    "true-close high-pass/detail loss <=2%",
    {
      broadMidrangeBrickDetailDelta: relativeMetricDelta(baselineProof, candidateProof, "lawn-axis", "nearColonnadeBrick", "detailMean"),
    },
  );
  const paverCloseRgbStability = maxRelativeMetricDelta(baselineProof, candidateProof, "pavilion-v-colonnade", ["paverClose"], ["rgb"]);
  const brickTrimCloseColorStability = maxRelativeMetricDelta(baselineProof, candidateProof, "pavilion-v-colonnade", ["brickTrimClose"], ["luminance", "chromaMean"]);
  const colonnadeCloseColorStability = paverCloseRgbStability === null || brickTrimCloseColorStability === null
    ? null
    : Math.max(paverCloseRgbStability, brickTrimCloseColorStability);
  add(
    "colonnade-edge-walking-color-stability",
    colonnadeCloseColorStability,
    colonnadeCloseColorStability !== null && colonnadeCloseColorStability <= 0.02,
    "true-close paver RGB plus brick/trim luminance-chroma relative delta <=2%",
    {
      paverCloseRgbDelta: paverCloseRgbStability,
      brickTrimCloseLuminanceChromaDelta: brickTrimCloseColorStability,
      broadMidrangeBrickTrimRgbDelta: maxRelativeMetricDelta(baselineProof, candidateProof, "pavilion-v-colonnade", ["brickTrim"], ["rgb"]),
      closeCrops: "paverClose x[0.55,0.95] y[0.78,0.97] foreground pavement; brickTrimClose x[0,0.32] y[0.42,0.62] closest lower side-colonnade brick/trim; broad crops retained as midrange controls",
    },
  );
  const colonnadeCloseDetailStability = maxRelativeMetricDelta(baselineProof, candidateProof, "pavilion-v-colonnade", ["paverClose", "brickTrimClose"], ["detailMean"]);
  add(
    "colonnade-edge-contact-texture-detail-stability",
    colonnadeCloseDetailStability,
    colonnadeCloseDetailStability !== null && colonnadeCloseDetailStability <= 0.02,
    "true-close maximum absolute detail relative delta <=2%",
    {
      broadMidrangeDetailDelta: maxRelativeMetricDelta(baselineProof, candidateProof, "pavilion-v-colonnade", ["paverNear", "brickTrim"], ["detailMean"]),
    },
  );
  const skylineChromaDelta = relativeMetricDelta(baselineProof, candidateProof, "central-grounds-mid-skyline", "distantSkyline", "chromaMean");
  add(
    "central-grounds-mid-skyline-distant-color-moves-toward-horizon",
    skylineChromaDelta === null ? null : -skylineChromaDelta,
    skylineChromaDelta !== null && skylineChromaDelta <= -0.01,
    "mean chroma reduction >=1%",
  );
  const contrastDeltas = [];
  for (const mode of modes.filter((entry) => entry.id.endsWith("-day"))) {
    const before = captureFor(baselineProof, mode.id, "central-grounds-mid-skyline")?.metrics?.acceptance?.distantSkyline?.luminanceContrast;
    const after = captureFor(candidateProof, mode.id, "central-grounds-mid-skyline")?.metrics?.acceptance?.distantSkyline?.luminanceContrast;
    if (before && after) contrastDeltas.push(after / before);
  }
  const contrastRatio = contrastDeltas.length ? mean(contrastDeltas) : null;
  add(
    "central-grounds-mid-skyline-distant-contrast-retention",
    contrastRatio,
    contrastRatio !== null && contrastRatio >= 0.85,
    "candidate/baseline p90-p10 luminance contrast >=85%",
  );
  add(
    "central-grounds-mid-sky-clean-sky-rgb-stability",
    relativeChannelDelta(baselineProof, candidateProof, "central-grounds-mid-skyline", "cleanSky"),
    relativeChannelDelta(baselineProof, candidateProof, "central-grounds-mid-skyline", "cleanSky") !== null && relativeChannelDelta(baselineProof, candidateProof, "central-grounds-mid-skyline", "cleanSky") <= 0.015,
    "maximum absolute sky RGB channel relative delta <=1.5%",
  );
  add(
    "ordinary-fabric-facade-stability",
    maxRelativeMetricDelta(baselineProof, candidateProof, "central-academic-backdrop", ["facade"], ["luminance", "chromaMean", "detailMean"]),
    maxRelativeMetricDelta(baselineProof, candidateProof, "central-academic-backdrop", ["facade"], ["luminance", "chromaMean", "detailMean"]) !== null && maxRelativeMetricDelta(baselineProof, candidateProof, "central-academic-backdrop", ["facade"], ["luminance", "chromaMean", "detailMean"]) <= 0.025,
    "maximum absolute facade luminance/chroma/detail relative delta <=2.5%",
  );

  const frameComparisons = [];
  for (const mode of modes) {
    const candidateMode = candidateProof?.modes?.find((entry) => entry.id === mode.id);
    for (const capture of candidateMode?.captures ?? []) {
      const beforeCapture = captureFor(baselineProof, mode.id, capture.id);
      const beforeP95 = beforeCapture?.frameCost?.webglRender?.p95Ms;
      const afterP95 = capture?.frameCost?.webglRender?.p95Ms;
      if (!Number.isFinite(beforeP95) || !Number.isFinite(afterP95)) continue;
      frameComparisons.push({
        mode: mode.id,
        view: capture.id,
        baselineWebglRenderP95Ms: beforeP95,
        candidateWebglRenderP95Ms: afterP95,
        webglRenderP95DeltaMs: Number((afterP95 - beforeP95).toFixed(3)),
        baselineSamples: beforeCapture?.frameCost?.webglRender?.count ?? 0,
        candidateSamples: capture?.frameCost?.webglRender?.count ?? 0,
      });
    }
  }
  const frameDeltas = frameComparisons.map((entry) => entry.webglRenderP95DeltaMs);
  const meanP95DeltaMs = frameDeltas.length ? Number(mean(frameDeltas).toFixed(3)) : null;
  const maxP95DeltaMs = frameDeltas.length ? Math.max(...frameDeltas) : null;
  checks.push({
    id: "paired-webgl-render-p95-fixed-view-matrix",
    value: meanP95DeltaMs,
    pass: meanP95DeltaMs !== null && meanP95DeltaMs <= 0.1 && frameComparisons.length >= capturesExpectedCountForFrameMatrix(candidateProof),
    target: "mean paired fixed-view webgl-render p95 delta <=0.10ms noise; investigate sustained >0.15ms",
    maxP95DeltaMs,
    pairCount: frameComparisons.length,
    frameComparisons,
  });
  if (meanP95DeltaMs === null || frameComparisons.length < capturesExpectedCountForFrameMatrix(candidateProof)) {
    failures.push("paired-webgl-render-p95-fixed-view-matrix: missing non-null paired webgl-render samples");
  } else if (meanP95DeltaMs > 0.1) {
    failures.push(`paired-webgl-render-p95-fixed-view-matrix: mean +${meanP95DeltaMs}ms p95 delta (max +${maxP95DeltaMs}ms)`);
  }

  const rendererComparisons = [];
  for (const mode of modes) {
    const candidateMode = candidateProof?.modes?.find((entry) => entry.id === mode.id);
    for (const capture of candidateMode?.captures ?? []) {
      const beforeCapture = captureFor(baselineProof, mode.id, capture.id);
      if (!beforeCapture?.renderer || !capture?.renderer) continue;
      const delta = {};
      for (const key of ["calls", "triangles", "geometries", "textures", "programs"]) {
        delta[key] = (capture.renderer[key] ?? 0) - (beforeCapture.renderer[key] ?? 0);
      }
      rendererComparisons.push({ mode: mode.id, view: capture.id, delta });
    }
  }
  const maxRendererDelta = {};
  for (const key of ["calls", "triangles", "geometries", "textures", "programs"]) {
    maxRendererDelta[key] = rendererComparisons.length ? Math.max(...rendererComparisons.map((entry) => Math.abs(entry.delta[key] ?? 0))) : null;
  }
  const exactResourcesPass = rendererComparisons.length >= capturesExpectedCountForFrameMatrix(candidateProof)
    && Object.values(maxRendererDelta).every((value) => value === 0);
  checks.push({
    id: "renderer-resource-exact-zero-delta",
    value: maxRendererDelta,
    pass: exactResourcesPass,
    target: "calls/triangles/geometries/textures/programs exactly +0 in paired fixed views",
    pairCount: rendererComparisons.length,
    rendererComparisons,
  });
  if (!exactResourcesPass) failures.push(`renderer-resource-exact-zero-delta: ${JSON.stringify(maxRendererDelta)}`);

  const requiredChecks = [
    "lawn-axis-distant-rotunda-chroma-reduction",
    "lawn-axis-near-field-color-stability",
    "lawn-axis-brick-detail-retention",
    "colonnade-edge-walking-color-stability",
    "colonnade-edge-contact-texture-detail-stability",
    "central-grounds-mid-skyline-distant-color-moves-toward-horizon",
    "central-grounds-mid-skyline-distant-contrast-retention",
    "central-grounds-mid-sky-clean-sky-rgb-stability",
    "ordinary-fabric-facade-stability",
  ];
  for (const id of requiredChecks) {
    const check = checks.find((entry) => entry.id === id);
    if (!check || check.value === null || check.value === undefined) failures.push(`${id}: missing non-null comparison evidence`);
  }

  return { checks, frameComparisons, failures };
}

process.on("exit", () => {
  releaseBrowserProofLock();
  releaseHeavyValidationLock();
});
await mkdir(outDir, { recursive: true });
await acquireHeavyValidationLock();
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
  const baselineProof = baselineProofPath ? JSON.parse(await readFile(baselineProofPath, "utf8")) : null;
  const outputModes = modeResults.map((result) => ({
    ...result.mode,
    frameTimes: result.frameTimes,
    captures: result.captures,
  }));
  const aerialPerspectiveComparisons = baselineProof ? evaluateAerialPerspectiveComparisons({ modes: outputModes }, baselineProof) : null;
  const machineGateFailures = aerialPerspectiveComparisons?.failures ?? [];
  const pass = collisionHits === 0 && consoleErrors.length === 0 && pageErrors.length === 0 && maxBlownShare < 0.08 && maxCrushedNearShare < 0.08 && machineGateFailures.length === 0;
  const output = {
    schemaVersion: 2,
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
    modes: outputModes,
    baselineProofPath: baselineProofPath ?? null,
    aerialPerspectiveComparisons,
    totals: {
      captureCount: captures.length,
      collisionHits,
      consoleErrorCount: consoleErrors.length,
      pageErrorCount: pageErrors.length,
      maxBlownSkyShare: maxBlownShare,
      maxCrushedNearShare,
      minHorizonContrast,
      machineGateFailureCount: machineGateFailures.length,
    },
    consoleErrors,
    pageErrors,
    machineGateFailures,
    pass,
  };
  await writeFile(path.join(outDir, `${label}-atmosphere-light-proof.json`), `${JSON.stringify(output, null, 2)}\n`);
  console.log(JSON.stringify({ pass, captures: captures.length, collisionHits, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length, machineGateFailures, outDir }, null, 2));
  if (!pass) process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  releaseBrowserProofLock();
  releaseHeavyValidationLock();
}
