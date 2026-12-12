import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const [baselineUrl, afterUrl, outDirArg, repetitionArg] = process.argv.slice(2);
if (!baselineUrl || !afterUrl || !outDirArg) {
  throw new Error("usage: npx tsx scripts/proof-r1vegshell1-frame-matrix.mjs <baseline-url> <after-url> <out-dir> [repetitions]");
}
const repetitions = Math.max(3, Number.parseInt(repetitionArg ?? "3", 10) || 3);
const outDir = path.resolve(outDirArg);
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const OWNER = "r1vegshell1-interleaved-frame-matrix";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const FIXED_VIEWS = [
  { id: "vegetation-close", costTarget: true, x: -66.71, z: 88.93, targetX: -66.71, targetZ: 116.93 },
  { id: "lawn-axis", costTarget: true, x: -66.114, z: 156.073, targetX: -0.039, targetZ: 0.445 },
  { id: "academical-trunk-crown-close", costTarget: true, x: -64.552, z: 105.126, targetX: -66.71, targetZ: 116.93 },
  { id: "commerce-low-canopy-control", costTarget: false, x: 115.0, z: 268.0, targetX: 145.0, targetZ: 285.0 },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function timingSummary(values) {
  if (values.length === 0) return { samples: 0, meanMs: null, medianMs: null, p50Ms: null, p95Ms: null, maxMs: null };
  const sorted = [...values].sort((a, b) => a - b);
  const p50Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.5) - 1);
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  const p50 = Number(sorted[p50Index].toFixed(4));
  return {
    samples: values.length,
    meanMs: Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4)),
    medianMs: p50,
    p50Ms: p50,
    p95Ms: Number(sorted[p95Index].toFixed(4)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(4)),
  };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

let lockHeld = false;
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function acquireLock() {
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(OWNER_PATH, `${OWNER}\n`);
      lockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
    sleepSync(500);
  }
}
function releaseLock() {
  if (!lockHeld) return;
  try {
    if (readFileSync(OWNER_PATH, "utf8").trim() === OWNER) rmSync(LOCK_DIR, { recursive: true, force: true });
  } catch { /* diagnostics only */ }
  lockHeld = false;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const terrain = createTerrainSampler(world.terrain);
const collision = createCollisionSystem(world);
const frameViews = FIXED_VIEWS.map((view) => {
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const groundY = collision.raycastDown(view.x, view.z, terrainY + 2.5) ?? terrainY;
  return {
    ...view,
    terrainY,
    groundY,
    yaw: yawToward(view.x, view.z, view.targetX, view.targetZ),
  };
});

mkdirSync(outDir, { recursive: true });
acquireLock();
let browser;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const setupPage = async (url, label) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    await page.addInitScript(({ landmarkIds }) => {
      HTMLElement.prototype.requestPointerLock = function requestProofUnlockedPointer() { return undefined; };
      window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
        version: 2,
        state: {
          settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
          customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
          discoveredLandmarks: landmarkIds,
          foundMarks: [],
        },
      }));
      window.localStorage.setItem("uva-simulator:save", JSON.stringify({
        version: 5,
        savedAt: "2026-01-01T00:00:00.000Z",
        progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
        gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
      }));
    }, { landmarkIds: world.landmarks.map((landmark) => landmark.id) });
    await page.goto(`${url}/?uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1`, { waitUntil: "domcontentloaded" });
    const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
    await enter.waitFor({ state: "visible", timeout: 90000 });
    await enter.click({ timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.evaluate(() => {
      window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 1200, userTiming: false });
    });
    const webgl = await readWebGLProvenance(page);
    return { label, url, page, consoleErrors, pageErrors, webgl };
  };

  const baseline = await setupPage(baselineUrl, "before");
  const after = await setupPage(afterUrl, "after");
  const sides = { before: baseline, after };

  async function teleportAndMeasure(side, view) {
    await side.page.bringToFront();
    await side.page.evaluate(({ x, z, yaw, groundY }) => {
      window.__UVA_PERF__?.teleport(x, z, yaw, groundY);
      window.__UVA_PERF__?.resetPerfAttribution?.();
    }, view);
    // Same quiet-window contract as the canonical proof: discard 350 ms of
    // teleport/settle/view-first-use work, then measure 1500 ms without any
    // screenshot, outlier trimming, hidden compile, or overlapping GPU proof.
    await side.page.waitForTimeout(350);
    await side.page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution?.());
    await side.page.waitForTimeout(1500);
    const state = await side.page.evaluate(() => ({
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      perfSamples: window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [],
    }));
    const frameDurations = state.perfSamples.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value));
    const webglDurations = state.perfSamples.map((sample) => sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value));
    return {
      frameTiming: timingSummary(frameDurations),
      webglRenderTiming: timingSummary(webglDurations),
      renderer: state.renderer,
    };
  }

  // Warm every fixed view once in both pages before the measured matrix so
  // first-use shader/texture upload cannot masquerade as steady-state cost.
  for (const side of [baseline, after]) {
    for (const view of frameViews) {
      await side.page.bringToFront();
      await side.page.evaluate(({ x, z, yaw, groundY }) => window.__UVA_PERF__?.teleport(x, z, yaw, groundY), view);
      await side.page.waitForTimeout(280);
    }
  }

  const measurements = [];
  for (let repetition = 1; repetition <= repetitions; repetition += 1) {
    for (const [viewIndex, view] of frameViews.entries()) {
      const order = (repetition + viewIndex) % 2 === 0 ? ["before", "after"] : ["after", "before"];
      const row = { repetition, viewId: view.id, order };
      for (const label of order) {
        row[label] = await teleportAndMeasure(sides[label], view);
      }
      const beforeP95 = row.before.webglRenderTiming.p95Ms;
      const afterP95 = row.after.webglRenderTiming.p95Ms;
      row.webglP95DeltaMs = Number((afterP95 - beforeP95).toFixed(4));
      row.webglP95DeltaPercent = Number(((afterP95 - beforeP95) / Math.max(beforeP95, 0.0001) * 100).toFixed(3));
      row.webglMeanDeltaMs = Number((row.after.webglRenderTiming.meanMs - row.before.webglRenderTiming.meanMs).toFixed(4));
      row.webglMedianDeltaMs = Number((row.after.webglRenderTiming.medianMs - row.before.webglRenderTiming.medianMs).toFixed(4));
      row.webglMedianDeltaPercent = Number(((row.after.webglRenderTiming.medianMs - row.before.webglRenderTiming.medianMs) / Math.max(row.before.webglRenderTiming.medianMs, 0.0001) * 100).toFixed(3));
      row.frameP95DeltaMs = Number((row.after.frameTiming.p95Ms - row.before.frameTiming.p95Ms).toFixed(4));
      row.frameP95DeltaPercent = Number(((row.after.frameTiming.p95Ms - row.before.frameTiming.p95Ms) / Math.max(row.before.frameTiming.p95Ms, 0.0001) * 100).toFixed(3));
      row.cpuMedianBreach = row.webglMedianDeltaMs > 0.35 || row.webglMedianDeltaPercent > 12;
      row.wallP95Breach = row.frameP95DeltaMs > 0.6 || row.frameP95DeltaPercent > 5;
      row.thresholdBreach = row.cpuMedianBreach || row.wallP95Breach;
      measurements.push(row);
    }
  }

  const viewMatrix = Object.fromEntries(frameViews.map((view) => {
    const rows = measurements.filter((row) => row.viewId === view.id);
    const deltas = rows.map((row) => row.webglP95DeltaMs);
    const percents = rows.map((row) => row.webglP95DeltaPercent);
    const breaches = rows.filter((row) => row.thresholdBreach).map((row) => row.repetition);
    return [view.id, {
      id: view.id,
      costTarget: view.costTarget === true,
      repetitions: rows,
      deltasMs: deltas,
      deltasPercent: percents,
      medianDeltaMs: Number(median(deltas).toFixed(4)),
      medianDeltaPercent: Number(median(percents).toFixed(3)),
      thresholdBreaches: breaches,
      repeatedRegressionFailure: breaches.length >= 2,
    }];
  }));
  const control = viewMatrix["commerce-low-canopy-control"];
  const costTargetRows = Object.values(viewMatrix).filter((row) => row.costTarget === true);
  const repeatedRegressionFailures = costTargetRows.filter((row) => row.repeatedRegressionFailure).map((row) => ({ id: row.id, thresholdBreaches: row.thresholdBreaches, medianDeltaMs: row.medianDeltaMs, medianDeltaPercent: row.medianDeltaPercent }));
  const resourceRows = measurements.filter((row) => row.repetition === 1).map((row) => ({
    viewId: row.viewId,
    before: row.before.renderer,
    after: row.after.renderer,
    deltas: Object.fromEntries(["calls", "triangles", "geometries", "textures", "programs"].map((key) => [key, row.after.renderer?.[key] - row.before.renderer?.[key]])),
  }));
  const summary = {
    schemaVersion: 1,
    lane: "r1vegshell1-canopy-shell",
    methodology: "single Chromium process with exact pre-edit baseline and after production pages warmed in every fixed view, alternating adjacent before/after order per view/repetition; Chromium background tab rAF throttling plus serialized /tmp/uva-browser-proof.lock prevent intentional GPU overlap; 350 ms settle discard then 1500 ms repeated identical frames, no outlier trimming",
    baselineUrl,
    afterUrl,
    repetitions,
    chromiumArgs: VULKAN_ARGS,
    webgl: {
      before: baseline.webgl,
      after: after.webgl,
      beforeAccepted: baseline.webgl && !isKnownSoftwareRenderer(baseline.webgl.renderer ?? "") && inferWebGLBackend(baseline.webgl.renderer) === "vulkan",
      afterAccepted: after.webgl && !isKnownSoftwareRenderer(after.webgl.renderer ?? "") && inferWebGLBackend(after.webgl.renderer) === "vulkan",
    },
    resourceRows,
    controlNoiseDisclosure: {
      nonTargetControls: {
        "commerce-low-canopy-control": control ? {
          medianWebglP95DeltaMs: control.medianDeltaMs,
          medianWebglP95DeltaPercent: control.medianDeltaPercent,
          thresholdBreaches: control.thresholdBreaches,
          deltasMs: control.deltasMs,
        } : null,
      },
      note: "the commerce control carries the same vegetation shader but substantially less close canopy pixel ownership; it is reported as a noise/ownership control rather than a target-cost gate. Vegetation-close, Lawn-axis, and Academical close views remain cost-sensitive because canopy shell/card pixels dominate them. Large control shifts are shared-VM/browser noise and are disclosed rather than zeroed away. Contract thresholds are WebGL CPU median +0.35ms/+12% and wall-frame p95 +0.6ms/+5%.",
    },
    repeatedRegressionFailures,
    pass: repeatedRegressionFailures.length === 0
      && resourceRows.every((row) => {
        const triangleCeiling = row.viewId === "lawn-axis" ? 25000 : row.viewId === "commerce-low-canopy-control" ? 10000 : 35000;
        return row.deltas.calls >= 0 && row.deltas.calls <= 3
          && row.deltas.triangles >= 0 && row.deltas.triangles <= triangleCeiling
          && row.deltas.geometries === 0
          && row.deltas.textures >= 0 && row.deltas.textures <= 1
          && row.deltas.programs >= 0 && row.deltas.programs <= 1;
      })
      && baseline.webgl && !isKnownSoftwareRenderer(baseline.webgl.renderer ?? "") && inferWebGLBackend(baseline.webgl.renderer) === "vulkan"
      && after.webgl && !isKnownSoftwareRenderer(after.webgl.renderer ?? "") && inferWebGLBackend(after.webgl.renderer) === "vulkan"
      && baseline.consoleErrors.length === 0 && after.consoleErrors.length === 0
      && baseline.pageErrors.length === 0 && after.pageErrors.length === 0,
    consoleErrors: { before: baseline.consoleErrors, after: after.consoleErrors },
    pageErrors: { before: baseline.pageErrors, after: after.pageErrors },
    viewMatrix,
    measurements,
  };
  await mkdir(outDir, { recursive: true });
  await writeFile(path.join(outDir, "r1vegshell1-interleaved-frame-matrix.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ pass: summary.pass, repeatedRegressionFailures, controlNoiseDisclosure: summary.controlNoiseDisclosure }, null, 2));
  process.exitCode = summary.pass ? 0 : 1;
} finally {
  if (browser) await browser.close();
  releaseLock();
}
