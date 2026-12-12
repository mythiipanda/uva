import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  buildWinterBranchSkeleton,
  buildWinterWoodGeometry,
  CANOPY_ARCHETYPES,
  planTreeRender,
  WINTER_LOD_CELL_SIZE_METERS,
  WINTER_LOD_HYSTERESIS_METERS,
  WINTER_LOD_MID_DISTANCE_METERS,
  WINTER_LOD_NEAR_DISTANCE_METERS,
} from "../src/game/world/vegetation.ts";
import { treePlacement } from "../src/game/world/tree-evidence.ts";

const LANE_ID = "r1winterform1-winter-form";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_VALIDATION_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const CHROMIUM_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

const [url, outDir, label = "candidate"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-winter-lod.mjs <url> <out-dir> [label]");
  process.exit(2);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let browserLockHeld = false;
async function acquireBrowserLock() {
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(LOCK_OWNER, `${LANE_ID}\n`, "utf8");
      browserLockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    await sleep(750);
  }
}

async function releaseBrowserLock() {
  if (!browserLockHeld) return;
  try {
    if (existsSync(LOCK_OWNER)) {
      const owner = await readFile(LOCK_OWNER, "utf8");
      if (!owner.includes(LANE_ID)) return;
    }
    await rm(LOCK_DIR, { recursive: true, force: true });
  } finally {
    browserLockHeld = false;
  }
}

async function waitForHeavyValidationQuiet() {
  if (!existsSync(HEAVY_VALIDATION_LOCK_DIR)) return;
  const reacquire = browserLockHeld;
  if (reacquire) await releaseBrowserLock();
  while (existsSync(HEAVY_VALIDATION_LOCK_DIR)) await sleep(1000);
  if (reacquire) await acquireBrowserLock();
}

function round(value, digits = 5) {
  return Number(value.toFixed(digits));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * 0.5)] ?? 0;
}

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

function canonicalGeometryBytes(geometry) {
  let bytes = geometry.index ? geometry.index.array.byteLength : 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  return bytes;
}

const winterTopology = (() => {
  const skeleton = buildWinterBranchSkeleton("near");
  const geometries = {
    nearStructural: buildWinterWoodGeometry("near", "structural"),
    nearTwig: buildWinterWoodGeometry("near", "twig"),
    midStructural: buildWinterWoodGeometry("mid", "structural"),
  };
  const pilot = world.points.find((point) => point.id === "n3465746670");
  const plan = planTreeRender(pilot, 0, treePlacement(pilot));
  const spec = CANOPY_ARCHETYPES[plan.archetype];
  const crownScaleBase = plan.targetCrownRadiusMeters / spec.referenceCrownRadiusMeters;
  const scaleX = (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyXScale / crownScaleBase);
  const scaleZ = (plan.targetCrownRadiusMeters / 1.9) * (plan.canopyZScale / crownScaleBase);
  const diameterRange = (segments, radiusKey) => {
    const axisRange = (scale) => {
      const values = segments.map((segment) => segment[radiusKey] * 2 * scale);
      return {
        minMeters: round(Math.min(...values), 6),
        maxMeters: round(Math.max(...values), 6),
        meanMeters: round(values.reduce((sum, value) => sum + value, 0) / values.length, 6),
      };
    };
    return {
      ellipticalMinorDiameter: axisRange(Math.min(scaleX, scaleZ)),
      ellipticalMajorDiameter: axisRange(Math.max(scaleX, scaleZ)),
      note: "exact pilot post-instance horizontal elliptical bounds; source skeleton values are true radial units, not legacy ribbon full-widths",
    };
  };
  const lowerRootSegments = [];
  for (const primary of new Set(skeleton.segments.filter((segment) => segment.order === 1).map((segment) => segment.primaryIndex))) {
    lowerRootSegments.push(skeleton.segments
      .filter((segment) => segment.order === 1 && segment.primaryIndex === primary)
      .reduce(( widest, segment) => (segment.radiusStart > widest.radiusStart ? segment : widest)));
  }
  const result = {
    primaryCount: skeleton.primaryAzimuthsDegrees.length,
    branchingOrders: skeleton.branchingOrders,
    maximumAzimuthGapDegrees: skeleton.maximumAzimuthGapDegrees,
    terminalTipCount: skeleton.terminalTips.length,
    segmentCount: skeleton.segments.length,
    triangles: Object.fromEntries(Object.entries(geometries).map(([key, geometry]) => [key, geometry.userData.winterLod.triangles])),
    canonicalGeometryBytes: Object.fromEntries(Object.entries(geometries).map(([key, geometry]) => [key, canonicalGeometryBytes(geometry)])),
    totalCanonicalGeometryBytes: Object.values(geometries).reduce((sum, geometry) => sum + canonicalGeometryBytes(geometry), 0),
    pilotPhysicalDiameters: {
      pilot: "n3465746670",
      instanceHorizontalScale: [round(scaleX, 8), round(scaleZ, 8)],
      lowerPrimaryRoots: diameterRange(lowerRootSegments, "radiusStart"),
      primaryTerminalTips: diameterRange(skeleton.segments.filter((segment) => segment.order === 1 && segment.radialSides === 3), "radiusEnd"),
      secondaryWood: diameterRange(skeleton.segments.filter((segment) => segment.order === 2), "radiusEnd"),
      twigRoots: diameterRange(skeleton.segments.filter((segment) => segment.order === 3), "radiusStart"),
      twigTips: diameterRange(skeleton.segments.filter((segment) => segment.order === 3), "radiusEnd"),
      fourthOrderRoots: diameterRange(skeleton.segments.filter((segment) => segment.order === 4), "radiusStart"),
      fourthOrderTips: diameterRange(skeleton.segments.filter((segment) => segment.order === 4), "radiusEnd"),
    },
  };
  for (const geometry of Object.values(geometries)) geometry.dispose();
  return result;
})();

const winterViews = [
  {
    id: "close-individual-lawn-tree",
    season: "winter",
    x: -66.71,
    z: 88.93,
    yaw: -3.14159,
    groundY: 0.405,
    targetTreeId: "n3465746670",
    target: [-66.71, 116.93],
    note: "primary walking-scale measured Lawn tree winter skeleton view",
  },
  {
    id: "lawn-axis-canopy",
    season: "winter",
    x: -66.114,
    z: 156.073,
    yaw: -0.40151,
    groundY: 0.089,
    targetTreeId: null,
    target: [-0.039, 0.445],
    note: "Lawn-axis ensemble repetition, crown openness, and shadow ownership view",
  },
  {
    id: "shaded-colonnade-garden-edge",
    season: "winter",
    x: -20,
    z: 205,
    yaw: 0.2284,
    groundY: -4.04,
    targetTreeId: null,
    target: [-25.3, 182.2],
    note: "shaded/backlit colonnade garden-edge branch readability view",
  },
  {
    id: "outer-walking-route",
    season: "winter",
    x: -84,
    z: 613,
    yaw: 2.79857,
    groundY: -27.29,
    targetTreeId: null,
    target: [-89, 627],
    note: "outer walking-route mid/far LOD non-Lawn control view",
  },
];

const controlView = {
  id: "autumn-close-individual-lawn-tree-control",
  season: "autumn",
  x: -66.71,
  z: 88.93,
  yaw: -3.14159,
  groundY: 0.405,
  targetTreeId: "n3465746670",
  target: [-66.71, 116.93],
  note: "exact nonwinter regression control; this does not accept leafy canopy realism",
};

async function sampleFrames(page, frames = 96) {
  // Frame-cost evidence is contractually tied to the high-quality winter-close
  // pose, not whichever canonical fixed view happened to be captured last.
  // Restore that exact pose and fully settle/warm the renderer before opening
  // the attribution ring.
  await page.evaluate(() => {
    window.__UVA_PERF__?.teleport(-66.71, 88.93, -3.14159, 0.405);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await page.waitForTimeout(1250);
  await page.evaluate(async () => {
    for (let frame = 0; frame < 24; frame += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180 });
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(true);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  const wall = await page.evaluate(async (frameCount) => {
    const deltas = [];
    let previous = performance.now();
    for (let frame = 0; frame < frameCount; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - previous);
      previous = now;
    }
    return deltas;
  }, frames);
  const attributed = await page.evaluate(() => {
    const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    return {
      frames: samples.length,
      totalMs: samples.map((sample) => sample.durationMs ?? 0),
      webglMs: samples.map((sample) => sample.phases?.["webgl-render"] ?? 0),
      shadowedFrames: samples.filter((sample) => sample.shadowRenderIncluded).length,
    };
  });
  const stats = (values) => ({
    samples: values.length,
    meanMs: round(values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length), 4),
    p50Ms: round(median(values), 4),
    p95Ms: round(quantile(values, 0.95), 4),
    maxMs: round(Math.max(...values, 0), 4),
    rawMs: values.map((value) => round(value, 4)),
  });
  return {
    wall: stats(wall),
    webglCpu: stats(attributed.webglMs),
    totalAttributed: stats(attributed.totalMs),
    attributedFrames: attributed.frames,
    shadowedFrames: attributed.shadowedFrames,
  };
}

async function installCleanCanvasCapture(page) {
  await page.evaluate(() => {
    const canvas = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!canvas) throw new Error("primary WebGL canvas unavailable");
    document.documentElement.style.background = "#000";
    document.body.style.background = "#000";
    for (const element of document.body.querySelectorAll("*")) {
      if (element !== canvas && !element.contains(canvas) && !canvas.contains(element)) {
        element.style.visibility = "hidden";
      }
    }
    return true;
  });
}

async function preparePage(browser, season, consoleErrors, pageErrors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`[${season}] ${msg.text()}`);
  });
  page.on("pageerror", (error) => pageErrors.push(`[${season}] ${error.message}`));
  await page.addInitScript((nextSeason) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: nextSeason,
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
  }, season);
  const proofUrl = new URL(url);
  proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
  proofUrl.searchParams.set("uvaProofHideNpcs", "1");
  proofUrl.searchParams.set("uvaPerfAttrib", "ring");
  proofUrl.searchParams.set("uvaPerfAttribCapacity", "240");
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await enter.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await installCleanCanvasCapture(page);
  return { context, page };
}

async function captureDefaultStart(browser, outDir, consoleErrors, pageErrors) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`[default-start] ${msg.text()}`);
  });
  page.on("pageerror", (error) => pageErrors.push(`[default-start] ${error.message}`));
  const proofUrl = new URL(url);
  proofUrl.searchParams.set("uvaPerfAttrib", "ring");
  proofUrl.searchParams.set("uvaPerfAttribCapacity", "240");
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  const clickedAt = Date.now();
  await enter.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  const enteredAt = Date.now();
  const waitUntilElapsed = async (elapsedMs) => {
    const remaining = elapsedMs - (Date.now() - enteredAt);
    if (remaining > 0) await page.waitForTimeout(remaining);
  };
  const startDir = path.join(outDir, "default-start");
  await mkdir(startDir, { recursive: true });

  await waitUntilElapsed(1000);
  const file1 = path.join(startDir, `01-${label}-default-start-winter-1s-ui.png`);
  await page.screenshot({ path: file1, timeout: 60000 });
  const state1 = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer?.() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    loading: window.__UVA_PERF__?.getWorldLoading?.() ?? null,
  }));

  await waitUntilElapsed(5000);
  const file5 = path.join(startDir, `02-${label}-default-start-winter-5s-ui.png`);
  await page.screenshot({ path: file5, timeout: 60000 });
  await installCleanCanvasCapture(page);
  const file5Canvas = path.join(startDir, `03-${label}-default-start-winter-5s-canvas.png`);
  await page.screenshot({ path: file5Canvas, timeout: 60000 });
  const state5 = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer?.() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo?.() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    loading: window.__UVA_PERF__?.getWorldLoading?.() ?? null,
  }));
  const player = state5.player;
  const collisionReport = player ? (() => {
    const raycastGroundY = collision.raycastDown(player.x, player.z, player.y + 80);
    const circleHits = collision.resolveCircle(player.x, player.z, 0.62, player.y).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(player.x, player.z, 0.62, player.y + 0.03, player.y + 1.95).map((hit) => hit.id);
    return { raycastGroundY, circleHits, capsuleHits };
  })() : null;
  await context.close();
  return {
    id: "default-start-winter-real-menu-entry",
    files: {
      winter1sUi: `default-start/${path.basename(file1)}`,
      winter5sUi: `default-start/${path.basename(file5)}`,
      winter5sCanvasOnly: `default-start/${path.basename(file5Canvas)}`,
    },
    settings: "fresh browser context with no injected settings: product default winter/sunset/auto-quality/third-person path",
    clickedAt: new Date(clickedAt).toISOString(),
    enteredAt: new Date(enteredAt).toISOString(),
    state1,
    state5,
    collision: collisionReport,
    collisionViolation: collisionReport ? collisionReport.circleHits.length > 0 || collisionReport.capsuleHits.length > 0 : true,
  };
}

async function captureView(page, view, outSeasonDir, index, consoleErrors, pageErrors) {
  const consoleStart = consoleErrors.length;
  const pageStart = pageErrors.length;
  await page.evaluate(({ x, z, yaw, groundY }) => {
    window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
    window.__UVA_PERF__?.resetPerfAttribution?.();
  }, view);
  await page.waitForTimeout(1250);

  const temporal = await page.evaluate(async () => {
    const reads = [];
    for (let frame = 0; frame < 12; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      reads.push(window.__UVA_PERF__?.getRendererInfo?.() ?? null);
    }
    return reads;
  });
  const temporalKeys = temporal.map((info) => `${info?.calls}/${info?.triangles}/${info?.programs}/${info?.textures}`);

  const filename = `${String(index).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outSeasonDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    loading: window.__UVA_PERF__?.getWorldLoading?.() ?? null,
  }));
  const raycastGroundY = collision.raycastDown(view.x, view.z, view.groundY + 80);
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, view.groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, view.groundY + 0.03, view.groundY + 1.95).map((hit) => hit.id);
  const terrainSupportError = raycastGroundY === null ? null : Math.abs(raycastGroundY - view.groundY);
  const poseError = state.player
    ? Math.max(Math.abs(state.player.x - view.x), Math.abs(state.player.z - view.z), Math.abs(Math.atan2(Math.sin(state.player.yaw - view.yaw), Math.cos(state.player.yaw - view.yaw))))
    : null;
  return {
    id: view.id,
    season: view.season,
    note: view.note,
    file: `${view.season}/${filename}`,
    x: view.x,
    z: view.z,
    yaw: view.yaw,
    groundY: view.groundY,
    targetTreeId: view.targetTreeId,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    terrainSupportError,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0 || terrainSupportError === null || terrainSupportError > 0.03,
    poseError,
    exactPoseViolation: poseError === null || poseError > 0.002,
    temporalRendererKeys: [...new Set(temporalKeys)],
    temporalPopViolation: new Set(temporalKeys).size !== 1,
    player: state.player,
    renderer: state.renderer,
    quality: state.quality,
    capture: state.capture,
    loading: state.loading,
    consoleErrors: consoleErrors.slice(consoleStart),
    pageErrors: pageErrors.slice(pageStart),
  };
}

async function captureLodTransition(page, outSeasonDir, consoleErrors, pageErrors) {
  const sequence = [
    { id: "01-near-reference", x: -66.71, z: 88.93, expectedDistanceMeters: 28 },
    { id: "02-within-near-threshold", x: -45, z: 88.93, expectedDistanceMeters: 35.55 },
    { id: "03-crossed-near-hysteresis-to-mid", x: -20, z: 88.93, expectedDistanceMeters: 54.47 },
    { id: "04-return-inside-mid-hysteresis", x: -45, z: 88.93, expectedDistanceMeters: 35.55 },
    { id: "05-crossed-back-to-near", x: -60, z: 88.93, expectedDistanceMeters: 29.38 },
  ];
  const samples = [];
  for (const [index, step] of sequence.entries()) {
    const groundY = collision.raycastDown(step.x, step.z, 80);
    if (groundY === null) throw new Error(`LOD transition terrain raycast failed at ${step.x},${step.z}`);
    await page.evaluate(({ x, z, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, -3.14159, nextGroundY);
    }, { ...step, groundY });
    await page.waitForTimeout(700);
    const temporal = await page.evaluate(async () => {
      const reads = [];
      for (let frame = 0; frame < 10; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        reads.push(window.__UVA_PERF__?.getRendererInfo?.() ?? null);
      }
      return reads;
    });
    const keys = temporal.map((info) => `${info?.calls}/${info?.triangles}/${info?.programs}/${info?.textures}`);
    const file = path.join(outSeasonDir, `05-${label}-lod-transition-${step.id}.png`);
    await page.screenshot({ path: file, timeout: 60000 });
    const circleHits = collision.resolveCircle(step.x, step.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(step.x, step.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    samples.push({
      ...step,
      groundY,
      file: `winter/${path.basename(file)}`,
      renderer: temporal.at(-1),
      temporalRendererKeys: [...new Set(keys)],
      temporalPopViolation: new Set(keys).size !== 1,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    });
  }
  return {
    id: "near-mid-distance-tier-hysteresis-sequence",
    thresholdMeters: WINTER_LOD_NEAR_DISTANCE_METERS,
    hysteresisMeters: WINTER_LOD_HYSTERESIS_METERS,
    atomicCellSizeMeters: WINTER_LOD_CELL_SIZE_METERS,
    note: "five-position collision-free east-west sequence around pilot n3465746670; each dwell samples ten frames after the synchronous atomic repack",
    samples,
    temporalPopViolation: samples.some((sample) => sample.temporalPopViolation),
    collisionViolation: samples.some((sample) => sample.collisionViolation),
    consoleErrors: [...consoleErrors],
    pageErrors: [...pageErrors],
  };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserLock();
process.once("exit", () => {
  if (browserLockHeld) rm(LOCK_DIR, { recursive: true, force: true }).catch(() => {});
});

let browser = null;
let summary = null;
try {
  await waitForHeavyValidationQuiet();
  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  const results = [];

  const winter = await preparePage(browser, "winter", consoleErrors, pageErrors);
  const winterDir = path.join(outDir, "winter");
  await mkdir(winterDir, { recursive: true });
  for (const [index, view] of winterViews.entries()) {
    results.push(await captureView(winter.page, view, winterDir, index + 1, consoleErrors, pageErrors));
  }
  await waitForHeavyValidationQuiet();
  const frameTimes = await sampleFrames(winter.page, 96);
  const lodTransition = await captureLodTransition(winter.page, winterDir, consoleErrors, pageErrors);
  await winter.context.close();

  const defaultStart = await captureDefaultStart(browser, outDir, consoleErrors, pageErrors);

  const autumn = await preparePage(browser, "autumn", consoleErrors, pageErrors);
  const autumnDir = path.join(outDir, "autumn");
  await mkdir(autumnDir, { recursive: true });
  results.push(await captureView(autumn.page, controlView, autumnDir, 1, consoleErrors, pageErrors));
  await autumn.context.close();

  summary = {
    schemaVersion: 1,
    artifact: "r1winterform1-winter-form-proof",
    laneId: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && !lodTransition.temporalPopViolation && !lodTransition.collisionViolation && !defaultStart.collisionViolation && results.every((result) => (
      !result.collisionViolation
      && !result.exactPoseViolation
      && !result.temporalPopViolation
      && result.consoleErrors.length === 0
      && result.pageErrors.length === 0
    )),
    topology: winterTopology,
    distanceTiers: {
      atomicCellSizeMeters: WINTER_LOD_CELL_SIZE_METERS,
      nearMeters: WINTER_LOD_NEAR_DISTANCE_METERS,
      midMeters: WINTER_LOD_MID_DISTANCE_METERS,
      hysteresisMeters: WINTER_LOD_HYSTERESIS_METERS,
      construction: "near full volumetric hierarchy plus bounded order-4 volumetric twigs; mid curved structural hierarchy with coarse terminals in the same mesh; far exact legacy scaffold",
    },
    lockOwnership: {
      browserLock: LOCK_DIR,
      heavyValidationLockObservedNotRemoved: HEAVY_VALIDATION_LOCK_DIR,
      owner: LANE_ID,
      discipline: "browser proof serialized by owner-checked mkdir lock; heavy validation lock is only awaited, never blindly removed",
    },
    environment: {
      viewport: { width: 1280, height: 800 },
      qualityPreference: "high",
      timeOfDay: "day",
      firstPerson: true,
      chromiumArgs: CHROMIUM_ARGS,
      captureHygiene: "only the primary WebGL canvas and its ancestor chain remain visible; html/body forced black",
    },
    acceptance: {
      poses: "exact audit winter poses plus exact autumn nonwinter regression control",
      collision: "zero circle/capsule hits and terrain support within 0.03m",
      errors: "zero console/page errors",
      temporal: "renderer call/triangle/program/texture key stable for twelve frames at every fixed pose",
      frameCost: "single-build warmed high-quality winter sample with raw repetitions; ABABBAAB base comparison must pair this JSON with a matched base run",
    },
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      exactPoseViolations: results.filter((result) => result.exactPoseViolation).length,
      temporalPopViolations: results.filter((result) => result.temporalPopViolation).length + (lodTransition.temporalPopViolation ? 1 : 0),
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
      rendererGeometries: results.map((result) => result.renderer?.geometries ?? 0),
      rendererTextures: results.map((result) => result.renderer?.textures ?? 0),
      rendererPrograms: results.map((result) => result.renderer?.programs ?? 0),
    },
    frameTimes,
    lodTransition,
    defaultStart,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-winter-lod-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, outDir, proof: path.join(outDir, `${label}-winter-lod-proof.json`), totals: summary.totals, frameTimes: { wall: frameTimes.wall, webglCpu: { ...frameTimes.webglCpu, rawMs: undefined } } }, null, 2));
} finally {
  if (browser) await browser.close();
  await releaseBrowserLock();
}
process.exit(summary?.ok ? 0 : 1);
