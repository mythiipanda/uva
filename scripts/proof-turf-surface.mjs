import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";
import { buildGroundCover, TURF_CLUMP_TRIANGLE_COUNT } from "../src/game/world/groundCover.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const PROOF_LOCK_OWNER = "r1turfsub1-near-removal";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const VIEWPORT = { width: 1280, height: 800 };
const FIRSTSCREEN = {
  x: -61.56,
  z: 144.46,
  yaw: -0.35009,
  cameraPosition: [-63.092728, 1.6166, 149.64906],
  cameraQuaternion: [0, -0.17415245, 0, 0.9847187],
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function round(value, digits = 5) {
  return value === null || value === undefined || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
}
function mean(values) {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}
function percentile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? null;
}
async function acquireLock(lockDir, owner) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(path.join(lockDir, "owner"), owner, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const holder = existsSync(path.join(lockDir, "owner")) ? readFileSync(path.join(lockDir, "owner"), "utf8") : "unknown";
        throw new Error(`${lockDir} busy: ${holder}`);
      }
      await sleep(500);
    }
  }
}
function releaseLock(lockDir, owner) {
  try {
    if (!existsSync(path.join(lockDir, "owner"))) return;
    if (readFileSync(path.join(lockDir, "owner"), "utf8").trim() !== owner) return;
    rmSync(lockDir, { recursive: true, force: true });
  } catch {
    // A replacement lock may legitimately belong to another lane after release.
  }
}
async function acquireBrowserProofLock() {
  await acquireLock(PROOF_LOCK_DIR, PROOF_LOCK_OWNER);
}
async function acquireHeavyValidationLock() {
  await acquireLock(HEAVY_LOCK_DIR, PROOF_LOCK_OWNER);
}
function releaseProofLocks() {
  releaseLock(PROOF_LOCK_DIR, PROOF_LOCK_OWNER);
  releaseLock(HEAVY_LOCK_DIR, PROOF_LOCK_OWNER);
}

const [url, outDir, label = "after", baselineProofPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-turf-surface.mjs <url> <out-dir> [label] [baseline-proof-json]");
  process.exit(2);
}

await acquireHeavyValidationLock();
await acquireBrowserProofLock();
process.once("exit", releaseProofLocks);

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
function lawnView(id, note, playerT, playerL, targetT, targetL, pitch, controlRegion) {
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
    controlRegion,
    stabilityPair: true,
  };
}

const upperNegativeControl = { x0: 0, y0: 0, x1: 1, y1: 0.36, label: "upper architecture/sky negative-control band" };
const paverControl = { x0: 0.53, y0: 0.78, x1: 0.65, y1: 0.95, label: "tight continuous paver control crop; excludes adjacent turf" };
const views = [
  {
    id: "firstscreen-controlled",
    note: "production-default winter/sunset high-quality firstscreen at exact PR140 spawn/camera; avatar and NPCs are proof-hidden only to control population-dependent renderer census",
    axis: null,
    x: FIRSTSCREEN.x,
    z: FIRSTSCREEN.z,
    yaw: FIRSTSCREEN.yaw,
    targetX: null,
    targetZ: null,
    pitch: null,
    firstscreen: true,
    controlRegion: upperNegativeControl,
    stabilityPair: false,
  },
  lawnView(
    "close-turf-glancing",
    "close Lawn turf glancing walking view comparable to the carrier audit hide-near evidence; terrain microtexture/mowing/wear/shadows must remain continuous rather than flat plastic",
    150,
    -4,
    157,
    2,
    -0.24,
    upperNegativeControl,
  ),
  lawnView(
    "central-lawn-eye-level",
    "central Lawn eye-level/mid-distance view; maintained sward and mowing response must remain coherent without carrier-aligned rectangles",
    150,
    -2,
    225,
    4,
    -0.075,
    upperNegativeControl,
  ),
  {
    id: "ordinary-grass-control",
    note: "Brandon ordinary-grass control; ordinary turf ownership, moisture response, and terrain integration must not be retuned or damaged by near-carrier removal",
    axis: null,
    x: -78,
    z: 570,
    targetX: -88,
    targetZ: 590,
    pitch: -0.34,
    controlRegion: upperNegativeControl,
    stabilityPair: true,
  },
  {
    id: "hardscape-paver-control",
    note: "central hardscape/paver control on w267801636; path ownership, paver material, joints, and adjacent hardscape must be unchanged",
    axis: null,
    x: -65,
    z: 160.62,
    targetX: -50,
    targetZ: 166.55,
    pitch: -0.34,
    controlRegion: paverControl,
    stabilityPair: true,
  },
];

function turfCostProbe(positionByView = new Map()) {
  const cover = buildGroundCover(world, terrain, { groundDetail: detail });
  const rows = [];
  for (const view of views) {
    const probePosition = positionByView.get(view.id) ?? { x: view.x, z: view.z };
    cover.updateView(probePosition.x, probePosition.z);
    const grass = cover.group.getObjectByName("grass-tufts");
    const near = cover.group.getObjectByName("near-turf-clumps");
    const nearEntries = near?.count ?? 0;
    const instancedAttributeBytes = near ? (
      (near.instanceMatrix?.array.byteLength ?? 0)
      + (near.instanceColor?.array.byteLength ?? 0)
      + ["uvaTurfCornerHeights", "uvaTurfCornerNormalX", "uvaTurfCornerNormalY", "uvaTurfCornerNormalZ", "uvaTurfCornerWear", "uvaTurfMowingParams"]
        .reduce((sum, name) => sum + (near.geometry.getAttribute(name)?.array.byteLength ?? 0), 0)
    ) : 0;
    rows.push({
      view: view.id,
      staticEntries: cover.stats.staticEntries,
      nearEntries,
      carrierTrianglesEach: TURF_CLUMP_TRIANGLE_COUNT,
      staticTriangles: cover.stats.staticEntries * TURF_CLUMP_TRIANGLE_COUNT,
      nearTriangles: nearEntries * TURF_CLUMP_TRIANGLE_COUNT,
      totalTurfTriangles: (cover.stats.staticEntries + nearEntries) * TURF_CLUMP_TRIANGLE_COUNT,
      turfInstancedDrawCalls: near ? 2 : 1,
      nearMeshPresent: Boolean(near),
      nearInstancedAttributeBytes: instancedAttributeBytes,
      grassCount: grass?.count ?? 0,
      probeCenter: probePosition,
      probeCenterKind: positionByView.has(view.id) ? "render-camera" : "player",
    });
  }
  cover.dispose();
  return rows;
}
const playerCenteredIsolatedTurfCostByView = turfCostProbe();
let isolatedTurfCostByView = playerCenteredIsolatedTurfCostByView;

const turfVisualAcceptance = {
  "firstscreen-controlled": { minGradientMean: 0.0007, minHighFrequencyResidualMean: 0.00045 },
  "close-turf-glancing": { minGreenShare: 0.55, minGradientMean: 0.0012, minHighFrequencyResidualMean: 0.00065, maxStabilityMeanDifference: 0.012 },
  "central-lawn-eye-level": { minGreenShare: 0.48, minGradientMean: 0.0008, minHighFrequencyResidualMean: 0.00045, maxStabilityMeanDifference: 0.012 },
  "ordinary-grass-control": { minGreenShare: 0.45, minGradientMean: 0.0009, minHighFrequencyResidualMean: 0.0005, maxStabilityMeanDifference: 0.012 },
  "hardscape-paver-control": { maxStabilityMeanDifference: 0.012 },
};
function evaluateTurfVisualAcceptance(result) {
  const spec = turfVisualAcceptance[result.id];
  if (!spec) return [];
  const failures = [];
  const pixels = result.pixels;
  if (spec.minGreenShare !== undefined && pixels.lowerHalfGreenShare < spec.minGreenShare) failures.push(`greenShare ${pixels.lowerHalfGreenShare} < ${spec.minGreenShare}`);
  if (spec.minGradientMean !== undefined && pixels.lowerHalfGradientMean < spec.minGradientMean) failures.push(`gradientMean ${pixels.lowerHalfGradientMean} < ${spec.minGradientMean}`);
  if (spec.minHighFrequencyResidualMean !== undefined && pixels.lowerHalfHighFrequencyResidualMean < spec.minHighFrequencyResidualMean) failures.push(`highFrequencyResidual ${pixels.lowerHalfHighFrequencyResidualMean} < ${spec.minHighFrequencyResidualMean}`);
  if (spec.maxStabilityMeanDifference !== undefined && result.stability?.comparison?.comparable && result.stability.comparison.meanAbsChannelDifference > spec.maxStabilityMeanDifference) {
    failures.push(`stabilityMeanDifference ${result.stability.comparison.meanAbsChannelDifference} > ${spec.maxStabilityMeanDifference}`);
  }
  return failures;
}

async function analyzeScreenshotPixels(analysisPage, screenshot) {
  return analysisPage.evaluate(async (pngBase64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const width = image.width;
    const height = image.height;
    const data = context.getImageData(0, 0, width, height).data;
    const luminance = new Float32Array(width * height);
    const lowerY0 = Math.floor(height * 0.48);
    let samples = 0;
    let greenSamples = 0;
    let redSum = 0;
    let greenSum = 0;
    let blueSum = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        luminance[y * width + x] = r * 0.2126 + g * 0.7152 + b * 0.0722;
        if (y < lowerY0) continue;
        samples += 1;
        if (g > r * 1.03 && g > b * 1.08) {
          greenSamples += 1;
          redSum += r;
          greenSum += g;
          blueSum += b;
        }
      }
    }
    const blocks = [];
    for (let blockY = lowerY0; blockY + 8 <= height; blockY += 8) {
      for (let blockX = 0; blockX + 8 <= width; blockX += 8) {
        let minimum = 1;
        let maximum = 0;
        for (let y = 0; y < 8; y += 1) {
          for (let x = 0; x < 8; x += 1) {
            const value = luminance[(blockY + y) * width + blockX + x] ?? 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        blocks.push(maximum - minimum);
      }
    }
    let gradientSum = 0;
    let residualSum = 0;
    let gradientSamples = 0;
    for (let y = lowerY0 + 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5;
        gradientSum += Math.hypot(gx, gy);
        residualSum += Math.abs((luminance[center] ?? 0) - (((luminance[center - 1] ?? 0) + (luminance[center + 1] ?? 0) + (luminance[center - width] ?? 0) + (luminance[center + width] ?? 0)) * 0.25));
        gradientSamples += 1;
      }
    }
    const roundMetric = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      lowerHalfGreenShare: roundMetric(samples === 0 ? 0 : greenSamples / samples),
      greenMeanRgb: greenSamples === 0 ? [0, 0, 0] : [redSum / greenSamples, greenSum / greenSamples, blueSum / greenSamples].map((value) => roundMetric(value)),
      lowerHalfLocalContrastMean: roundMetric(blocks.length === 0 ? 0 : blocks.reduce((sum, value) => sum + value, 0) / blocks.length),
      lowerHalfGradientMean: roundMetric(gradientSamples === 0 ? 0 : gradientSum / gradientSamples),
      lowerHalfHighFrequencyResidualMean: roundMetric(gradientSamples === 0 ? 0 : residualSum / gradientSamples),
    };
  }, screenshot.toString("base64"));
}

async function compareScreenshots(page, before, after) {
  return page.evaluate(async ([a64, b64]) => {
    const decode = async (pngBase64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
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
    const y0 = Math.floor(a.height * 0.48);
    const y1 = Math.floor(a.height * 0.86);
    let sum = 0;
    let changed = 0;
    const count = a.width * (y1 - y0);
    for (let y = y0; y < y1; y += 1) {
      for (let x = 0; x < a.width; x += 1) {
        const offset = (y * a.width + x) * 4;
        const diff = Math.max(
          Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
          Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
          Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
        );
        sum += diff;
        if (diff > 2) changed += 1;
      }
    }
    return {
      comparable: true,
      region: "walking-scale-ground-band-y0.48-y0.86",
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

async function compareBeforeAfterImages(analysisPage, beforePath, afterPath, view, comparisonOutDir) {
  const [beforeBase64, afterBase64] = await Promise.all([readFile(beforePath, "base64"), readFile(afterPath, "base64")]);
  const result = await analysisPage.evaluate(async ({ beforeBase64: a64, afterBase64: b64, region }) => {
    const decode = async (pngBase64) => {
      const image = new Image();
      image.src = `data:image/png;base64,${pngBase64}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) throw new Error("no 2d canvas context");
      context.drawImage(image, 0, 0);
      return { canvas, data: context.getImageData(0, 0, canvas.width, canvas.height) };
    };
    const before = await decode(a64);
    const after = await decode(b64);
    if (before.canvas.width !== after.canvas.width || before.canvas.height !== after.canvas.height) {
      return { comparable: false, reason: "dimension-mismatch" };
    }
    const width = before.canvas.width;
    const height = before.canvas.height;
    const x0 = Math.floor(region.x0 * width);
    const x1 = Math.ceil(region.x1 * width);
    const y0 = Math.floor(region.y0 * height);
    const y1 = Math.ceil(region.y1 * height);
    const diffCanvas = document.createElement("canvas");
    diffCanvas.width = width;
    diffCanvas.height = height;
    const diffContext = diffCanvas.getContext("2d");
    const diffImage = diffContext.createImageData(width, height);
    const negativeCanvas = document.createElement("canvas");
    negativeCanvas.width = width;
    negativeCanvas.height = height;
    const negativeContext = negativeCanvas.getContext("2d");
    const negativeImage = negativeContext.createImageData(width, height);
    let fullChanged = 0;
    let controlChanged = 0;
    let controlSamples = 0;
    let controlSum = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const delta = Math.max(
          Math.abs((before.data.data[offset] ?? 0) - (after.data.data[offset] ?? 0)),
          Math.abs((before.data.data[offset + 1] ?? 0) - (after.data.data[offset + 1] ?? 0)),
          Math.abs((before.data.data[offset + 2] ?? 0) - (after.data.data[offset + 2] ?? 0)),
        );
        const changed = delta > 8;
        if (changed) fullChanged += 1;
        const inControl = x >= x0 && x < x1 && y >= y0 && y < y1;
        if (inControl) {
          controlSamples += 1;
          controlSum += delta;
          if (changed) controlChanged += 1;
        }
        const baseR = before.data.data[offset] ?? 0;
        const baseG = before.data.data[offset + 1] ?? 0;
        const baseB = before.data.data[offset + 2] ?? 0;
        diffImage.data[offset] = changed ? 255 : Math.floor(baseR * 0.32);
        diffImage.data[offset + 1] = changed ? 32 : Math.floor(baseG * 0.32);
        diffImage.data[offset + 2] = changed ? 32 : Math.floor(baseB * 0.32);
        diffImage.data[offset + 3] = 255;
        const negativeValue = inControl && !changed ? 235 : 0;
        negativeImage.data[offset] = inControl && changed ? 255 : negativeValue;
        negativeImage.data[offset + 1] = negativeValue;
        negativeImage.data[offset + 2] = inControl && changed ? 32 : negativeValue;
        negativeImage.data[offset + 3] = 255;
      }
    }
    diffContext.putImageData(diffImage, 0, 0);
    negativeContext.putImageData(negativeImage, 0, 0);
    return {
      comparable: true,
      fullChangedPixelShare: Number((fullChanged / (width * height)).toFixed(6)),
      controlChangedPixelShare: Number((controlChanged / Math.max(1, controlSamples)).toFixed(6)),
      controlMeanAbsChannelDifference: Number((controlSum / Math.max(1, controlSamples) / 255).toFixed(6)),
      diffDataUrl: diffCanvas.toDataURL("image/png"),
      negativeDataUrl: negativeCanvas.toDataURL("image/png"),
    };
  }, { beforeBase64, afterBase64, region: view.controlRegion });
  if (!result.comparable) return result;
  const diffFile = `${label}-${view.id}-before-after-diff.png`;
  const negativeMaskFile = `${label}-${view.id}-negative-mask.png`;
  await writeFile(path.join(comparisonOutDir, diffFile), Buffer.from(result.diffDataUrl.split(",")[1], "base64"));
  await writeFile(path.join(comparisonOutDir, negativeMaskFile), Buffer.from(result.negativeDataUrl.split(",")[1], "base64"));
  return {
    comparable: true,
    fullChangedPixelShare: result.fullChangedPixelShare,
    controlChangedPixelShare: result.controlChangedPixelShare,
    controlMeanAbsChannelDifference: result.controlMeanAbsChannelDifference,
    controlRegion: view.controlRegion,
    diffFile,
    negativeMaskFile,
  };
}

function proofUrl(baseUrl) {
  const next = new URL(baseUrl);
  next.searchParams.set("uvaPerfAttrib", "ring");
  next.searchParams.set("uvaPerfAttribCapacity", "1200");
  next.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  next.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
  return next.toString();
}

async function measureFrameCost(page) {
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180, userTiming: false });
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await page.waitForTimeout(1800);
  return page.evaluate(() => {
    const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    const durations = samples.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value));
    const renderDurations = samples.map((sample) => sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value));
    const average = (values) => values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
    const percentileLocal = (values, fraction) => {
      if (values.length === 0) return null;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
    };
    const roundMetric = (value) => value === null ? null : Number(value.toFixed(4));
    return {
      sampleCount: samples.length,
      meanFrameMs: roundMetric(average(durations)),
      p50FrameMs: roundMetric(percentileLocal(durations, 0.5)),
      p95FrameMs: roundMetric(percentileLocal(durations, 0.95)),
      meanWebglRenderMs: roundMetric(average(renderDurations)),
      p50WebglRenderMs: roundMetric(percentileLocal(renderDurations, 0.5)),
      p95WebglRenderMs: roundMetric(percentileLocal(renderDurations, 0.95)),
    };
  });
}

async function sampleRendererInfo(page) {
  const observations = [];
  for (let index = 0; index < 7; index += 1) {
    observations.push(await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo() ?? null));
    if (index < 6) await page.waitForTimeout(80);
  }
  const valid = observations.filter(Boolean);
  const medianNumber = (key) => {
    const values = valid.map((value) => value[key]).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    return values.length === 0 ? 0 : values[Math.floor(values.length / 2)];
  };
  return {
    calls: medianNumber("calls"),
    triangles: medianNumber("triangles"),
    geometries: medianNumber("geometries"),
    textures: medianNumber("textures"),
    programs: medianNumber("programs"),
    sampleCount: valid.length,
    callObservations: valid.map((value) => value.calls),
    triangleObservations: valid.map((value) => value.triangles),
  };
}

function compareAgainstBaseline(afterViews, beforeProof, imageComparisons) {
  if (!beforeProof) return { comparisons: [], failures: [], frameEvidence: "baseline capture only; comparison happens in the candidate run" };
  const beforeById = new Map((beforeProof.views ?? []).map((view) => [view.id, view]));
  const beforeCostByView = new Map((beforeProof.isolatedTurfCostByView ?? []).map((row) => [row.view, row]));
  const afterCostByView = new Map(isolatedTurfCostByView.map((row) => [row.view, row]));
  const imageById = new Map(imageComparisons.map((row) => [row.id, row]));
  const comparisons = [];
  const failures = [];
  for (const after of afterViews) {
    const before = beforeById.get(after.id);
    const beforeCost = beforeCostByView.get(after.id);
    const afterCost = afterCostByView.get(after.id);
    if (!before || !beforeCost || !afterCost) {
      failures.push(`${after.id}: baseline view or isolated turf cost missing`);
      continue;
    }
    const comparison = {
      id: after.id,
      drawCallDelta: after.renderer.calls - before.renderer.calls,
      triangleDelta: after.renderer.triangles - before.renderer.triangles,
      textureDelta: after.renderer.textures - before.renderer.textures,
      programDelta: after.renderer.programs - before.renderer.programs,
      rendererGeometryDelta: after.renderer.geometries - before.renderer.geometries,
      logicalMeshCountDelta: after.geometryOwner.meshCount - before.geometryOwner.meshCount,
      sceneUniqueGeometryDelta: after.geometryOwner.sceneUniqueGeometryCount - before.geometryOwner.sceneUniqueGeometryCount,
      expectedIsolatedTurfTriangleDelta: -beforeCost.nearTriangles,
      isolatedCostDelta: {
        staticEntries: afterCost.staticEntries - beforeCost.staticEntries,
        nearEntries: afterCost.nearEntries - beforeCost.nearEntries,
        staticTriangles: afterCost.staticTriangles - beforeCost.staticTriangles,
        nearTriangles: afterCost.nearTriangles - beforeCost.nearTriangles,
        totalTurfTriangles: afterCost.totalTurfTriangles - beforeCost.totalTurfTriangles,
        turfInstancedDrawCalls: afterCost.turfInstancedDrawCalls - beforeCost.turfInstancedDrawCalls,
        nearInstancedAttributeBytes: afterCost.nearInstancedAttributeBytes - beforeCost.nearInstancedAttributeBytes,
      },
      meanFrameMsDelta: round((after.frameCost.meanFrameMs ?? 0) - (before.frameCost.meanFrameMs ?? 0), 4),
      p50FrameMsDelta: round((after.frameCost.p50FrameMs ?? 0) - (before.frameCost.p50FrameMs ?? 0), 4),
      p95FrameMsDelta: round((after.frameCost.p95FrameMs ?? 0) - (before.frameCost.p95FrameMs ?? 0), 4),
      meanWebglRenderMsDelta: round((after.frameCost.meanWebglRenderMs ?? 0) - (before.frameCost.meanWebglRenderMs ?? 0), 4),
      p50WebglRenderMsDelta: round((after.frameCost.p50WebglRenderMs ?? 0) - (before.frameCost.p50WebglRenderMs ?? 0), 4),
      p95WebglRenderMsDelta: round((after.frameCost.p95WebglRenderMs ?? 0) - (before.frameCost.p95WebglRenderMs ?? 0), 4),
      gradientDelta: round(after.pixels.lowerHalfGradientMean - before.pixels.lowerHalfGradientMean),
      residualDelta: round(after.pixels.lowerHalfHighFrequencyResidualMean - before.pixels.lowerHalfHighFrequencyResidualMean),
      beforeAfterControl: imageById.get(after.id) ?? null,
    };
    comparisons.push(comparison);
    if (comparison.isolatedCostDelta.staticEntries !== 0) failures.push(`${after.id}: static entry delta ${comparison.isolatedCostDelta.staticEntries} !== 0`);
    if (comparison.isolatedCostDelta.staticTriangles !== 0) failures.push(`${after.id}: static triangle delta ${comparison.isolatedCostDelta.staticTriangles} !== 0`);
    if (comparison.isolatedCostDelta.nearEntries !== -beforeCost.nearEntries) failures.push(`${after.id}: near entries were not fully removed`);
    if (comparison.isolatedCostDelta.nearTriangles !== -beforeCost.nearTriangles) failures.push(`${after.id}: near triangles were not fully removed`);
    if (comparison.isolatedCostDelta.turfInstancedDrawCalls !== -1) failures.push(`${after.id}: isolated turf draw-call delta ${comparison.isolatedCostDelta.turfInstancedDrawCalls} !== -1`);
    if (comparison.isolatedCostDelta.nearInstancedAttributeBytes !== -beforeCost.nearInstancedAttributeBytes) failures.push(`${after.id}: near capacity bytes were not fully removed`);
    comparison.rendererTriangleVariance = comparison.triangleDelta - comparison.expectedIsolatedTurfTriangleDelta;
    comparison.rendererDrawCallVariance = comparison.drawCallDelta + 1;
    if (comparison.drawCallDelta > 0) failures.push(`${after.id}: scene draw calls increased by ${comparison.drawCallDelta}`);
    if (comparison.triangleDelta > 0) failures.push(`${after.id}: scene triangles increased by ${comparison.triangleDelta}`);
    if (Math.abs(comparison.rendererTriangleVariance) > 24) failures.push(`${after.id}: unattributed non-turf renderer triangle variance ${comparison.rendererTriangleVariance} exceeds ±24`);
    if (comparison.textureDelta !== 0) failures.push(`${after.id}: texture-object delta ${comparison.textureDelta} !== 0`);
    if (comparison.programDelta !== 0) failures.push(`${after.id}: program delta ${comparison.programDelta} !== 0`);
    if (comparison.logicalMeshCountDelta !== -1) failures.push(`${after.id}: logical mesh count delta ${comparison.logicalMeshCountDelta} !== -1`);
    if (comparison.sceneUniqueGeometryDelta > 0) failures.push(`${after.id}: logical geometry count increased by ${comparison.sceneUniqueGeometryDelta}`);
    if (after.id === "firstscreen-controlled") {
      const beforePlayerCost = (beforeProof.playerCenteredIsolatedTurfCostByView ?? []).find((row) => row.view === after.id);
      comparison.auditPlayerCenteredTriangleDelta = -(beforePlayerCost?.nearTriangles ?? 0);
      comparison.cameraCellTriangleExplanation = comparison.triangleDelta - comparison.auditPlayerCenteredTriangleDelta;
      if ((beforePlayerCost?.nearEntries ?? 0) !== 5021) failures.push(`firstscreen-controlled: player-centered baseline near entries ${beforePlayerCost?.nearEntries} !== 5021`);
      if ((beforePlayerCost?.nearInstancedAttributeBytes ?? 0) !== 894400) failures.push(`firstscreen-controlled: baseline near capacity bytes ${beforePlayerCost?.nearInstancedAttributeBytes} !== 894400`);
    }
    const control = comparison.beforeAfterControl;
    if (after.id === "hardscape-paver-control" && control?.comparable && control.controlChangedPixelShare > 0.002) {
      failures.push(`${after.id}: paver control crop changed pixel share ${control.controlChangedPixelShare} > 0.002`);
    }
  }
  const regressions = comparisons.filter((comparison) => comparison.meanFrameMsDelta > 0.5 && comparison.p50FrameMsDelta > 0.25);
  const improvements = comparisons.filter((comparison) => comparison.meanFrameMsDelta < -0.25 || comparison.meanWebglRenderMsDelta < -0.1);
  const frameEvidence = regressions.length > 0
    ? `possible regression noise in ${regressions.map((comparison) => comparison.id).join(",")}; inspect raw samples`
    : improvements.length > 0
      ? `no regression; some improvement measured in ${improvements.map((comparison) => comparison.id).join(",")}, but independent shared-VM runs remain noise-sensitive`
      : "no regression; deltas are noise-dominated/no claimed win";
  return { comparisons, failures, frameEvidence };
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
let browser;
try {
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: VIEWPORT, reducedMotion: "reduce" });
  const analysisPage = await browser.newPage();
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: {
          qualityPreference: "high",
          season: "winter",
          timeOfDay: "sunset",
          sound: false,
          reducedMotion: true,
          firstPerson: false,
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

  const webglBackend = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
    if (!gl) return { available: false };
    const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      available: true,
      vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    };
  });

  await page.goto(proofUrl(url), { waitUntil: "domcontentloaded" });
  const enter = page.getByRole("button", { name: /enter the grounds/i }).first();
  await enter.waitFor({ state: "visible", timeout: 90000 });
  await page.waitForFunction(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    return Boolean(button && !button.disabled);
  }, undefined, { timeout: 90000 });
  await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
    if (!button) throw new Error("Enter the Grounds button unavailable");
    button.click();
  });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()) && !document.querySelector(".menu-veil"), undefined, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    const main = document.querySelector("main");
    if (main) [...main.children].forEach((child, index) => {
      if (index > 0 && child instanceof HTMLElement) child.style.display = "none";
    });
  });

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      await page.evaluate(({ delta }) => {
        const canvas = document.querySelector("canvas");
        if (!canvas) throw new Error("game canvas unavailable");
        const startX = 640;
        const startY = 400;
        canvas.dispatchEvent(new PointerEvent("pointerdown", {
          bubbles: true,
          pointerId: 77,
          pointerType: "mouse",
          button: 0,
          clientX: startX,
          clientY: startY,
        }));
        const steps = 8;
        for (let step = 1; step <= steps; step += 1) {
          globalThis.dispatchEvent(new PointerEvent("pointermove", {
            bubbles: true,
            pointerId: 77,
            pointerType: "mouse",
            clientX: startX,
            clientY: startY + (delta * step) / steps,
          }));
        }
        globalThis.dispatchEvent(new PointerEvent("pointerup", {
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
    if (!view.firstscreen) {
      const groundY = terrain.sampleHeight(view.x, view.z);
      const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
      await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
        window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      }, { x: view.x, z: view.z, yaw, groundY });
      await setPitch(view.pitch);
      await page.waitForTimeout(900);
    } else {
      await page.waitForTimeout(900);
    }
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const screenshotStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(analysisPage, screenshot);
    let stability = null;
    if (view.stabilityPair) {
      await page.waitForTimeout(520);
      const stabilityFilename = filename.replace(".png", "-stability-b.png");
      const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000 });
      stability = {
        firstFile: filename,
        secondFile: stabilityFilename,
        separationMs: 520,
        comparison: await compareScreenshots(analysisPage, screenshot, second),
      };
    }
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer?.() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      geometryOwner: window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null,
      npcProof: window.__UVA_PERF__?.getNpcProofState?.() ?? null,
    }));
    const renderer = await sampleRendererInfo(page);
    const frameCost = await measureFrameCost(page);
    const groundY = terrain.sampleHeight(view.x, view.z);
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const result = {
      id: view.id,
      note: view.note,
      file: filename,
      bytes: screenshotStats.size,
      axis: view.axis,
      x: view.x,
      z: view.z,
      groundY: round(groundY, 5),
      yaw: view.firstscreen ? view.yaw : yawToward(view.x, view.z, view.targetX, view.targetZ),
      pitch: view.pitch,
      targetX: view.targetX,
      targetZ: view.targetZ,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      quality: state.quality,
      proofCapture: state.proofCapture,
      camera: state.npcProof?.camera ?? null,
      geometryOwner: state.geometryOwner,
      renderer,
      frameCost,
      pixels,
      stability,
      visualFailures: [],
    };
    result.visualFailures = evaluateTurfVisualAcceptance(result);
    results.push(result);
  }

  const firstscreen = results.find((result) => result.id === "firstscreen-controlled");
  if (firstscreen?.player) {
    const poseError = Math.hypot(firstscreen.player.x - FIRSTSCREEN.x, firstscreen.player.z - FIRSTSCREEN.z);
    if (poseError > 0.05 || Math.abs(firstscreen.player.yaw - FIRSTSCREEN.yaw) > 0.002) {
      firstscreen.visualFailures.push(`firstscreen pose mismatch poseError=${poseError} yaw=${firstscreen.player.yaw}`);
    }
  }
  if (firstscreen?.camera?.position) {
    const cameraError = Math.hypot(
      firstscreen.camera.position.x - FIRSTSCREEN.cameraPosition[0],
      firstscreen.camera.position.y - FIRSTSCREEN.cameraPosition[1],
      firstscreen.camera.position.z - FIRSTSCREEN.cameraPosition[2],
    );
    firstscreen.cameraPoseErrorM = round(cameraError, 6);
    if (cameraError > 0.015) firstscreen.visualFailures.push(`firstscreen camera position error ${cameraError} > 0.015m`);
  }

  isolatedTurfCostByView = turfCostProbe(new Map(results
    .filter((result) => result.camera?.position)
    .map((result) => [result.id, { x: result.camera.position.x, z: result.camera.position.z }])));

  const baselineProof = baselineProofPath ? JSON.parse(await readFile(baselineProofPath, "utf8")) : null;
  const imageComparisons = [];
  if (baselineProof) {
    const baselineDir = path.dirname(path.resolve(baselineProofPath));
    const beforeById = new Map((baselineProof.views ?? []).map((view) => [view.id, view]));
    for (const view of views) {
      const after = results.find((result) => result.id === view.id);
      const before = beforeById.get(view.id);
      if (!after || !before) continue;
      const comparison = await compareBeforeAfterImages(
        analysisPage,
        path.join(baselineDir, before.file),
        path.join(outDir, after.file),
        view,
        outDir,
      );
      imageComparisons.push({ id: view.id, ...comparison });
    }
  }
  const baselineComparison = compareAgainstBaseline(results, baselineProof, imageComparisons);

  const summary = {
    schemaVersion: 4,
    lane: "r1turfsub1-near-carrier-removal",
    label,
    generatedAt: new Date().toISOString(),
    url,
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && baselineComparison.failures.length === 0 && results.every((result) => !result.collisionViolation && result.visualFailures.length === 0),
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      visualFailures: results.reduce((sum, result) => sum + result.visualFailures.length, 0),
      baselineFailures: baselineComparison.failures.length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
    },
    visualAcceptance: turfVisualAcceptance,
    baselineProofPath,
    baselineComparison,
    imageComparisons,
    webglBackend,
    isolatedTurfCostByView,
    playerCenteredIsolatedTurfCostByView,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-turf-surface-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, baselineFailures: baselineComparison.failures, frameEvidence: baselineComparison.frameEvidence, outDir }, null, 2)}\n`);
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  releaseProofLocks();
}
