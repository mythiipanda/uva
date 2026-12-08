import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { selectVegetationCloseViewpoint } from "./lib/visual-proof-vegetation-view.ts";

const LANE_ID = "veg2-canopy-realism";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = path.join(LOCK_DIR, "owner");
const CHROMIUM_ARGS = [
  "--use-gl=angle",
  "--use-angle=vulkan",
  "--enable-features=Vulkan,VulkanFromANGLE,DefaultANGLEVulkan",
  "--ignore-gpu-blocklist",
  "--enable-gpu",
];

const [beforeUrl, afterUrl, outDir] = process.argv.slice(2);
if (!beforeUrl || !afterUrl || !outDir) {
  console.error("usage: tsx scripts/proof-veg2-canopy-realism.mjs <before-url> <after-url> <out-dir>");
  process.exit(2);
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(LOCK_OWNER, LANE_ID);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    sleepSync(500);
  }
}

function releaseBrowserProofLock() {
  try {
    if (readFileSync(LOCK_OWNER, "utf8") !== LANE_ID) return;
    rmSync(LOCK_OWNER);
    rmdirSync(LOCK_DIR);
  } catch {
    // A newer owner may exist after an externally forced cleanup.
  }
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function percentile(sorted, q) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))] ?? 0;
}

function summarize(values) {
  const clean = values.filter((value) => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  const mean = clean.reduce((sum, value) => sum + value, 0) / Math.max(1, clean.length);
  const round = (value) => Number(value.toFixed(3));
  return {
    samples: clean.length,
    meanMs: round(mean),
    p50Ms: round(percentile(clean, 0.5)),
    p95Ms: round(percentile(clean, 0.95)),
    maxMs: round(clean[clean.length - 1] ?? 0),
  };
}

function round(value, digits = 3) {
  return Number(value.toFixed(digits));
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const planner = createTeleportPlanner(world, collision);
const canonicalClose = selectVegetationCloseViewpoint(world, collision);
if (!canonicalClose) {
  console.error("no collision-safe canonical vegetation-close destination");
  process.exit(2);
}
const lawn = planner.destinationFor("the-lawn", 0);
const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
if (!lawn || !rotunda) {
  console.error("missing canonical Lawn or Rotunda proof metadata");
  process.exit(2);
}

const closeRadius = 12;
const closeAngle = -1.39;
const academicalClose = {
  x: canonicalClose.targetX + Math.cos(closeAngle) * closeRadius,
  z: canonicalClose.targetZ + Math.sin(closeAngle) * closeRadius,
  targetX: canonicalClose.targetX,
  targetZ: canonicalClose.targetZ,
};
academicalClose.groundY = terrain.sampleHeight(academicalClose.x, academicalClose.z);

const views = [
  {
    id: "vegetation-close",
    note: "canonical measured-tree vegetation-close view",
    x: canonicalClose.x,
    z: canonicalClose.z,
    groundY: canonicalClose.groundY,
    targetX: canonicalClose.targetX,
    targetZ: canonicalClose.targetZ,
    targetTreeId: canonicalClose.targetTreeId,
  },
  {
    id: "lawn-axis",
    note: "canonical Lawn-axis ensemble toward the Rotunda",
    x: lawn.x,
    z: lawn.z,
    groundY: lawn.groundY,
    targetX: rotunda.position[0],
    targetZ: rotunda.position[1],
  },
  {
    id: "academical-trunk-crown-close",
    note: "close Academical/Lawn trunk-and-crown composition at walking scale",
    x: academicalClose.x,
    z: academicalClose.z,
    groundY: academicalClose.groundY,
    targetX: academicalClose.targetX,
    targetZ: academicalClose.targetZ,
    targetTreeId: canonicalClose.targetTreeId,
  },
];

async function sampleFrames(page, frames = 96) {
  return page.evaluate(async (frameCount) => {
    const perf = window.__UVA_PERF__;
    perf?.configurePerfAttribution?.({ enabled: true, capacity: frameCount + 8, userTiming: false });
    perf?.setPerfAttributionEnabled?.(true);
    perf?.resetPerfAttribution?.();
    const deltas = [];
    let previous = performance.now();
    for (let frame = 0; frame < frameCount; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const now = performance.now();
      deltas.push(now - previous);
      previous = now;
    }
    return {
      deltas,
      attribution: perf?.drainPerfAttributionSamples?.() ?? [],
    };
  }, frames);
}

function summarizeAttribution(attribution) {
  return {
    frameCpu: summarize(attribution.map((sample) => sample.durationMs)),
    webglRender: summarize(attribution.map((sample) => sample.phases?.["webgl-render"] ?? 0)),
    worldRenderUpdate: summarize(attribution.map((sample) => sample.phases?.["world-render-update"] ?? 0)),
    shadowRenderFrames: attribution.filter((sample) => sample.shadowRenderIncluded).length,
  };
}

async function proofOne(browser, url, label) {
  const consoleErrors = [];
  const pageErrors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript((landmarkIds) => {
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
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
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
  }, world.landmarks.map((landmark) => landmark.id));

  await page.goto(url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForTimeout(2500);

  // Warm every proof composition once before measuring. The first exposure to
  // a new camera region can otherwise include one-time shader/pipeline work in
  // the before run merely because it is the first browser launched.
  for (const view of views) {
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, groundY);
    }, { x: view.x, z: view.z, yaw, groundY: view.groundY });
    await page.waitForTimeout(650);
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    await page.evaluate(({ x, z, yaw: nextYaw, groundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, groundY);
    }, { x: view.x, z: view.z, yaw, groundY: view.groundY });
    await page.waitForTimeout(1300);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const frameSample = await sampleFrames(page);
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus() ?? null,
    }));
    const raycastGroundY = collision.raycastDown(view.x, view.z, view.groundY + 80);
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, view.groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, view.groundY + 0.03, view.groundY + 1.95).map((hit) => hit.id);
    const terrainSupportError = raycastGroundY === null ? null : Math.abs(raycastGroundY - view.groundY);
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      x: round(view.x),
      z: round(view.z),
      groundY: round(view.groundY),
      yaw: round(yaw, 5),
      targetX: round(view.targetX),
      targetZ: round(view.targetZ),
      targetTreeId: view.targetTreeId ?? null,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      terrainSupportError,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0 || terrainSupportError === null || terrainSupportError > 0.03,
      frame: summarize(frameSample.deltas),
      attribution: summarizeAttribution(frameSample.attribution),
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
      consoleErrors: consoleErrors.slice(consoleStart),
      pageErrors: pageErrors.slice(pageStart),
    });
  }
  await page.close();
  return { label, url, results, consoleErrors, pageErrors };
}

function pairedMetrics(before, after) {
  return before.results.map((beforeView) => {
    const afterView = after.results.find((candidate) => candidate.id === beforeView.id);
    if (!afterView) return { id: beforeView.id, error: "missing paired after view" };
    const delta = (a, b) => Number((b - a).toFixed(3));
    return {
      id: beforeView.id,
      drawCalls: { before: beforeView.renderer?.calls ?? 0, after: afterView.renderer?.calls ?? 0, delta: delta(beforeView.renderer?.calls ?? 0, afterView.renderer?.calls ?? 0) },
      triangles: { before: beforeView.renderer?.triangles ?? 0, after: afterView.renderer?.triangles ?? 0, delta: delta(beforeView.renderer?.triangles ?? 0, afterView.renderer?.triangles ?? 0) },
      frameMeanMs: { before: beforeView.frame.meanMs, after: afterView.frame.meanMs, delta: delta(beforeView.frame.meanMs, afterView.frame.meanMs) },
      frameP95Ms: { before: beforeView.frame.p95Ms, after: afterView.frame.p95Ms, delta: delta(beforeView.frame.p95Ms, afterView.frame.p95Ms) },
      webglMeanMs: { before: beforeView.attribution.webglRender.meanMs, after: afterView.attribution.webglRender.meanMs, delta: delta(beforeView.attribution.webglRender.meanMs, afterView.attribution.webglRender.meanMs) },
      webglP95Ms: { before: beforeView.attribution.webglRender.p95Ms, after: afterView.attribution.webglRender.p95Ms, delta: delta(beforeView.attribution.webglRender.p95Ms, afterView.attribution.webglRender.p95Ms) },
    };
  });
}

await mkdir(outDir, { recursive: true });
acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);
let browser = null;
let summary = null;
try {
  browser = await chromium.launch({ headless: true, args: CHROMIUM_ARGS });
  const before = await proofOne(browser, beforeUrl, "before");
  const after = await proofOne(browser, afterUrl, "after");
  const paired = pairedMetrics(before, after);
  const ok = [before, after].every((run) =>
    run.consoleErrors.length === 0 &&
    run.pageErrors.length === 0 &&
    run.results.every((result) => !result.collisionViolation && result.consoleErrors.length === 0 && result.pageErrors.length === 0),
  );
  summary = {
    schemaVersion: 1,
    artifact: "veg2-canopy-realism-paired-proof",
    laneId: LANE_ID,
    generatedAt: new Date().toISOString(),
    ok,
    environment: {
      viewport: { width: 1280, height: 800 },
      qualityPreference: "high",
      season: "autumn",
      timeOfDay: "day",
      firstPerson: true,
      chromiumArgs: CHROMIUM_ARGS,
      save: "proof-only preseeded save with gameplay events empty; no celebration particle triggers",
    },
    evidenceLabels: {
      treePlacementAndCanopyDimensions: "measured where measured evidence exists; deterministic procedural inference otherwise",
      cameraViews: "canonical visual-proof vegetation-close and Lawn-axis plus one fixed Academical close walking-scale view",
      frameAndRenderTiming: "paired production page requestAnimationFrame intervals plus production perf-attribution webgl-render CPU timings; not GPU hardware absolutes",
    },
    paired,
    before,
    after,
  };
  await writeFile(path.join(outDir, "veg2-canopy-realism-paired-proof.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok, paired, artifact: path.join(outDir, "veg2-canopy-realism-paired-proof.json") }, null, 2));
} finally {
  if (browser) await browser.close();
  releaseBrowserProofLock();
}
process.exit(summary?.ok ? 0 : 1);
