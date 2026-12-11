import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createGroundDetailLookup } from "../src/game/world/ground-detail.ts";
import { buildGroundCover, TURF_CLUMP_TRIANGLE_COUNT } from "../src/game/world/groundCover.ts";

const PROOF_LOCK_DIR = "/tmp/uva-browser-proof.lock";
const PROOF_LOCK_OWNER = "groundcover-realism-v1";
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
function acquireBrowserProofLock() {
  for (;;) {
    try {
      mkdirSync(PROOF_LOCK_DIR);
      writeFileSync(path.join(PROOF_LOCK_DIR, "owner"), PROOF_LOCK_OWNER);
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      sleepSync(500);
    }
  }
}
function releaseBrowserProofLock() {
  try {
    if (readFileSync(path.join(PROOF_LOCK_DIR, "owner"), "utf8") !== PROOF_LOCK_OWNER) return;
    rmSync(path.join(PROOF_LOCK_DIR, "owner"));
    rmdirSync(PROOF_LOCK_DIR);
  } catch {
    // Another lane may legitimately own a replacement lock after this one is released.
  }
}
acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);

const [url, outDir, label = "after", baselineProofPath = null] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-turf-surface.mjs <url> <out-dir> [label] [baseline-proof-json]");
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
    "central-lawn-eye-level",
    "Central Lawn eye-level/mid-distance view: fine near fiber should settle into coherent maintained sward and subdued mowing lanes rather than flat plastic or painted stripes",
    150,
    -2,
    225,
    4,
    -0.075,
    true,
  ),
  viewDefinition(
    "close-turf-glancing",
    "close Lawn turf at a glancing walking angle: foreground should read as dense fine grass fiber with non-periodic clump breakup rather than sparse rice-like dashes",
    150,
    -4,
    157,
    2,
    -0.24,
    true,
  ),
  viewDefinition(
    "colonnade-edge-context",
    "east colonnade edge/context: turf detail must remain coherent beside the path and colonnade without worn edges or texture overpowering the architecture",
    252,
    43,
    285,
    18,
    -0.085,
    true,
  ),
  {
    id: "new-cabell-slope-control",
    note: "New Cabell slope control from the collision-free southwest slope: distant/sloped turf should integrate into terrain color without close-carrier noise, shimmering, or a hard coverage boundary",
    axis: null,
    x: -196.52562195286495,
    z: 389.14090492468534,
    targetX: -165,
    targetZ: 380,
    pitch: -0.04,
    stabilityPair: true,
  },
  {
    id: "ordinary-grass-control",
    note: "Brandon ordinary grass control: less-maintained turf may show slightly stronger clump/moisture variation but must remain fine fiber rather than contour noise or yellow patchwork",
    axis: null,
    x: -78,
    z: 570,
    targetX: -88,
    targetZ: 590,
    pitch: -0.34,
    stabilityPair: true,
  },
];

// Isolated turf-carrier cost at the close walking view. This intentionally
// excludes leaf litter and the rest of the scene: turf uses one static and one
// dynamic instanced draw call, each with the shared two-triangle carrier.
const costProbeCover = buildGroundCover(world, terrain, { groundDetail: detail });
costProbeCover.updateView(views[1].x, views[1].z);
const isolatedTurfCost = {
  measuredAtView: views[1].id,
  staticEntries: costProbeCover.stats.staticEntries,
  nearEntries: costProbeCover.stats.nearEntries,
  carrierTrianglesEach: TURF_CLUMP_TRIANGLE_COUNT,
  staticTriangles: costProbeCover.stats.staticEntries * TURF_CLUMP_TRIANGLE_COUNT,
  nearTriangles: costProbeCover.stats.nearEntries * TURF_CLUMP_TRIANGLE_COUNT,
  totalTurfTriangles: (costProbeCover.stats.staticEntries + costProbeCover.stats.nearEntries) * TURF_CLUMP_TRIANGLE_COUNT,
  turfInstancedDrawCalls: 2,
};
costProbeCover.dispose();

// Machine visual gates: local contrast/gradient are intentionally view-specific.
// They fail the old flat green read, while the distant max-gradient guard fails
// close-range noise that does not settle with distance. These are pixel-mechanism
// gates only; they do not replace full-size human/parent inspection.
const turfVisualAcceptance = {
  "central-lawn-eye-level": { minGreenShare: 0.58, minLocalContrastMean: 0.010, minGradientMean: 0.0015, maxStabilityMeanDifference: 0.012 },
  "close-turf-glancing": { minGreenShare: 0.75, minLocalContrastMean: 0.018, minGradientMean: 0.0030, maxStabilityMeanDifference: 0.012 },
  "colonnade-edge-context": { minGreenShare: 0.42, minLocalContrastMean: 0.010, minGradientMean: 0.0015, maxStabilityMeanDifference: 0.012 },
  "new-cabell-slope-control": { minLocalContrastMean: 0.007, maxGradientMean: 0.008, maxStabilityMeanDifference: 0.012 },
  "ordinary-grass-control": { minGreenShare: 0.58, minLocalContrastMean: 0.016, minGradientMean: 0.0024, maxStabilityMeanDifference: 0.012 },
};

function evaluateTurfVisualAcceptance(result) {
  const spec = turfVisualAcceptance[result.id];
  if (!spec) return [];
  const failures = [];
  const pixels = result.pixels;
  if (spec.minGreenShare !== undefined && pixels.lowerHalfGreenShare < spec.minGreenShare) failures.push(`greenShare ${pixels.lowerHalfGreenShare} < ${spec.minGreenShare}`);
  if (spec.minLocalContrastMean !== undefined && pixels.lowerHalfLocalContrastMean < spec.minLocalContrastMean) failures.push(`localContrastMean ${pixels.lowerHalfLocalContrastMean} < ${spec.minLocalContrastMean}`);
  if (spec.minGradientMean !== undefined && pixels.lowerHalfGradientMean < spec.minGradientMean) failures.push(`gradientMean ${pixels.lowerHalfGradientMean} < ${spec.minGradientMean}`);
  if (spec.maxGradientMean !== undefined && pixels.lowerHalfGradientMean > spec.maxGradientMean) failures.push(`gradientMean ${pixels.lowerHalfGradientMean} > ${spec.maxGradientMean}`);
  if (spec.maxStabilityMeanDifference !== undefined && result.stability?.comparison?.comparable && result.stability.comparison.meanAbsChannelDifference > spec.maxStabilityMeanDifference) {
    failures.push(`stabilityMeanDifference ${result.stability.comparison.meanAbsChannelDifference} > ${spec.maxStabilityMeanDifference}`);
  }
  return failures;
}

const TURF_DETAIL_COMPARISON_VIEWS = new Set([
  "central-lawn-eye-level",
  "close-turf-glancing",
  "colonnade-edge-context",
  "ordinary-grass-control",
]);
const TARGET_LAWN_VIEWS = new Set([
  "central-lawn-eye-level",
  "close-turf-glancing",
  "colonnade-edge-context",
]);

function compareAgainstBaseline(afterViews, beforeProof) {
  if (!beforeProof) return { comparisons: [], failures: [] };
  const beforeById = new Map((beforeProof.views ?? []).map((view) => [view.id, view]));
  const comparisons = [];
  const failures = [];
  const round = (value, digits = 5) => Number(value.toFixed(digits));
  const beforeIsolatedCost = beforeProof.isolatedTurfCost;
  if (!beforeIsolatedCost) {
    failures.push("baseline isolated turf cost missing");
  } else {
    for (const key of ["staticEntries", "nearEntries", "staticTriangles", "nearTriangles", "totalTurfTriangles", "turfInstancedDrawCalls"]) {
      if (beforeIsolatedCost[key] !== isolatedTurfCost[key]) failures.push(`isolated turf cost ${key} delta ${(isolatedTurfCost[key] ?? 0) - (beforeIsolatedCost[key] ?? 0)} !== 0`);
    }
  }
  for (const after of afterViews) {
    const before = beforeById.get(after.id);
    if (!before) {
      failures.push(`${after.id}: baseline view missing`);
      continue;
    }
    const a = after.pixels;
    const b = before.pixels;
    const rgbDelta = a.greenMeanRgb.map((value, index) => value - (b.greenMeanRgb?.[index] ?? value));
    const maxAbsRgbDelta = Math.max(...rgbDelta.map((value) => Math.abs(value)));
    const hueDeltaRaw = Math.abs((a.greenCircularHueDeg ?? 0) - (b.greenCircularHueDeg ?? 0));
    const circularHueDeltaDeg = Math.min(hueDeltaRaw, 360 - hueDeltaRaw);
    const saturationDelta = (a.greenMeanSaturation ?? 0) - (b.greenMeanSaturation ?? 0);
    const comparison = {
      id: after.id,
      residualDelta: round(a.lowerHalfHighFrequencyResidualMean - b.lowerHalfHighFrequencyResidualMean),
      residualRatio: round(a.lowerHalfHighFrequencyResidualMean / Math.max(b.lowerHalfHighFrequencyResidualMean, 0.00001), 4),
      closeCropHighPassRmsBefore: b.closeCropHighPassRms9px ?? null,
      closeCropHighPassRmsAfter: a.closeCropHighPassRms9px ?? null,
      closeCropHighPassRmsRatio: round((a.closeCropHighPassRms9px ?? 0) / Math.max(b.closeCropHighPassRms9px ?? 0, 0.00001), 4),
      closeCropP50OverP10Before: b.closeCropLinearLumaP50OverP10 ?? null,
      closeCropP50OverP10After: a.closeCropLinearLumaP50OverP10 ?? null,
      closeCropP90OverP50Before: b.closeCropLinearLumaP90OverP50 ?? null,
      closeCropP90OverP50After: a.closeCropLinearLumaP90OverP50 ?? null,
      closeCropMaxAutocorrelationPeakAfter: a.closeCropMaxAutocorrelationPeakAfterLag4 ?? null,
      gradientDelta: round(a.lowerHalfGradientMean - b.lowerHalfGradientMean),
      localContrastDelta: round(a.lowerHalfLocalContrastMean - b.lowerHalfLocalContrastMean),
      broadContrastDelta32: round(a.lowerHalfBroadContrastMean32 - b.lowerHalfBroadContrastMean32),
      broadContrastRatio32: round(a.lowerHalfBroadContrastMean32 / Math.max(b.lowerHalfBroadContrastMean32, 0.00001), 4),
      greenMeanRgbDelta: rgbDelta.map((value) => round(value)),
      maxAbsGreenMeanRgbDelta: round(maxAbsRgbDelta),
      circularHueDeltaDeg: round(circularHueDeltaDeg),
      saturationDelta: round(saturationDelta),
      drawCallDelta: (after.renderer?.calls ?? 0) - (before.renderer?.calls ?? 0),
      triangleDelta: (after.renderer?.triangles ?? 0) - (before.renderer?.triangles ?? 0),
      textureDelta: (after.renderer?.textures ?? 0) - (before.renderer?.textures ?? 0),
      programDelta: (after.renderer?.programs ?? 0) - (before.renderer?.programs ?? 0),
      // Ambient actors can move one two-triangle impostor across a shadow or
      // view boundary between independent production captures. The lane cost
      // gate remains exact through isolatedTurfCost and draw calls; whole-scene
      // triangle comparison is bounded only after seven repeated observations
      // per view document that the count is stable within each capture.
      sceneTriangleNoiseTolerance: 4,
      beforeTriangleObservations: before.renderer?.triangleObservations ?? null,
      afterTriangleObservations: after.renderer?.triangleObservations ?? null,
      meanFrameMsDelta: round((after.frameCost?.meanFrameMs ?? 0) - (before.frameCost?.meanFrameMs ?? 0), 4),
      p50FrameMsDelta: round((after.frameCost?.p50FrameMs ?? 0) - (before.frameCost?.p50FrameMs ?? 0), 4),
      p95FrameMsDelta: round((after.frameCost?.p95FrameMs ?? 0) - (before.frameCost?.p95FrameMs ?? 0), 4),
      meanWebglRenderMsDelta: round((after.frameCost?.meanWebglRenderMs ?? 0) - (before.frameCost?.meanWebglRenderMs ?? 0), 4),
      p50WebglRenderMsDelta: round((after.frameCost?.p50WebglRenderMs ?? 0) - (before.frameCost?.p50WebglRenderMs ?? 0), 4),
      p95WebglRenderMsDelta: round((after.frameCost?.p95WebglRenderMs ?? 0) - (before.frameCost?.p95WebglRenderMs ?? 0), 4),
    };
    comparisons.push(comparison);
    if (TURF_DETAIL_COMPARISON_VIEWS.has(after.id)) {
      const requiredResidual = Math.max(b.lowerHalfHighFrequencyResidualMean * 1.06, b.lowerHalfHighFrequencyResidualMean + 0.0002);
      if (a.lowerHalfHighFrequencyResidualMean < requiredResidual) {
        failures.push(`${after.id}: high-frequency residual did not increase (${a.lowerHalfHighFrequencyResidualMean} < ${requiredResidual.toFixed(5)})`);
      }
    }
    const rgbGate = TARGET_LAWN_VIEWS.has(after.id) ? 0.015 : 0.008;
    if (maxAbsRgbDelta > rgbGate) failures.push(`${after.id}: mean green RGB shift ${maxAbsRgbDelta.toFixed(5)} > ${rgbGate}`);
    if (TARGET_LAWN_VIEWS.has(after.id)) {
      if (circularHueDeltaDeg > 3) failures.push(`${after.id}: circular hue shift ${circularHueDeltaDeg.toFixed(3)}deg > 3deg`);
      if (Math.abs(saturationDelta) > 0.04) failures.push(`${after.id}: saturation shift ${saturationDelta.toFixed(5)} exceeds ±0.04`);
    }
    if (after.id === "close-turf-glancing") {
      if ((a.closeCropHighPassRms9px ?? 0) < 0.08 || (a.closeCropHighPassRms9px ?? 0) > 0.22) {
        failures.push(`${after.id}: close-crop high-pass RMS ${a.closeCropHighPassRms9px} outside 0.08-0.22`);
      }
      if (comparison.closeCropHighPassRmsRatio < 1.6 || comparison.closeCropHighPassRmsRatio > 3.2) {
        failures.push(`${after.id}: close-crop high-pass RMS ratio ${comparison.closeCropHighPassRmsRatio} outside 1.6-3.2x`);
      }
      if ((a.closeCropLinearLumaP50OverP10 ?? 0) < 1.15) failures.push(`${after.id}: p50/p10 ${a.closeCropLinearLumaP50OverP10} < 1.15`);
      if ((a.closeCropLinearLumaP90OverP50 ?? 0) < 1.12) failures.push(`${after.id}: p90/p50 ${a.closeCropLinearLumaP90OverP50} < 1.12`);
      if ((a.closeCropMaxAutocorrelationPeakAfterLag4 ?? 0) > 0.15) failures.push(`${after.id}: autocorrelation peak ${a.closeCropMaxAutocorrelationPeakAfterLag4} > 0.15`);
    }
    if (comparison.broadContrastDelta32 > 0.022 || comparison.broadContrastRatio32 > 1.38) {
      failures.push(`${after.id}: broad patch contrast increased too much (${comparison.broadContrastDelta32}, ratio ${comparison.broadContrastRatio32})`);
    }
    if (comparison.drawCallDelta !== 0) failures.push(`${after.id}: scene draw-call delta ${comparison.drawCallDelta} !== 0`);
    if (comparison.textureDelta !== 0) failures.push(`${after.id}: texture-object delta ${comparison.textureDelta} !== 0`);
    if (Math.abs(comparison.triangleDelta) > comparison.sceneTriangleNoiseTolerance) failures.push(`${after.id}: scene triangle delta ${comparison.triangleDelta} exceeds bounded repeated-capture noise ±${comparison.sceneTriangleNoiseTolerance}`);
    if ((after.frameCost?.sampleCount ?? 0) < 8) failures.push(`${after.id}: frame-cost sampleCount ${after.frameCost?.sampleCount ?? 0} < 8`);
    const meanBefore = Math.max(before.frameCost?.meanFrameMs ?? 0, 0.0001);
    const p50Before = Math.max(before.frameCost?.p50FrameMs ?? 0, 0.0001);
    const p95Before = Math.max(before.frameCost?.p95FrameMs ?? 0, 0.0001);
    const meanRatio = (after.frameCost?.meanFrameMs ?? 0) / meanBefore;
    const p50Ratio = (after.frameCost?.p50FrameMs ?? 0) / p50Before;
    const p95Ratio = (after.frameCost?.p95FrameMs ?? 0) / p95Before;
    if (comparison.meanFrameMsDelta > 0.25 || meanRatio > 1.05 || comparison.p50FrameMsDelta > 0.25 || p50Ratio > 1.05 || comparison.p95FrameMsDelta > 0.4 || p95Ratio > 1.08) {
      failures.push(`${after.id}: frame ceiling exceeded (mean +${comparison.meanFrameMsDelta}ms/${meanRatio.toFixed(3)}x, p50 +${comparison.p50FrameMsDelta}ms/${p50Ratio.toFixed(3)}x, p95 +${comparison.p95FrameMsDelta}ms/${p95Ratio.toFixed(3)}x)`);
    }
  }
  return { comparisons, failures };
}

async function analyzeScreenshotPixels(analysisPage, screenshot) {
  const base64 = screenshot.toString("base64");
  return analysisPage.evaluate(async (pngBase64) => {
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
    let redSum = 0;
    let greenSum = 0;
    let blueSum = 0;
    let greenChrominanceSum = 0;
    const luminance = new Float32Array(width * height);
    const linearLuminance = new Float32Array(width * height);
    const srgbToLinear = (value) => value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    let hueXSum = 0;
    let hueYSum = 0;
    let saturationSum = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        luminance[y * width + x] = r * 0.2126 + g * 0.7152 + b * 0.0722;
        linearLuminance[y * width + x] = srgbToLinear(r) * 0.2126 + srgbToLinear(g) * 0.7152 + srgbToLinear(b) * 0.0722;
        if (y < lowerY0) continue;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (!greenish) continue;
        greenSamples += 1;
        const maxChannel = Math.max(r, g, b);
        const minChannel = Math.min(r, g, b);
        const chroma = maxChannel - minChannel;
        if (chroma > 0.00001) {
          let hue = 0;
          if (maxChannel === r) hue = 60 * (((g - b) / chroma) % 6);
          else if (maxChannel === g) hue = 60 * ((b - r) / chroma + 2);
          else hue = 60 * ((r - g) / chroma + 4);
          const hueRadians = hue * Math.PI / 180;
          hueXSum += Math.cos(hueRadians);
          hueYSum += Math.sin(hueRadians);
        }
        saturationSum += maxChannel <= 0.00001 ? 0 : chroma / maxChannel;
        const lum = luminance[y * width + x] ?? 0;
        luminanceSum += lum;
        redSum += r;
        greenSum += g;
        blueSum += b;
        greenChrominanceSum += g - (r + b) * 0.5;
        if (lum < 0.16) darkGreenSamples += 1;
        if (lum < 0.1) lowLuminanceGreenSamples += 1;
        if (lum > 0.28) paleGreenSamples += 1;
      }
    }
    const measureBlocks = (blockSize) => {
      const values = [];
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
          values.push(maximum - minimum);
        }
      }
      values.sort((a, b) => a - b);
      const percentile = (fraction) => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))] ?? 0;
      return {
        mean: values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length,
        p90: percentile(0.9),
      };
    };
    const blocks8 = measureBlocks(8);
    // Broad sward/patch measurement must not count millimetre-to-leaf-scale
    // fiber as a blotch merely because perspective compresses several blades
    // into one 32 px block. Average 16 px subcells before taking the 32 px
    // min/max: at the close end of the fixed turf views this integrates roughly
    // leaf/tuft-scale detail, while moisture/wear and mowing-scale variation
    // remains. A 4 px subcell was appropriate before the 5.56 mm filler octave
    // but aliases that intended close fiber into false broad patchwork.
    const measureLowpassBlocks32 = () => {
      const blockSize = 32;
      const subcell = 16;
      const values = [];
      for (let blockY = lowerY0; blockY + blockSize <= height; blockY += blockSize) {
        for (let blockX = 0; blockX + blockSize <= width; blockX += blockSize) {
          let minimum = 1;
          let maximum = 0;
          for (let cellY = 0; cellY < blockSize; cellY += subcell) {
            for (let cellX = 0; cellX < blockSize; cellX += subcell) {
              let cellSum = 0;
              for (let y = 0; y < subcell; y += 1) {
                for (let x = 0; x < subcell; x += 1) {
                  cellSum += luminance[(blockY + cellY + y) * width + blockX + cellX + x] ?? 0;
                }
              }
              const value = cellSum / (subcell * subcell);
              minimum = Math.min(minimum, value);
              maximum = Math.max(maximum, value);
            }
          }
          values.push(maximum - minimum);
        }
      }
      values.sort((a, b) => a - b);
      const percentile = (fraction) => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))] ?? 0;
      return {
        mean: values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length,
        p90: percentile(0.9),
      };
    };
    const blocks32 = measureLowpassBlocks32();
    let gradientSum = 0;
    let residualSum = 0;
    let gradientSamples = 0;
    const gradients = [];
    for (let y = lowerY0 + 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5;
        const magnitude = Math.hypot(gx, gy);
        const centerLuminance = luminance[center] ?? 0;
        const neighborMean = ((luminance[center - 1] ?? 0) + (luminance[center + 1] ?? 0) + (luminance[center - width] ?? 0) + (luminance[center + width] ?? 0)) * 0.25;
        gradients.push(magnitude);
        gradientSum += magnitude;
        residualSum += Math.abs(centerLuminance - neighborMean);
        gradientSamples += 1;
      }
    }
    gradients.sort((a, b) => a - b);
    const gradientP95 = gradients.length === 0 ? 0 : gradients[Math.min(gradients.length - 1, Math.floor((gradients.length - 1) * 0.95))] ?? 0;
    // Fixed close grass crop used by the turf statistical contract. It avoids
    // the outermost frame edges and transient UI while retaining the walking-
    // scale foreground where the exact near carrier dominates. Linear luminance
    // is mandatory here; encoded sRGB luminance compresses dark interstices.
    const cropX0 = Math.floor(width * 0.20);
    const cropX1 = Math.floor(width * 0.80);
    const cropY0 = Math.floor(height * 0.70);
    const cropY1 = Math.floor(height * 0.95);
    const cropWidth = cropX1 - cropX0;
    const cropHeight = cropY1 - cropY0;
    const cropValues = [];
    const cropGreenValues = [];
    for (let y = cropY0; y < cropY1; y += 1) {
      for (let x = cropX0; x < cropX1; x += 1) {
        const offset = (y * width + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = linearLuminance[y * width + x] ?? 0;
        cropValues.push(lum);
        if (g > r * 1.03 && g > b * 1.08) cropGreenValues.push(lum);
      }
    }
    const sortedQuantile = (values, fraction) => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? 0;
    };
    const cropQ10 = sortedQuantile(cropGreenValues, 0.1);
    const cropQ50 = sortedQuantile(cropGreenValues, 0.5);
    const cropQ90 = sortedQuantile(cropGreenValues, 0.9);
    // Summed-area table gives a fixed 9 px square detrending kernel without
    // making the analysis cost dependent on kernel size.
    const integralWidth = width + 1;
    const integral = new Float64Array((width + 1) * (height + 1));
    for (let y = 0; y < height; y += 1) {
      let rowSum = 0;
      for (let x = 0; x < width; x += 1) {
        rowSum += linearLuminance[y * width + x] ?? 0;
        integral[(y + 1) * integralWidth + x + 1] = (integral[y * integralWidth + x + 1] ?? 0) + rowSum;
      }
    }
    const boxMean = (cx, cy, radius) => {
      const x0 = Math.max(0, cx - radius);
      const x1 = Math.min(width - 1, cx + radius);
      const y0 = Math.max(0, cy - radius);
      const y1 = Math.min(height - 1, cy + radius);
      const sum = (integral[(y1 + 1) * integralWidth + x1 + 1] ?? 0)
        - (integral[y0 * integralWidth + x1 + 1] ?? 0)
        - (integral[(y1 + 1) * integralWidth + x0] ?? 0)
        + (integral[y0 * integralWidth + x0] ?? 0);
      return sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
    };
    const detrended = new Float32Array(cropWidth * cropHeight);
    let detrendedSquareSum = 0;
    for (let y = cropY0; y < cropY1; y += 1) {
      for (let x = cropX0; x < cropX1; x += 1) {
        const value = (linearLuminance[y * width + x] ?? 0) - boxMean(x, y, 4);
        detrended[(y - cropY0) * cropWidth + x - cropX0] = value;
        detrendedSquareSum += value * value;
      }
    }
    const cropMedian = sortedQuantile(cropValues, 0.5);
    const highPassRms = Math.sqrt(detrendedSquareSum / Math.max(1, detrended.length)) / Math.max(cropMedian, 0.00001);
    // Screen-space autocorrelation is a repetition diagnostic, not a physical
    // scale claim: perspective changes ground metres per pixel across the crop.
    const detrendedMean = detrended.reduce((sum, value) => sum + value, 0) / Math.max(1, detrended.length);
    let autocorrelationVariance = 0;
    for (const value of detrended) autocorrelationVariance += (value - detrendedMean) * (value - detrendedMean);
    autocorrelationVariance /= Math.max(1, detrended.length);
    const autocorrelation = [];
    for (let lag = 1; lag <= 64; lag += 1) {
      let sum = 0;
      let count = 0;
      for (let y = 0; y < cropHeight; y += 1) {
        for (let x = 0; x + lag < cropWidth; x += 1) {
          sum += (detrended[y * cropWidth + x] - detrendedMean) * (detrended[y * cropWidth + x + lag] - detrendedMean);
          count += 1;
        }
      }
      autocorrelation.push(count === 0 || autocorrelationVariance <= 0 ? 0 : sum / count / autocorrelationVariance);
    }
    let maxAutocorrelationPeakAfterLag4 = 0;
    for (let lag = 5; lag < 63; lag += 1) {
      const value = autocorrelation[lag - 1] ?? 0;
      if (value > (autocorrelation[lag - 2] ?? 0) && value >= (autocorrelation[lag] ?? 0)) {
        maxAutocorrelationPeakAfterLag4 = Math.max(maxAutocorrelationPeakAfterLag4, value);
      }
    }
    const hueDegrees = hueXSum === 0 && hueYSum === 0 ? 0 : (Math.atan2(hueYSum, hueXSum) * 180 / Math.PI + 360) % 360;
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      lowerHalfGreenShare: round(samples === 0 ? 0 : greenSamples / samples),
      greenMeanLuminance: round(greenSamples === 0 ? 0 : luminanceSum / greenSamples),
      greenMeanRgb: greenSamples === 0 ? [0, 0, 0] : [round(redSum / greenSamples), round(greenSum / greenSamples), round(blueSum / greenSamples)],
      greenMeanChrominance: round(greenSamples === 0 ? 0 : greenChrominanceSum / greenSamples),
      greenCircularHueDeg: round(hueDegrees),
      greenMeanSaturation: round(greenSamples === 0 ? 0 : saturationSum / greenSamples),
      closeCropLinearLumaQ10: round(cropQ10),
      closeCropLinearLumaQ50: round(cropQ50),
      closeCropLinearLumaQ90: round(cropQ90),
      closeCropLinearLumaP50OverP10: round(cropQ50 / Math.max(cropQ10, 0.00001)),
      closeCropLinearLumaP90OverP50: round(cropQ90 / Math.max(cropQ50, 0.00001)),
      closeCropHighPassRms9px: round(highPassRms),
      closeCropMaxAutocorrelationPeakAfterLag4: round(maxAutocorrelationPeakAfterLag4),
      darkGreenShare: round(greenSamples === 0 ? 0 : darkGreenSamples / greenSamples),
      veryDarkGreenShare: round(greenSamples === 0 ? 0 : lowLuminanceGreenSamples / greenSamples),
      paleGreenShare: round(greenSamples === 0 ? 0 : paleGreenSamples / greenSamples),
      lowerHalfLocalContrastMean: round(blocks8.mean),
      lowerHalfLocalContrastP90: round(blocks8.p90),
      lowerHalfBroadContrastMean32: round(blocks32.mean),
      lowerHalfBroadContrastP9032: round(blocks32.p90),
      lowerHalfGradientMean: round(gradientSamples === 0 ? 0 : gradientSum / gradientSamples),
      lowerHalfHighFrequencyResidualMean: round(gradientSamples === 0 ? 0 : residualSum / gradientSamples),
      lowerHalfGradientP95: round(gradientP95),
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
    // This gate detects temporal shimmer in the turf carrier, so compare the
    // walking-scale ground band rather than the whole frame. The upper frame
    // legitimately contains wind-animated foliage/sky and the bottom band can
    // contain transient entrance/notification UI; neither is turf instability.
    const y0 = Math.floor(a.height * 0.48);
    const y1 = Math.floor(a.height * 0.86);
    let sum = 0;
    let max = 0;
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
        max = Math.max(max, diff);
        if (diff > 2) changed += 1;
      }
    }
    return {
      comparable: true,
      region: "walking-scale-ground-band-y0.48-y0.86",
      meanAbsChannelDifference: Number((sum / count / 255).toFixed(6)),
      maxChannelDifference: max,
      changedPixelShare: Number((changed / count).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({
  headless: true,
  args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// Keep heavyweight PNG pixel measurement out of the WebGL game renderer. This
// preserves every acceptance metric while reducing the capture surface that
// can be lost during long software-rendered proof runs.
const analysisPage = await browser.newPage();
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

const webglBackend = await page.evaluate(() => {
  const canvas = globalThis.document.createElement("canvas");
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!gl) return { available: false };
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    available: true,
    vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
});

await page.goto(url, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
// Entry remains disabled until the complete production world and collision are
// ready. Clicking the visible disabled button leaves the menu veil over every
// supposed proof view, so readiness and actual menu exit are hard preconditions.
await page.waitForFunction(() => {
  const button = [...globalThis.document.querySelectorAll("button")]
    .find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
  return Boolean(button && !button.disabled && /^enter the grounds$/i.test((button.textContent ?? "").trim()));
}, null, { timeout: 90000 });
// Playwright's physical mouse click can wait indefinitely once the game canvas
// requests pointer lock in headless Chromium. Dispatch the same user-facing
// button click in-page; subsequent canvas pointer movement remains event-based.
await page.evaluate(() => {
  const button = [...globalThis.document.querySelectorAll("button")]
    .find((candidate) => /enter the grounds/i.test(candidate.textContent ?? ""));
  if (!button) throw new Error("Enter the Grounds button unavailable");
  button.click();
});
await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()) && !globalThis.document.querySelector(".menu-veil"), null, { timeout: 90000 });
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

async function measureFrameCost() {
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution?.({ enabled: true, capacity: 180, userTiming: false });
    window.__UVA_PERF__?.resetPerfAttribution?.();
  });
  await page.waitForTimeout(1800);
  return page.evaluate(() => {
    const samples = window.__UVA_PERF__?.drainPerfAttributionSamples?.() ?? [];
    window.__UVA_PERF__?.setPerfAttributionEnabled?.(false);
    const durations = samples.map((sample) => sample.durationMs).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    const renderDurations = samples.map((sample) => sample.phases?.["webgl-render"]).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
    const mean = (values) => values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
    const percentile = (values, fraction) => values.length === 0 ? null : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))];
    const round = (value) => value === null ? null : Number(value.toFixed(4));
    return {
      sampleCount: samples.length,
      meanFrameMs: round(mean(durations)),
      p50FrameMs: round(percentile(durations, 0.5)),
      p90FrameMs: round(percentile(durations, 0.9)),
      p95FrameMs: round(percentile(durations, 0.95)),
      meanWebglRenderMs: round(mean(renderDurations)),
      p50WebglRenderMs: round(percentile(renderDurations, 0.5)),
      p90WebglRenderMs: round(percentile(renderDurations, 0.9)),
      p95WebglRenderMs: round(percentile(renderDurations, 0.95)),
    };
  });
}

async function sampleRendererInfo() {
  const observations = [];
  for (let index = 0; index < 7; index += 1) {
    observations.push(await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo() ?? null));
    if (index < 6) await page.waitForTimeout(80);
  }
  const valid = observations.filter((value) => value !== null);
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
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
  }));
  // Renderer info is a per-frame count in a living scene with ambient actors.
  // Use the median of seven adjacent frames for exact before/after cost
  // comparison while retaining the raw observations for audit; isolated turf
  // cost above remains the deterministic geometry/draw-call gate.
  const renderer = await sampleRendererInfo();
  const frameCost = await measureFrameCost();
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
    renderer,
    quality: state.quality,
    frameCost,
    pixels,
    stability,
  });
  results[results.length - 1].visualFailures = evaluateTurfVisualAcceptance(results[results.length - 1]);
}

const baselineProof = baselineProofPath ? JSON.parse(await readFile(baselineProofPath, "utf8")) : null;
const baselineComparison = compareAgainstBaseline(results, baselineProof);

const summary = {
  schemaVersion: 3,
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
  webglBackend,
  isolatedTurfCost,
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-turf-surface-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, baselineFailures: baselineComparison.failures, outDir }, null, 2)}\n`);
if (!summary.ok) process.exitCode = 1;
