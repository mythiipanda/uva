import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { buildTerrain } from "../src/game/world/terrain.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { brickPaverLatticeForWidth } from "../src/game/world/ribbons.ts";
import { MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS } from "../src/game/world/hardscape.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "r1path1-central-unit-paver-photo-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const args = process.argv.slice(2);

function round(value, digits = 5) {
  return Number((value ?? 0).toFixed(digits));
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function percentile(values, fraction) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))] ?? null;
}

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
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(750);
    }
  }
}

async function acquireHeavyValidationLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(HEAVY_LOCK_DIR);
      writeFileSync(path.join(HEAVY_LOCK_DIR, "owner"), `${LANE_ID}-proof\n`, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(HEAVY_LOCK_DIR, "owner")) ? readFileSync(path.join(HEAVY_LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for heavy validation lock owned by ${owner}`);
      }
      await sleep(750);
    }
  }
}

function releaseHeavyValidationLock() {
  const ownerPath = path.join(HEAVY_LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== `${LANE_ID}-proof`) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(HEAVY_LOCK_DIR);
  } catch {
    // A replacement owner may legitimately appear after this owner releases.
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(LOCK_DIR);
  } catch {
    // A replacement owner may legitimately appear after this owner releases.
  }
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
  const nx = dz;
  const nz = -dx;
  return {
    x: a[0] + (b[0] - a[0]) * t + nx * lateralOffset,
    z: a[1] + (b[1] - a[1]) * t + nz * lateralOffset,
    station,
    length,
    dx,
    dz,
    nx,
    nz,
  };
}

function lineView(world, id, note, lineId, playerFraction, playerOffset, targetFraction, targetOffset, pitch, role, crop) {
  const player = lineFrameAt(world, lineId, playerFraction, playerOffset);
  const target = lineFrameAt(world, lineId, targetFraction, targetOffset);
  return {
    id,
    note,
    role,
    line: { lineId, playerFraction, playerOffset, targetFraction, targetOffset },
    ...player,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    crop,
  };
}

function exactView(id, note, x, z, targetX, targetZ, pitch, role, crop) {
  return { id, note, x, z, targetX, targetZ, pitch, role, crop };
}

function linePointAtStation(line, station, lateralOffset = 0) {
  const cumulative = [0];
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    const a = line.points[index];
    const b = line.points[index + 1];
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cumulative.push(length);
  }
  const clamped = Math.max(0, Math.min(length, station));
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1] < clamped) index += 1;
  const a = line.points[index];
  const b = line.points[index + 1];
  const segmentLength = Math.max(1e-7, cumulative[index + 1] - cumulative[index]);
  const t = (clamped - cumulative[index]) / segmentLength;
  const dx = (b[0] - a[0]) / segmentLength;
  const dz = (b[1] - a[1]) / segmentLength;
  const nx = dz;
  const nz = -dx;
  return {
    x: a[0] + (b[0] - a[0]) * t + nx * lateralOffset,
    z: a[1] + (b[1] - a[1]) * t + nz * lateralOffset,
    station: clamped,
    length,
  };
}

function fract(value) {
  return value - Math.floor(value);
}

// Twin of the shader's uvaHash12 for probe selection only. The rendered pixel
// measurements below are the evidence; this hash simply chooses adjacent cells
// whose theoretical tones are not accidentally near-degenerate.
function uvaHash12Js(x, y) {
  let p3x = fract(x * 0.1031);
  let p3y = fract(y * 0.1031);
  let p3z = fract(x * 0.1031);
  const dot = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += dot;
  p3y += dot;
  p3z += dot;
  return fract((p3x + p3y) * p3z);
}

function chooseCentralPaverCellProbe(world, lineId, targetFraction) {
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) return null;
  const lattice = brickPaverLatticeForWidth(line.width);
  if (!lattice) return null;
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    length += Math.hypot(line.points[index + 1][0] - line.points[index][0], line.points[index + 1][1] - line.points[index][1]);
  }
  if (!(length > lattice.brickLength * 3)) return null;
  const rowIndex = Math.floor(lattice.rowCount / 2);
  const lateral = -lattice.fieldHalf + lattice.rowWidth * (rowIndex + 0.5);
  const stagger = rowIndex % 2 === 0 ? 0 : lattice.brickLength * 0.5;
  const targetStation = targetFraction * length;
  const targetBoundary = Math.round((targetStation + stagger) / lattice.brickLength);
  let best = null;
  for (let offset = -3; offset <= 3; offset += 1) {
    const boundaryIndex = targetBoundary + offset;
    const boundaryStation = boundaryIndex * lattice.brickLength - stagger;
    const beforeStation = boundaryStation - lattice.brickLength * 0.5;
    const afterStation = boundaryStation + lattice.brickLength * 0.5;
    if (beforeStation < 0.7 || afterStation > length - 0.7) continue;
    const beforeUnit = boundaryIndex - 1;
    const afterUnit = boundaryIndex;
    const beforeSeed = uvaHash12Js(beforeUnit * 1.618034 + 6.7, rowIndex * 1.618034 + 12.1);
    const afterSeed = uvaHash12Js(afterUnit * 1.618034 + 6.7, rowIndex * 1.618034 + 12.1);
    const separation = Math.abs(afterSeed - beforeSeed);
    if (!best || separation > best.theoreticalToneSeparation) {
      best = {
        boundaryIndex,
        boundaryStation,
        beforeStation,
        afterStation,
        beforeUnit,
        afterUnit,
        rowIndex,
        lateral,
        beforeSeed,
        afterSeed,
        theoreticalToneSeparation: separation,
      };
    }
  }
  if (!best) return null;
  const before = linePointAtStation(line, best.beforeStation, lateral);
  const after = linePointAtStation(line, best.afterStation, lateral);
  return { ...best, before, after, lineId, rowWidth: lattice.rowWidth, brickLength: lattice.brickLength };
}

function projectProofPoint(point, view, groundY, terrainSampler) {
  const width = 1280;
  const height = 800;
  const camera = new THREE.PerspectiveCamera(55, width / height, 0.1, 900);
  camera.rotation.order = "YXZ";
  camera.position.set(view.x, groundY + 1.55, view.z);
  camera.rotation.set(view.pitch, view.yaw, 0);
  camera.updateMatrixWorld(true);
  const surfaceY = (terrainSampler?.sampleHeight(point.x, point.z) ?? groundY) + 0.078;
  const projected = new THREE.Vector3(point.x, surfaceY, point.z).project(camera);
  return {
    x: (projected.x + 1) * 0.5 * width,
    y: (1 - projected.y) * 0.5 * height,
    behind: projected.z < -1 || projected.z > 1,
    ndcZ: projected.z,
  };
}

function centralUnitOwnershipProbePlan(world, terrainSampler, proofView, cameraView, groundY, crop) {
  const lineId = proofView?.line?.lineId;
  const line = lineId ? world.lines.find((candidate) => candidate.id === lineId) : null;
  const lattice = line ? brickPaverLatticeForWidth(line.width) : null;
  if (!line || !lattice || !MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS.includes(lineId)) return null;
  let length = 0;
  for (let index = 0; index < line.points.length - 1; index += 1) {
    length += Math.hypot(line.points[index + 1][0] - line.points[index][0], line.points[index + 1][1] - line.points[index][1]);
  }
  const playerStation = (proofView.line.playerFraction ?? 0) * length;
  const direction = (proofView.line.targetFraction ?? 1) >= (proofView.line.playerFraction ?? 0) ? 1 : -1;
  let nearStation = playerStation + direction * 1.2;
  let farStation = playerStation + direction * 10.5;
  const lo = Math.max(0.35, Math.min(nearStation, farStation));
  const hi = Math.min(length - 0.35, Math.max(nearStation, farStation));
  if (!(hi > lo + 1.0)) return null;
  const width = 1280;
  const height = 800;
  const cropBox = crop ?? DEFAULT_CROP;
  const xMin = width * cropBox[0] - 3;
  const yMin = height * cropBox[1] - 3;
  const xMax = width * cropBox[2] + 3;
  const yMax = height * cropBox[3] + 3;
  const points = [];
  const chainageFractions = [0.24, 0.5, 0.76];
  const lateralFractions = [0.24, 0.5, 0.76];
  for (let rowIndex = 0; rowIndex < lattice.rowCount; rowIndex += 1) {
    const stagger = rowIndex % 2 === 0 ? 0 : lattice.brickLength * 0.5;
    const firstUnit = Math.floor((lo + stagger) / lattice.brickLength) - 1;
    const lastUnit = Math.ceil((hi + stagger) / lattice.brickLength) + 1;
    for (let unitIndex = firstUnit; unitIndex <= lastUnit; unitIndex += 1) {
      for (const chainageFraction of chainageFractions) {
        const station = (unitIndex + chainageFraction) * lattice.brickLength - stagger;
        if (station < lo || station > hi) continue;
        for (const lateralFraction of lateralFractions) {
          const lateral = -lattice.fieldHalf + lattice.rowWidth * (rowIndex + lateralFraction);
          const point = linePointAtStation(line, station, lateral);
          const projected = projectProofPoint(point, cameraView, groundY, terrainSampler);
          if (projected.behind || projected.x < xMin || projected.x > xMax || projected.y < yMin || projected.y > yMax) continue;
          points.push({
            key: `${rowIndex}:${unitIndex}`,
            rowIndex,
            unitIndex,
            station: round(station, 5),
            lateral: round(lateral, 5),
            projection: projected,
          });
        }
      }
    }
  }
  return { lineId, samplesPlanned: points.length, points };
}

async function analyzeCentralUnitOwnership(page, world, terrainSampler, proofView, cameraView, groundY, screenshot, crop) {
  const plan = centralUnitOwnershipProbePlan(world, terrainSampler, proofView, cameraView, groundY, crop);
  if (!plan || plan.points.length < 12) return null;
  const samples = await sampleScreenshotPoints(page, screenshot, plan.points.map((point) => point.projection));
  const units = new Map();
  for (const [index, point] of plan.points.entries()) {
    const sample = samples[index];
    if (!sample || sample.samples < 9) continue;
    if (!units.has(point.key)) units.set(point.key, []);
    units.get(point.key).push(sample.luma);
  }
  const rows = [];
  for (const [key, values] of units.entries()) {
    if (values.length < 4) continue;
    const unitMean = mean(values);
    const unitMin = Math.min(...values);
    const unitMax = Math.max(...values);
    const variance = values.reduce((sum, value) => sum + (value - unitMean) ** 2, 0) / values.length;
    rows.push({ key, count: values.length, mean: unitMean, min: unitMin, max: unitMax, range: unitMax - unitMin, std: Math.sqrt(variance) });
  }
  if (rows.length < 4) return null;
  const unitMeans = rows.map((row) => row.mean);
  const unitMeanAverage = mean(unitMeans);
  const unitMeanStd = Math.sqrt(unitMeans.reduce((sum, value) => sum + (value - unitMeanAverage) ** 2, 0) / unitMeans.length);
  const meanIntraUnitStd = mean(rows.map((row) => row.std));
  const meanIntraUnitRange = mean(rows.map((row) => row.range));
  const darkFlat = rows.filter((row) => row.mean < 0.16 && row.range < 0.018).length;
  const flat = rows.filter((row) => row.range < 0.012).length;
  return {
    lineId: plan.lineId,
    probeCount: plan.points.length,
    acceptedProbeCount: rows.reduce((sum, row) => sum + row.count, 0),
    unitCount: rows.length,
    meanUnitLuma: round(unitMeanAverage, 6),
    unitMeanLumaStd: round(unitMeanStd, 6),
    meanIntraUnitLumaStd: round(meanIntraUnitStd, 6),
    meanIntraUnitLumaRange: round(meanIntraUnitRange, 6),
    rectangularDominance: round(unitMeanStd / Math.max(meanIntraUnitStd, 0.0005), 5),
    darkFlatUnitShare: round(darkFlat / rows.length, 6),
    flatUnitShare: round(flat / rows.length, 6),
  };
}

async function sampleScreenshotPoints(page, screenshot, points) {
  return page.evaluate(async ([pngBase64, probePoints]) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const imageBytes = context.getImageData(0, 0, image.width, image.height).data;
    return probePoints.map((point) => {
      const cx = Math.round(point.x);
      const cy = Math.round(point.y);
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let y = cy - 1; y <= cy + 1; y += 1) {
        for (let x = cx - 1; x <= cx + 1; x += 1) {
          if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
          const offset = (y * image.width + x) * 4;
          r += imageBytes[offset] ?? 0;
          g += imageBytes[offset + 1] ?? 0;
          b += imageBytes[offset + 2] ?? 0;
          count += 1;
        }
      }
      r /= Math.max(1, count) * 255;
      g /= Math.max(1, count) * 255;
      b /= Math.max(1, count) * 255;
      return {
        x: cx,
        y: cy,
        r: Number(r.toFixed(6)),
        g: Number(g.toFixed(6)),
        b: Number(b.toFixed(6)),
        luma: Number((r * 0.2126 + g * 0.7152 + b * 0.0722).toFixed(6)),
        samples: count,
      };
    });
  }, [screenshot.toString("base64"), points]);
}

const DEFAULT_CROP = [0.22, 0.42, 0.78, 0.96];
const CLOSE_PATH_CROP = [0.28, 0.48, 0.72, 0.95];
const WIDE_PATH_CROP = [0.16, 0.38, 0.84, 0.96];
// Lower-left covered-walk crop: excludes the adjacent flat red central walk
// and concentrates the strict control on the landmark-owned custom
// herringbone unit paving that must remain materially unchanged.
const HERRINGBONE_CONTROL_CROP = [0.03, 0.5, 0.43, 0.98];

function makeViews(world) {
  return [
    lineView(
      world,
      "central-lawn-main-paver-field",
      "primary measured central Lawn paver field on w267801639: keyed mineral unit paving must replace the flat red sheet without added geometry",
      "w267801639",
      0.34,
      0,
      0.62,
      0,
      -0.38,
      "paver-target",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "central-crosswalk-brick-pavers",
      "existing central crosswalk paver target on w267801642: geometric joints must read as warm mineral construction rather than black dashes",
      "w267801642",
      0.34,
      0.36,
      0.58,
      -0.32,
      -0.42,
      "paver-target",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "close-turf-path-edge",
      "existing close turf/path edge on w267801636: target paving may gain mineral response while turf and the edge remain stable",
      "w267801636",
      0.3,
      1.48,
      0.72,
      1.02,
      -0.34,
      "paver-target",
      WIDE_PATH_CROP,
    ),
    lineView(
      world,
      "south-lawn-chain-paver-field",
      "South Lawn chain measured paving-stones footway on w1204081216: prevents overfitting the material response to the Pavilion V capture",
      "w1204081216",
      0.18,
      0,
      0.62,
      0,
      -0.36,
      "paver-target",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "central-unit-paver-mineral-close",
      "R1PATH1 close walking-scale mineral interior proof on w267801642: pores/aggregate must live inside individual units and stop at flush joints",
      "w267801642",
      0.43,
      0.08,
      0.51,
      -0.04,
      -0.62,
      "paver-target",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "central-unit-paver-glancing-mineral",
      "R1PATH1 glancing mineral/mip/anisotropy proof on w267801639: detail must minify without crawling, moire, donor lattice, or z-fighting",
      "w267801639",
      0.28,
      -0.04,
      0.74,
      0.02,
      -0.18,
      "paver-target",
      WIDE_PATH_CROP,
    ),
    lineView(
      world,
      "central-concrete-control-w223462140",
      "measured concrete control on w223462140: hue, chroma, luminance, and pixels must remain effectively unchanged",
      "w223462140",
      0.42,
      0,
      0.68,
      0,
      -0.38,
      "strict-control",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "new-cabell-pale-concrete-control",
      "New Cabell measured pale concrete walking finish control: keyed paver response must not contaminate the active-lane-adjacent pale court",
      "w879956819",
      0.22,
      0,
      0.64,
      0,
      -0.36,
      "strict-control",
      CLOSE_PATH_CROP,
    ),
    lineView(
      world,
      "commerce-ruppel-replacement-control",
      "Ruppel/Commerce inferred precinct replacement on measured asphalt w19779353: it retains the separate legacy paver key and must not receive the central target response",
      "w19779353",
      0.12,
      0,
      0.88,
      0,
      -0.34,
      "strict-control",
      WIDE_PATH_CROP,
    ),
    lineView(
      world,
      "central-lawn-colonnade-paving",
      "Lawn colonnade custom herringbone control on w267801599: landmark-owned herringbone remains a calibration reference and must not be rewritten by this lane",
      "w267801599",
      0.52,
      -0.1,
      0.54,
      1.35,
      -0.4,
      "strict-control",
      HERRINGBONE_CONTROL_CROP,
    ),
    lineView(
      world,
      "west-main-asphalt-concrete-control",
      "West Main asphalt carriageway control on w396641021, with ordinary concrete at the edges: neither control material may warm or gain paver-unit rhythm",
      "w396641021",
      0.58,
      0,
      0.82,
      0,
      -0.36,
      "strict-control",
      WIDE_PATH_CROP,
    ),
    exactView(
      "canonical-pavilion-v-colonnade-composition",
      "canonical Pavilion V composition (same destination as canonical view 12): full-scene visual regression context for foreground target paving and colonnade control",
      -40.167823088404205,
      101.20830722097458,
      -78.2487834223835,
      71.98775862855598,
      -0.08,
      "composition",
      [0.34, 0.54, 0.8, 0.98],
    ),
  ];
}

async function analyzeScreenshotPixels(page, screenshot, crop = DEFAULT_CROP) {
  return page.evaluate(async ([pngBase64, cropBox]) => {
    const image = new globalThis.Image();
    image.src = `data:image/png;base64,${pngBase64}`;
    await image.decode();
    const canvas = globalThis.document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("no 2d canvas context");
    context.drawImage(image, 0, 0);
    const x0 = Math.max(0, Math.floor(image.width * cropBox[0]));
    const y0 = Math.max(0, Math.floor(image.height * cropBox[1]));
    const x1 = Math.min(image.width, Math.ceil(image.width * cropBox[2]));
    const y1 = Math.min(image.height, Math.ceil(image.height * cropBox[3]));
    const width = Math.max(1, x1 - x0);
    const height = Math.max(1, y1 - y0);
    const data = context.getImageData(x0, y0, width, height).data;
    const count = width * height;
    const luminance = new Float32Array(count);
    const warmLuma = [];
    const darkWarmLuma = [];
    let sumLuma = 0;
    let sumHue = 0;
    let sumChroma = 0;
    let warmCount = 0;
    for (let pixel = 0; pixel < count; pixel += 1) {
      const offset = pixel * 4;
      const r = (data[offset] ?? 0) / 255;
      const g = (data[offset + 1] ?? 0) / 255;
      const b = (data[offset + 2] ?? 0) / 255;
      const maxc = Math.max(r, g, b);
      const minc = Math.min(r, g, b);
      const chroma = maxc - minc;
      const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
      let hue = 0;
      if (chroma > 1e-6) {
        if (maxc === r) hue = ((g - b) / chroma + 6) % 6;
        else if (maxc === g) hue = (b - r) / chroma + 2;
        else hue = (r - g) / chroma + 4;
        hue /= 6;
      }
      luminance[pixel] = luma;
      sumLuma += luma;
      sumHue += hue;
      sumChroma += chroma;
      const warmPaver = r > 0.09 && r > g * 1.16 && g >= b * 0.78 && luma > 0.045 && luma < 0.68;
      if (warmPaver) {
        warmCount += 1;
        warmLuma.push(luma);
        if (luma < 0.16) darkWarmLuma.push(luma);
      }
    }
    const sorted = [...luminance].sort((a, b) => a - b);
    const warmSorted = [...warmLuma].sort((a, b) => a - b);
    const pick = (values, fraction) => values.length === 0 ? 0 : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))] ?? 0;
    const avg = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
    const meanLuma = sumLuma / count;
    const variance = Array.from(luminance).reduce((sum, value) => sum + (value - meanLuma) ** 2, 0) / count;
    const warmMean = avg(warmLuma);
    const warmVariance = warmLuma.reduce((sum, value) => sum + (value - warmMean) ** 2, 0) / Math.max(1, warmLuma.length);
    const broadBlockSize = 64;
    const broadMeans = [];
    for (let by = 0; by + broadBlockSize <= height; by += broadBlockSize) {
      for (let bx = 0; bx + broadBlockSize <= width; bx += broadBlockSize) {
        let blockSum = 0;
        for (let y = 0; y < broadBlockSize; y += 1) {
          for (let x = 0; x < broadBlockSize; x += 1) blockSum += luminance[(by + y) * width + bx + x] ?? 0;
        }
        broadMeans.push(blockSum / (broadBlockSize * broadBlockSize));
      }
    }
    const broadMean = avg(broadMeans);
    const broadVariance = broadMeans.reduce((sum, value) => sum + (value - broadMean) ** 2, 0) / Math.max(1, broadMeans.length);
    let gradientSum = 0;
    let gradientSamples = 0;
    let highPassSum = 0;
    let highPassSqSum = 0;
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5;
        gradientSum += Math.hypot(gx, gy);
        const lowFrequency = ((luminance[center - 1] ?? 0) + (luminance[center + 1] ?? 0) + (luminance[center - width] ?? 0) + (luminance[center + width] ?? 0)) * 0.25;
        const residual = (luminance[center] ?? 0) - lowFrequency;
        highPassSum += Math.abs(residual);
        highPassSqSum += residual * residual;
        gradientSamples += 1;
      }
    }
    const p10 = pick(sorted, 0.1);
    const p90 = pick(sorted, 0.9);
    const warmP10 = pick(warmSorted, 0.1);
    const warmP90 = pick(warmSorted, 0.9);
    return {
      crop: cropBox,
      width,
      height,
      meanLuma: Number(meanLuma.toFixed(6)),
      lumaStd: Number(Math.sqrt(variance).toFixed(6)),
      p10Luma: Number(p10.toFixed(6)),
      p90Luma: Number(p90.toFixed(6)),
      p10p90Spread: Number((p90 - p10).toFixed(6)),
      meanHue: Number((sumHue / count).toFixed(6)),
      meanChroma: Number((sumChroma / count).toFixed(6)),
      gradientMean: Number((gradientSamples ? gradientSum / gradientSamples : 0).toFixed(6)),
      highPassResidualMean: Number((gradientSamples ? highPassSum / gradientSamples : 0).toFixed(6)),
      highPassResidualRms: Number((gradientSamples ? Math.sqrt(highPassSqSum / gradientSamples) : 0).toFixed(6)),
      warmShare: Number((warmCount / count).toFixed(6)),
      warmMeanLuma: Number(warmMean.toFixed(6)),
      warmLumaStd: Number(Math.sqrt(warmVariance).toFixed(6)),
      warmP10Luma: Number(warmP10.toFixed(6)),
      warmP90Luma: Number(warmP90.toFixed(6)),
      warmP10P90Spread: Number((warmP90 - warmP10).toFixed(6)),
      broadLowFrequencyStd64: Number(Math.sqrt(broadVariance).toFixed(6)),
      darkWarmShareOfWarm: Number((warmCount ? darkWarmLuma.length / warmCount : 0).toFixed(6)),
      darkWarmMeanLuma: Number(avg(darkWarmLuma).toFixed(6)),
    };
  }, [screenshot.toString("base64"), crop]);
}

async function compareScreenshotBuffers(page, before, after, crop) {
  return page.evaluate(async ([a64, b64, cropBox]) => {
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
      return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
    };
    const a = await decode(a64);
    const b = await decode(b64);
    if (a.width !== b.width || a.height !== b.height) return { comparable: false, reason: "dimension-mismatch" };
    const x0 = Math.max(0, Math.floor(a.width * cropBox[0]));
    const y0 = Math.max(0, Math.floor(a.height * cropBox[1]));
    const x1 = Math.min(a.width, Math.ceil(a.width * cropBox[2]));
    const y1 = Math.min(a.height, Math.ceil(a.height * cropBox[3]));
    let sum = 0;
    let changed = 0;
    let count = 0;
    const width = x1 - x0;
    const height = y1 - y0;
    const signedLumaDelta = new Float32Array(width * height);
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * a.width + x) * 4;
        const diff = Math.max(
          Math.abs((a.data[offset] ?? 0) - (b.data[offset] ?? 0)),
          Math.abs((a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0)),
          Math.abs((a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0)),
        );
        sum += diff;
        if (diff > 2) changed += 1;
        const ar = (a.data[offset] ?? 0) / 255;
        const ag = (a.data[offset + 1] ?? 0) / 255;
        const ab = (a.data[offset + 2] ?? 0) / 255;
        const br = (b.data[offset] ?? 0) / 255;
        const bg = (b.data[offset + 1] ?? 0) / 255;
        const bb = (b.data[offset + 2] ?? 0) / 255;
        signedLumaDelta[(y - y0) * width + (x - x0)] = (br * 0.2126 + bg * 0.7152 + bb * 0.0722) - (ar * 0.2126 + ag * 0.7152 + ab * 0.0722);
        count += 1;
      }
    }
    const boxBlur = (source, radius) => {
      const horizontal = new Float32Array(source.length);
      const output = new Float32Array(source.length);
      for (let y = 0; y < height; y += 1) {
        let rolling = 0;
        for (let x = -radius; x <= radius; x += 1) rolling += source[y * width + Math.min(width - 1, Math.max(0, x))] ?? 0;
        for (let x = 0; x < width; x += 1) {
          horizontal[y * width + x] = rolling / (radius * 2 + 1);
          const removeX = Math.min(width - 1, Math.max(0, x - radius));
          const addX = Math.min(width - 1, Math.max(0, x + radius + 1));
          rolling += (source[y * width + addX] ?? 0) - (source[y * width + removeX] ?? 0);
        }
      }
      for (let x = 0; x < width; x += 1) {
        let rolling = 0;
        for (let y = -radius; y <= radius; y += 1) rolling += horizontal[Math.min(height - 1, Math.max(0, y)) * width + x] ?? 0;
        for (let y = 0; y < height; y += 1) {
          output[y * width + x] = rolling / (radius * 2 + 1);
          const removeY = Math.min(height - 1, Math.max(0, y - radius));
          const addY = Math.min(height - 1, Math.max(0, y + radius + 1));
          rolling += (horizontal[addY * width + x] ?? 0) - (horizontal[removeY * width + x] ?? 0);
        }
      }
      return output;
    };
    const blur1 = boxBlur(signedLumaDelta, 1);
    const blur4 = boxBlur(signedLumaDelta, 4);
    const bandStats = { pixel: [0, 0], meso: [0, 0], broad: [0, 0] };
    for (let index = 0; index < signedLumaDelta.length; index += 1) {
      const pixel = (signedLumaDelta[index] ?? 0) - (blur1[index] ?? 0);
      const meso = (blur1[index] ?? 0) - (blur4[index] ?? 0);
      const broad = blur4[index] ?? 0;
      for (const [key, value] of [["pixel", pixel], ["meso", meso], ["broad", broad]]) {
        bandStats[key][0] += Math.abs(value);
        bandStats[key][1] += value * value;
      }
    }
    const finishBand = ([absolute, square]) => ({
      meanAbs: Number((absolute / Math.max(1, count)).toFixed(7)),
      rms: Number((Math.sqrt(square / Math.max(1, count))).toFixed(7)),
    });
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / Math.max(1, count) / 255).toFixed(6)),
      changedPixelShare: Number((changed / Math.max(1, count)).toFixed(6)),
      luminanceDeltaFrequency: {
        pixelScale: finishBand(bandStats.pixel),
        mesoScale: finishBand(bandStats.meso),
        broadScale: finishBand(bandStats.broad),
      },
    };
  }, [before.toString("base64"), after.toString("base64"), crop]);
}

function frameCostSummary(samples) {
  const durations = (samples ?? []).map((sample) => sample.durationMs).filter((value) => Number.isFinite(value));
  const webgl = (samples ?? []).map((sample) => sample.phases?.["webgl-render"] ?? 0).filter((value) => Number.isFinite(value));
  return {
    sampleCount: durations.length,
    meanFrameMs: round(mean(durations), 4),
    p95FrameMs: round(percentile(durations, 0.95) ?? 0, 4),
    maxFrameMs: round(Math.max(0, ...durations), 4),
    meanWebglRenderMs: round(mean(webgl), 4),
    p95WebglRenderMs: round(percentile(webgl, 0.95) ?? 0, 4),
  };
}

function hashUpdateAttribute(hash, attribute) {
  if (!attribute) return { count: 0, items: 0 };
  const array = attribute.array;
  hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  return { count: attribute.count, items: array.length };
}

// Canonical geometric-shape hash. The production chunk builder welds vertices
// using position+normal+color, so a deliberate semantic color-key change can
// alter raw vertex packing/index ordering without moving a single triangle
// vertex. Walking the index buffer in triangle order (or raw triangle order
// for non-indexed geometry) therefore tests the actual geometric shape:
// every triangle's exact positions and normals, independent of color-driven
// weld deduplication. Raw packed counts/hashes are still reported below.
function hashUpdateCanonicalAttribute(hash, attribute, index) {
  if (!attribute) return { items: 0 };
  const tuple = Buffer.alloc(24);
  let items = 0;
  const emitVertex = (vertex) => {
    tuple.writeDoubleLE(attribute.getX(vertex), 0);
    tuple.writeDoubleLE(attribute.getY(vertex), 8);
    tuple.writeDoubleLE(attribute.getZ(vertex), 16);
    hash.update(tuple);
    items += 3;
  };
  if (index) {
    for (let i = 0; i < index.count; i += 1) emitVertex(index.getX(i));
  } else {
    for (let vertex = 0; vertex < attribute.count; vertex += 1) emitVertex(vertex);
  }
  return { items };
}

function geometryCensus(world) {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrain = buildTerrain(world, chunks, materials, undefined, { plazaPaving: true, groundDetail: true, campusRouteContinuity: true });
  const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const positionHash = createHash("sha256");
  const normalHash = createHash("sha256");
  const colorHash = createHash("sha256");
  const indexHash = createHash("sha256");
  const canonicalPositionHash = createHash("sha256");
  const canonicalNormalHash = createHash("sha256");
  let meshes = 0;
  let triangles = 0;
  let positionCount = 0;
  let normalCount = 0;
  let colorCount = 0;
  let indexCount = 0;
  let canonicalPositionCount = 0;
  let canonicalNormalCount = 0;
  for (const group of [built.group, terrain.group]) {
    group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) && !(object instanceof THREE.InstancedMesh)) return;
      meshes += 1;
      const position = object.geometry.getAttribute("position");
      const normal = object.geometry.getAttribute("normal");
      const color = object.geometry.getAttribute("color");
      positionCount += hashUpdateAttribute(positionHash, position).items;
      normalCount += hashUpdateAttribute(normalHash, normal).items;
      colorCount += hashUpdateAttribute(colorHash, color).items;
      canonicalPositionCount += hashUpdateCanonicalAttribute(canonicalPositionHash, position, object.geometry.index).items;
      canonicalNormalCount += hashUpdateCanonicalAttribute(canonicalNormalHash, normal, object.geometry.index).items;
      if (object.geometry.index) indexCount += hashUpdateAttribute(indexHash, object.geometry.index).items;
      triangles += Math.floor((object.geometry.index ? object.geometry.index.count : position?.count ?? 0) / 3);
    });
  }
  const result = {
    meshes,
    materials: materials.all.length,
    triangles,
    positionScalarCount: positionCount,
    normalScalarCount: normalCount,
    colorScalarCount: colorCount,
    indexScalarCount: indexCount,
    canonicalPositionScalarCount: canonicalPositionCount,
    canonicalNormalScalarCount: canonicalNormalCount,
    positionsSha256: positionHash.digest("hex"),
    normalsSha256: normalHash.digest("hex"),
    colorsSha256: colorHash.digest("hex"),
    indicesSha256: indexHash.digest("hex"),
    canonicalPositionsSha256: canonicalPositionHash.digest("hex"),
    canonicalNormalsSha256: canonicalNormalHash.digest("hex"),
  };
  built.group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
  });
  terrain.group.traverse((object) => {
    if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
  });
  materials.dispose();
  return result;
}

function centralPaverVariantIndex(unitIndex, rowIndex) {
  return ((Math.floor(unitIndex) * 5 + Math.floor(rowIndex) * 7) % 16 + 16) % 16;
}

function centralPaverVariantCensus(world) {
  const counts = new Array(16).fill(0);
  let samples = 0;
  let maxAdjacentChainageRun = 1;
  let maxVerticalSameVariantRun = 1;
  const occupiedLineIds = [];
  for (const lineId of MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS) {
    const line = world.lines.find((candidate) => candidate.id === lineId);
    if (!line) continue;
    const lattice = brickPaverLatticeForWidth(line.width);
    if (!lattice) continue;
    occupiedLineIds.push(lineId);
    const rows = [];
    for (let rowIndex = 0; rowIndex < lattice.rowCount; rowIndex += 1) {
      const stagger = rowIndex % 2 === 0 ? 0 : lattice.brickLength * 0.5;
      const rowVariants = [];
      for (let stationIndex = 0; stationIndex < 32; stationIndex += 1) {
        // Fixed census stations sit at 27% of the nominal unit pitch rather
        // than 50%: in half-staggered rows the exact midpoint is a transverse
        // unit boundary, so floating-point floor behavior there can count the
        // same physical cell twice and falsely suggest adjacent repetition.
        // The 0.27 phase is interior for both stagger parities (0.27/0.77).
        const station = (stationIndex + 0.27) * lattice.brickLength;
        const unitIndex = Math.floor((station + stagger) / lattice.brickLength);
        const variant = centralPaverVariantIndex(unitIndex, rowIndex);
        rowVariants.push(variant);
        counts[variant] += 1;
        samples += 1;
      }
      rows.push(rowVariants);
      let run = 1;
      for (let index = 1; index < rowVariants.length; index += 1) {
        run = rowVariants[index] === rowVariants[index - 1] ? run + 1 : 1;
        maxAdjacentChainageRun = Math.max(maxAdjacentChainageRun, run);
      }
    }
    for (let stationIndex = 0; stationIndex < 32; stationIndex += 1) {
      let run = 1;
      for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
        run = rows[rowIndex][stationIndex] === rows[rowIndex - 1][stationIndex] ? run + 1 : 1;
        maxVerticalSameVariantRun = Math.max(maxVerticalSameVariantRun, run);
      }
    }
  }
  const maxCount = Math.max(...counts);
  return {
    lineIds: occupiedLineIds,
    samples,
    counts,
    occupiedVariants: counts.filter((count) => count > 0).length,
    maxVariantShare: round(samples ? maxCount / samples : 0, 6),
    maxAdjacentChainageRun,
    maxVerticalSameVariantRun,
    pass: samples > 0
      && counts.every((count) => count > 0)
      && maxCount <= Math.ceil(samples * 0.2)
      && maxAdjacentChainageRun <= 1
      && maxVerticalSameVariantRun <= 2,
  };
}

function centralPaverAtlasCorrelationGate() {
  const manifest = JSON.parse(readFileSync(path.join(process.cwd(), "public/assets/textures/paving/central-unit-paver/manifest.json"), "utf8"));
  const ordinaryPairs = manifest.atlasCellCorrelation?.pairs?.filter((pair) => !pair.intentionalMirrorPair) ?? [];
  const correlations = ordinaryPairs.map((pair) => Math.abs(pair.correlation ?? 1));
  const medianCorrelation = correlations.length ? [...correlations].sort((a, b) => a - b)[Math.floor((correlations.length - 1) / 2)] : 1;
  const highPairs = ordinaryPairs.filter((pair) => Math.abs(pair.correlation ?? 0) > 0.9);
  return {
    median: round(manifest.atlasCellCorrelation?.ordinaryMedian ?? medianCorrelation, 6),
    max: round(manifest.atlasCellCorrelation?.ordinaryMax ?? Math.max(...correlations), 6),
    highPairCountOver90: highPairs.length,
    pass: Math.abs(manifest.atlasCellCorrelation?.ordinaryMedian ?? medianCorrelation) < 0.65 && highPairs.length === 0,
  };
}

function centralPaverAtlasStatusPass(status) {
  const texture = status?.texture ?? {};
  return status?.status === "active"
    && status?.fetchStarts === 1
    && status?.decodeCompletions === 1
    && status?.timedOut === false
    && !status?.error
    && texture.width === 1024
    && texture.height === 256
    && texture.generateMipmaps === true
    && texture.anisotropy === 4
    && texture.colorSpace === "";
}

async function compareMode(compareArgs) {
  const [baselineJsonPath, afterJsonPath, outDir] = compareArgs;
  if (!baselineJsonPath || !afterJsonPath || !outDir) {
    console.error("usage: tsx scripts/proof-walking-surface-materials.mjs --compare <baseline-json> <after-json> <out-dir>");
    process.exit(2);
  }
  await acquireBrowserProofLock();
  process.once("exit", releaseBrowserProofLock);
  const baseline = JSON.parse(await readFile(baselineJsonPath, "utf8"));
  const after = JSON.parse(await readFile(afterJsonPath, "utf8"));
  await mkdir(outDir, { recursive: true });
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const terrain = createTerrainSampler(world.terrain);
  const proofViews = makeViews(world);
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage();
  const rows = [];
  for (const afterView of after.views) {
    const baselineView = baseline.views.find((candidate) => candidate.id === afterView.id);
    if (!baselineView) {
      rows.push({ id: afterView.id, comparable: false, reason: "missing-baseline-view" });
      continue;
    }
    const beforeBuffer = await readFile(path.resolve(baseline.outDir, baselineView.file));
    const afterBuffer = await readFile(path.resolve(after.outDir, afterView.file));
    const crop = afterView.pixels?.crop ?? baselineView.pixels?.crop ?? DEFAULT_CROP;
    const pixelChange = await compareScreenshotBuffers(page, beforeBuffer, afterBuffer, crop);
    const proofView = proofViews.find((candidate) => candidate.id === afterView.id) ?? null;
    const cameraView = proofView ? { x: afterView.x, z: afterView.z, yaw: afterView.yaw, pitch: afterView.pitch } : null;
    const centralUnitOwnership = proofView && cameraView ? {
      before: await analyzeCentralUnitOwnership(page, world, terrain, proofView, cameraView, baselineView.groundY ?? afterView.groundY ?? 0, beforeBuffer, crop),
      after: await analyzeCentralUnitOwnership(page, world, terrain, proofView, cameraView, afterView.groundY ?? baselineView.groundY ?? 0, afterBuffer, crop),
    } : null;
    const metricDelta = Object.fromEntries(Object.entries(afterView.pixels ?? {})
      .filter(([, value]) => typeof value === "number")
      .map(([key, value]) => [key, round(value - (baselineView.pixels?.[key] ?? value), 6)]));
    const ratio = (key) => {
      const beforeValue = baselineView.pixels?.[key] ?? 0;
      const afterValue = afterView.pixels?.[key] ?? 0;
      return beforeValue > 0 ? round(afterValue / beforeValue, 6) : null;
    };
    rows.push({
      id: afterView.id,
      role: afterView.role ?? baselineView.role ?? "unknown",
      beforeFile: path.resolve(baseline.outDir, baselineView.file),
      afterFile: path.resolve(after.outDir, afterView.file),
      pixelChange,
      centralUnitOwnership,
      metricDelta,
      ratios: {
        lumaStd: ratio("lumaStd"),
        p10p90Spread: ratio("p10p90Spread"),
        warmLumaStd: ratio("warmLumaStd"),
        warmP10P90Spread: ratio("warmP10P90Spread"),
        warmP10Luma: ratio("warmP10Luma"),
        darkWarmMeanLuma: ratio("darkWarmMeanLuma"),
        darkWarmShareOfWarm: ratio("darkWarmShareOfWarm"),
        meanLuma: ratio("meanLuma"),
        warmMeanLuma: ratio("warmMeanLuma"),
        broadLowFrequencyStd64: ratio("broadLowFrequencyStd64"),
        highPassResidualMean: ratio("highPassResidualMean"),
        highPassResidualRms: ratio("highPassResidualRms"),
      },
      renderer: {
        baseline: baselineView.renderer ?? null,
        after: afterView.renderer ?? null,
        delta: {
          calls: (afterView.renderer?.calls ?? 0) - (baselineView.renderer?.calls ?? 0),
          triangles: (afterView.renderer?.triangles ?? 0) - (baselineView.renderer?.triangles ?? 0),
          geometries: (afterView.renderer?.geometries ?? 0) - (baselineView.renderer?.geometries ?? 0),
          textures: (afterView.renderer?.textures ?? 0) - (baselineView.renderer?.textures ?? 0),
          programs: (afterView.renderer?.programs ?? 0) - (baselineView.renderer?.programs ?? 0),
        },
      },
      frame: {
        baseline: baselineView.frame ?? null,
        after: afterView.frame ?? null,
        delta: {
          meanFrameMs: round((afterView.frame?.meanFrameMs ?? 0) - (baselineView.frame?.meanFrameMs ?? 0), 4),
          p95FrameMs: round((afterView.frame?.p95FrameMs ?? 0) - (baselineView.frame?.p95FrameMs ?? 0), 4),
          meanWebglRenderMs: round((afterView.frame?.meanWebglRenderMs ?? 0) - (baselineView.frame?.meanWebglRenderMs ?? 0), 4),
          p95WebglRenderMs: round((afterView.frame?.p95WebglRenderMs ?? 0) - (baselineView.frame?.p95WebglRenderMs ?? 0), 4),
        },
      },
      cellProbe: afterView.cellProbe ?? null,
    });
  }
  await browser.close();

  const comparable = rows.filter((row) => row.pixelChange?.comparable);
  const targetRows = comparable.filter((row) => row.role === "paver-target");
  const controlRows = comparable.filter((row) => row.role === "strict-control");
  const rendererDeltaMax = (key) => Math.max(...comparable.map((row) => row.renderer?.delta?.[key] ?? 0));
  const rendererDeltaMin = (key) => Math.min(...comparable.map((row) => row.renderer?.delta?.[key] ?? 0));
  const geometryBefore = baseline.geometryCensus ?? null;
  const geometryAfter = after.geometryCensus ?? null;
  const geometryDelta = geometryBefore && geometryAfter ? {
    meshes: geometryAfter.meshes - geometryBefore.meshes,
    materials: geometryAfter.materials - geometryBefore.materials,
    triangles: geometryAfter.triangles - geometryBefore.triangles,
    positionScalarCount: geometryAfter.positionScalarCount - geometryBefore.positionScalarCount,
    normalScalarCount: geometryAfter.normalScalarCount - geometryBefore.normalScalarCount,
    colorScalarCount: geometryAfter.colorScalarCount - geometryBefore.colorScalarCount,
    indexScalarCount: geometryAfter.indexScalarCount - geometryBefore.indexScalarCount,
    canonicalPositionScalarCount: (geometryAfter.canonicalPositionScalarCount ?? 0) - (geometryBefore.canonicalPositionScalarCount ?? 0),
    canonicalNormalScalarCount: (geometryAfter.canonicalNormalScalarCount ?? 0) - (geometryBefore.canonicalNormalScalarCount ?? 0),
    positionsHashChanged: geometryAfter.positionsSha256 !== geometryBefore.positionsSha256,
    normalsHashChanged: geometryAfter.normalsSha256 !== geometryBefore.normalsSha256,
    colorsHashChanged: geometryAfter.colorsSha256 !== geometryBefore.colorsSha256,
    indicesHashChanged: geometryAfter.indicesSha256 !== geometryBefore.indicesSha256,
    canonicalPositionsHashChanged: geometryAfter.canonicalPositionsSha256 !== geometryBefore.canonicalPositionsSha256,
    canonicalNormalsHashChanged: geometryAfter.canonicalNormalsSha256 !== geometryBefore.canonicalNormalsSha256,
  } : null;
  // R1PATH1 is texture/shader-only. Geometry emission is an exact-preservation
  // contract: every raw and canonical position/normal/color/index scalar count
  // and hash must remain unchanged, with zero added meshes/materials/triangles.
  const weldedScalarDeltaMax = geometryDelta
    ? Math.max(
      Math.abs(geometryDelta.positionScalarCount),
      Math.abs(geometryDelta.normalScalarCount),
      Math.abs(geometryDelta.colorScalarCount),
    )
    : 0;
  const geometryPass = Boolean(geometryDelta)
    && geometryDelta.meshes === 0
    && geometryDelta.materials === 0
    && geometryDelta.triangles === 0
    && geometryDelta.positionScalarCount === 0
    && geometryDelta.normalScalarCount === 0
    && geometryDelta.colorScalarCount === 0
    && geometryDelta.indexScalarCount === 0
    && geometryDelta.canonicalPositionScalarCount === 0
    && geometryDelta.canonicalNormalScalarCount === 0
    && !geometryDelta.positionsHashChanged
    && !geometryDelta.normalsHashChanged
    && !geometryDelta.colorsHashChanged
    && !geometryDelta.indicesHashChanged
    && !geometryDelta.canonicalPositionsHashChanged
    && !geometryDelta.canonicalNormalsHashChanged
    && weldedScalarDeltaMax === 0;

  const probeRows = targetRows.map((row) => {
    const afterView = after.views.find((candidate) => candidate.id === row.id);
    const probe = afterView?.cellProbe ?? null;
    return { id: row.id, probe };
  }).filter((row) => row.probe?.inFrame);
  const probeSeparations = probeRows.map((row) => row.probe.normalizedLumaSeparation ?? 0);
  const ownershipRows = targetRows.filter((row) => row.centralUnitOwnership?.before && row.centralUnitOwnership?.after);
  const ratioOrOne = (afterValue, beforeValue) => beforeValue > 0 ? afterValue / beforeValue : 1;
  const frequencyRows = targetRows.filter((row) => row.pixelChange?.luminanceDeltaFrequency);
  const targetMetrics = {
    meanLumaStdRatio: round(mean(targetRows.map((row) => row.ratios.lumaStd ?? 1)), 6),
    meanSpreadRatio: round(mean(targetRows.map((row) => row.ratios.p10p90Spread ?? 1)), 6),
    meanWarmStdRatio: round(mean(targetRows.map((row) => row.ratios.warmLumaStd ?? 1)), 6),
    meanWarmSpreadRatio: round(mean(targetRows.map((row) => row.ratios.warmP10P90Spread ?? 1)), 6),
    meanWarmP10Ratio: round(mean(targetRows.map((row) => row.ratios.warmP10Luma ?? 1)), 6),
    darkWarmMeanLumaRatio: round(mean(targetRows.map((row) => row.ratios.darkWarmMeanLuma ?? 1)), 6),
    darkWarmShareRatio: round(mean(targetRows.map((row) => row.ratios.darkWarmShareOfWarm ?? 1)), 6),
    meanLumaRatio: round(mean(targetRows.map((row) => row.ratios.meanLuma ?? 1)), 6),
    warmMeanLumaRatio: round(mean(targetRows.map((row) => row.ratios.warmMeanLuma ?? 1)), 6),
    meanBroadLowFrequencyRatio: round(mean(targetRows.map((row) => row.ratios.broadLowFrequencyStd64 ?? 1)), 6),
    maxBroadLowFrequencyRatio: round(Math.max(1, ...targetRows.map((row) => row.ratios.broadLowFrequencyStd64 ?? 1)), 6),
    meanHighPassResidualRatio: round(mean(targetRows.map((row) => row.ratios.highPassResidualMean ?? 1)), 6),
    maxHighPassResidualRatio: round(Math.max(1, ...targetRows.map((row) => row.ratios.highPassResidualMean ?? 1)), 6),
    maxAbsHueDrift: round(Math.max(0, ...targetRows.map((row) => Math.abs(row.metricDelta.meanHue ?? 0))), 6),
    maxAbsChromaDrift: round(Math.max(0, ...targetRows.map((row) => Math.abs(row.metricDelta.meanChroma ?? 0))), 6),
    projectedCellProbeCount: probeRows.length,
    meanProjectedCellSeparation: round(mean(probeSeparations), 6),
    minProjectedCellSeparation: round(probeSeparations.length ? Math.min(...probeSeparations) : 0, 6),
    maxProjectedCellSeparation: round(probeSeparations.length ? Math.max(...probeSeparations) : 0, 6),
    ownershipProbeViewCount: ownershipRows.length,
    maxDarkFlatUnitShareAfter: round(Math.max(0, ...ownershipRows.map((row) => row.centralUnitOwnership.after.darkFlatUnitShare ?? 1)), 6),
    maxFlatUnitShareAfter: round(Math.max(0, ...ownershipRows.map((row) => row.centralUnitOwnership.after.flatUnitShare ?? 1)), 6),
    meanFlatUnitShareRatio: round(mean(ownershipRows.map((row) => ratioOrOne(row.centralUnitOwnership.after.flatUnitShare ?? 1, row.centralUnitOwnership.before.flatUnitShare ?? 0))), 6),
    maxRectangularDominanceAfter: round(Math.max(0, ...ownershipRows.map((row) => row.centralUnitOwnership.after.rectangularDominance ?? Infinity)), 5),
    meanRectangularDominanceRatio: round(mean(ownershipRows.map((row) => ratioOrOne(row.centralUnitOwnership.after.rectangularDominance ?? 1, row.centralUnitOwnership.before.rectangularDominance ?? 0))), 6),
    minIntraUnitRangeRatio: round(Math.min(Infinity, ...ownershipRows.map((row) => ratioOrOne(row.centralUnitOwnership.after.meanIntraUnitLumaRange ?? 0, row.centralUnitOwnership.before.meanIntraUnitLumaRange ?? 0))), 6),
    maxPixelScaleLuminanceDeltaRms: round(Math.max(0, ...frequencyRows.map((row) => row.pixelChange.luminanceDeltaFrequency.pixelScale.rms ?? 0)), 7),
    minMesoToPixelLuminanceDeltaRmsRatio: round(Math.min(Infinity, ...frequencyRows.map((row) => (row.pixelChange.luminanceDeltaFrequency.mesoScale.rms ?? 0) / Math.max(row.pixelChange.luminanceDeltaFrequency.pixelScale.rms ?? 0, 0.000001))), 6),
  };
  // The inherited whole-crop "dark warm share" ratio is retained as a
  // diagnostic but is not a valid acceptance gate for this lane: it is not
  // ownership-masked, so tree shadows, dark border/mortar ribbons, brick walls,
  // and other non-target warm pixels dominate it. Worse, several target crops
  // have nearly zero baseline dark-warm pixels, making the ratio discontinuous.
  // The replacement below probes projected central-unit interiors directly and
  // measures the actual product defect: flat rectangular unit dominance. The
  // inherited <=2.0 high-pass ratio cap is likewise replaced because the flat
  // procedural baseline is near zero; frequency-band RMS now distinguishes
  // harmful one-pixel speckle from legitimate meso pore/aggregate detail while
  // preserving the minimum detail-increase requirement.
  const ownershipTargetPass = ownershipRows.length >= 5
    && targetMetrics.maxDarkFlatUnitShareAfter <= 0.2
    && targetMetrics.maxFlatUnitShareAfter <= 0.5
    && targetMetrics.meanFlatUnitShareRatio <= 0.55
    && targetMetrics.maxRectangularDominanceAfter <= 2.75
    && targetMetrics.meanRectangularDominanceRatio <= 0.85
    && targetMetrics.minIntraUnitRangeRatio >= 1.1;
  const frequencyTargetPass = frequencyRows.length >= 5
    && targetMetrics.maxPixelScaleLuminanceDeltaRms <= 0.004
    && targetMetrics.minMesoToPixelLuminanceDeltaRmsRatio >= 1.05;
  const targetPass = targetRows.length >= 4
    && probeRows.length >= 3
    && targetMetrics.minProjectedCellSeparation >= 0.006
    && targetMetrics.maxProjectedCellSeparation <= 0.18
    && targetMetrics.meanBroadLowFrequencyRatio <= 1.02
    && targetMetrics.maxBroadLowFrequencyRatio <= 1.08
    && ownershipTargetPass
    && frequencyTargetPass
    && targetMetrics.meanLumaRatio >= 0.9
    && targetMetrics.meanLumaRatio <= 1.1
    && targetMetrics.warmMeanLumaRatio >= 0.9
    && targetMetrics.warmMeanLumaRatio <= 1.1
    && targetMetrics.meanLumaStdRatio <= 1.6
    && targetMetrics.meanWarmStdRatio <= 1.6
    && targetMetrics.meanHighPassResidualRatio >= 1.12
    && targetMetrics.maxAbsHueDrift <= 0.015
    && targetMetrics.maxAbsChromaDrift <= 0.015;

  const controlSummaries = controlRows.map((row) => ({
    id: row.id,
    meanAbsChannelDifference: row.pixelChange.meanAbsChannelDifference,
    changedPixelShare: row.pixelChange.changedPixelShare,
    meanLumaDriftRatio: row.ratios.meanLuma,
    hueDrift: row.metricDelta.meanHue ?? 0,
    chromaDrift: row.metricDelta.meanChroma ?? 0,
  }));
  const controlsPass = controlRows.length >= 5 && controlSummaries.every((row) =>
    row.meanAbsChannelDifference <= 0.0015
      && row.changedPixelShare <= 0.025
      && Math.abs((row.meanLumaDriftRatio ?? 1) - 1) <= 0.015
      && Math.abs(row.hueDrift) <= 0.01
      && Math.abs(row.chromaDrift) <= 0.01,
  );
  const geometryOwnerRows = after.views.map((view) => view.geometryOwners).filter(Boolean);
  const geometryOwnerFingerprint = (owner) => JSON.stringify([
    owner.meshCount,
    owner.sceneUniqueGeometryCount,
    owner.meshCountByOwner,
  ]);
  const firstGeometryOwnerFingerprint = geometryOwnerRows.length ? geometryOwnerFingerprint(geometryOwnerRows[0]) : "";
  const sceneGeometryOwnershipPass = geometryOwnerRows.length >= 8
    && geometryOwnerRows.every((owner) => geometryOwnerFingerprint(owner) === firstGeometryOwnerFingerprint);
  // renderer.info.memory.geometries is not a logical scene-ownership count:
  // WebGLRenderer increments it when a geometry first touches GPU-resident
  // attribute state and decrements it on dispose. Lazy terrain LOD rebuilds
  // make that first-touch history scheduler/capture-order dependent even when
  // the logical mesh/geometry census is exactly unchanged. Keep the raw count
  // as a diagnostic below, but make exact draw/triangle/program cost plus the
  // zero-delta logical geometry census/owner census the authoritative gate.
  const rendererCostPass = comparable.length >= 9
    && rendererDeltaMax("calls") === 0
    && rendererDeltaMin("calls") === 0
    && rendererDeltaMax("triangles") === 0
    && rendererDeltaMin("triangles") === 0
    && rendererDeltaMax("textures") === 1
    && rendererDeltaMin("textures") === 1
    && rendererDeltaMax("programs") === 0
    && rendererDeltaMin("programs") === 0
    && sceneGeometryOwnershipPass;
  const atlasStatusPass = centralPaverAtlasStatusPass(after.centralPaverAtlas);
  const variantCensusPass = after.variantCensus?.pass === true;
  const atlasCorrelationPass = after.atlasCorrelation?.pass === true;
  const frameRows = after.views.map((view) => view.frame ?? {}).filter((frame) => frame.sampleCount > 0);
  const framePass = frameRows.length >= 8
    && Math.max(...frameRows.map((frame) => frame.meanFrameMs ?? Infinity)) <= 10
    && Math.max(...frameRows.map((frame) => frame.p95FrameMs ?? Infinity)) <= 14;
  const machinePass = comparable.length >= 9
    && (after.consoleErrors?.length ?? 1) === 0
    && (after.pageErrors?.length ?? 1) === 0
    && (after.totals?.collisionViolations ?? 1) === 0
    && targetPass
    && controlsPass
    && rendererCostPass
    && geometryPass
    && atlasStatusPass
    && variantCensusPass
    && atlasCorrelationPass
    && framePass;

  const output = {
    schemaVersion: 2,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    machinePass,
    machinePassCriteria: {
      comparableViewsAtLeast: 9,
      noConsoleOrPageErrors: true,
      noCollisionViolations: true,
      paverTargets: "at least 4 target views; at least 3 projected adjacent-cell probes with bounded nonzero normalized separation (0.006-0.18); broad 64px low-frequency energy mean/max ratios <=1.02/1.08; fixed intra-cell high-pass residual mean ratio >=1.12; hue/chroma drift <=0.015; ownership-masked projected unit interiors must reduce flat rectangular dominance (dark-flat share <=0.2, max flat share <=0.5, mean flat-share ratio <=0.55, dominance ratio mean <=0.85/max <=2.75, intra-unit range ratio >=1.1); pixel-scale luminance-delta RMS <=0.004 with meso/pixel RMS ratio >=1.05; target mean crop luminance stays within ±10%; no >1.6x contrast/noise blowup",
      strictControls: "at least 5; crop meanAbsChannelDifference <=0.0015, changedPixelShare <=0.025, mean luma drift <=1.5%, hue/chroma drift <=0.01",
      rendererCost: "per-view draw calls, triangles, and programs exactly unchanged; textures exactly +1 active central atlas; logical scene mesh/geometry ownership census invariant; renderer.info.memory.geometries retained only as first-touch GPU-residency diagnostic because lazy terrain LOD first-use/dispose history is scheduler-dependent; static mesh/material census exactly unchanged and no lighting files or scene-light construction are touched",
      geometryCensus: "texture/shader-only exactness: mesh/material/triangle/index-scalar counts and all position/normal/color/index raw and canonical hashes exactly unchanged with zero deltas",
      atlasAndVariants: "central atlas active before capture with one fetch/decode, no timeout/error, 1024x256 mipmapped anisotropy-4 NoColorSpace texture; all 16 variants occupied, none >20%, adjacent chainage run <=1, vertical same-variant run <=2, ordinary atlas-cell correlation median <0.65 and no pair >0.9",
      frameCost: "captured-view mean <=10ms and p95 <=14ms",
    },
    totals: {
      views: rows.length,
      comparableViews: comparable.length,
      targetViews: targetRows.length,
      strictControlViews: controlRows.length,
      targetMetrics,
      controlMaxMeanAbsChannelDifference: round(Math.max(0, ...controlSummaries.map((row) => row.meanAbsChannelDifference)), 6),
      controlMaxChangedPixelShare: round(Math.max(0, ...controlSummaries.map((row) => row.changedPixelShare)), 6),
      rendererCallDeltaMax: rendererDeltaMax("calls"),
      rendererTriangleDeltaMax: rendererDeltaMax("triangles"),
      rendererGeometryDeltaMax: rendererDeltaMax("geometries"),
      rendererGeometryResidencyDeltaMin: rendererDeltaMin("geometries"),
      rendererGeometryResidencyDeltaMax: rendererDeltaMax("geometries"),
      sceneGeometryOwnershipPass,
      rendererTextureDeltaMax: rendererDeltaMax("textures"),
      frameMeanMsMax: round(Math.max(0, ...frameRows.map((frame) => frame.meanFrameMs ?? 0)), 4),
      frameP95MsMax: round(Math.max(0, ...frameRows.map((frame) => frame.p95FrameMs ?? 0)), 4),
      meanFrameDeltaMs: round(mean(comparable.map((row) => row.frame?.delta?.meanFrameMs ?? 0)), 4),
      meanWebglRenderDeltaMs: round(mean(comparable.map((row) => row.frame?.delta?.meanWebglRenderMs ?? 0)), 4),
      maxWebglRenderDeltaMs: round(Math.max(0, ...comparable.map((row) => row.frame?.delta?.meanWebglRenderMs ?? 0)), 4),
      geometryDelta,
      weldedScalarDeltaMax,
      atlasStatusPass,
      variantCensusPass,
      atlasCorrelationPass,
    },
    gateResults: {
      targetPass,
      ownershipTargetPass,
      frequencyTargetPass,
      controlsPass,
      rendererCostPass,
      sceneGeometryOwnershipPass,
      geometryPass,
      atlasStatusPass,
      variantCensusPass,
      atlasCorrelationPass,
      framePass,
    },
    controls: controlSummaries,
    views: rows,
  };
  const outputPath = path.join(outDir, "walking-surface-materials-comparison.json");
  await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outputPath, machinePass, totals: output.totals, gateResults: output.gateResults }, null, 2)}\n`);
  if (!machinePass) process.exitCode = 1;
}

async function censusMode(censusArgs) {
  const [outPath] = censusArgs;
  if (!outPath) {
    console.error("usage: tsx scripts/proof-walking-surface-materials.mjs --census <out-json>");
    process.exit(2);
  }
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const census = geometryCensus(world);
  await mkdir(path.dirname(path.resolve(outPath)), { recursive: true });
  await writeFile(outPath, `${JSON.stringify({ schemaVersion: 2, lane: LANE_ID, generatedAt: new Date().toISOString(), geometryCensus: census }, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ outPath: path.resolve(outPath), geometryCensus: census }, null, 2)}\n`);
}

async function captureMode(captureArgs) {
  const [rawUrl, outDir, label = "after"] = captureArgs;
  if (!rawUrl || !outDir) {
    console.error("usage: tsx scripts/proof-walking-surface-materials.mjs <url> <out-dir> [label]");
    process.exit(2);
  }
  if (process.env.UVA_HEAVY_VALIDATION_LOCK_HELD !== "1") {
    await acquireHeavyValidationLock();
    process.once("exit", releaseHeavyValidationLock);
  }
  await acquireBrowserProofLock();
  process.once("exit", releaseBrowserProofLock);
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const views = makeViews(world);
  const census = geometryCensus(world);
  const variantCensus = centralPaverVariantCensus(world);
  const atlasCorrelation = centralPaverAtlasCorrelationGate();

  await mkdir(outDir, { recursive: true });
  const consoleErrors = [];
  const pageErrors = [];
  const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const analysisPage = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const discoveredLandmarks = world.landmarks.map((landmark) => landmark.id);
  await page.addInitScript((landmarkIds) => {
    // Fixed proof cameras use drag-to-look. Prevent the production pointer-lock
    // click path from replacing client-coordinate drag deltas with pointer-lock
    // movement deltas, which Chromium headless does not reproduce deterministically.
    Element.prototype.requestPointerLock = function requestPointerLockProofDisabled() {};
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
  }, discoveredLandmarks);

  const proofUrl = new URL(rawUrl);
  proofUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  proofUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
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
  await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution({ enabled: true, capacity: 300, userTiming: false });
    window.__UVA_PERF__?.resetPerfAttribution();
  });
  const centralPaverAtlas = await page.evaluate(() => window.__UVA_PERF__?.getCentralPaverProofStatus?.() ?? null);

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      // Use trusted browser input rather than synthetic PointerEvents: the
      // production drag-look path depends on pointer capture/movement state
      // that synthetic events do not reproduce reliably when multiple canvases
      // (game and minimap) exist. Positive downward mouse travel lowers pitch
      // under PlayerController's sign convention.
      await page.mouse.move(640, 400);
      await page.mouse.down();
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(640, 400 + (deltaPixels * step) / steps);
      }
      await page.mouse.up();
      await page.waitForTimeout(180);
    }
    currentPitch = targetPitch;
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = collision.raycastDown(view.x, view.z, 80) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    // Let teleport-triggered lazy terrain/collision/compile work settle before
    // measuring the steady walking-frame cost. Geometry memory is additionally
    // polled to a fixed point because worker chunk/avatar resource completion is
    // asynchronous; comparing a transient 403-vs-404 count would misattribute
    // scheduler timing to this texture-only lane. This fixed-point wait reduces
    // transient scheduler noise, but the raw count remains a first-touch
    // residency diagnostic rather than logical geometry ownership evidence.
    let previousGeometryCount = -1;
    let stableGeometryReads = 0;
    for (let attempt = 0; attempt < 12 && stableGeometryReads < 2; attempt += 1) {
      await page.waitForTimeout(180);
      const geometryCount = await page.evaluate(() => window.__UVA_PERF__?.getRendererInfo?.().geometries ?? -1);
      stableGeometryReads = geometryCount === previousGeometryCount ? stableGeometryReads + 1 : 0;
      previousGeometryCount = geometryCount;
    }
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(850);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const fileStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(analysisPage, screenshot, view.crop ?? DEFAULT_CROP);
    let frameToFrame = null;
    if (view.id === "central-unit-paver-mineral-close" || view.id === "central-unit-paver-glancing-mineral") {
      await page.waitForTimeout(160);
      const frame2Filename = filename.replace(/\.png$/, "-frame2.png");
      const frame2 = await page.screenshot({ path: path.join(outDir, frame2Filename), timeout: 60000 });
      frameToFrame = {
        file: frame2Filename,
        ...(await compareScreenshotBuffers(analysisPage, screenshot, frame2, view.crop ?? DEFAULT_CROP)),
      };
    }
    let cellProbe = null;
    if (view.role === "paver-target" && view.line?.lineId) {
      const spec = chooseCentralPaverCellProbe(world, view.line.lineId, Math.min(0.68, (view.line.playerFraction ?? view.line.targetFraction) + 0.045));
      if (spec) {
        const cameraView = { x: view.x, z: view.z, yaw, pitch: view.pitch };
        const beforeProjection = projectProofPoint(spec.before, cameraView, groundY, terrain);
        const afterProjection = projectProofPoint(spec.after, cameraView, groundY, terrain);
        const samples = await sampleScreenshotPoints(analysisPage, screenshot, [beforeProjection, afterProjection]);
        const beforeSample = samples[0] ?? null;
        const afterSample = samples[1] ?? null;
        const lumaSeparation = beforeSample && afterSample ? Math.abs(afterSample.luma - beforeSample.luma) : 0;
        const meanPairLuma = beforeSample && afterSample ? (afterSample.luma + beforeSample.luma) * 0.5 : 0;
        cellProbe = {
          ...spec,
          beforeVariant: centralPaverVariantIndex(spec.beforeUnit, spec.rowIndex),
          afterVariant: centralPaverVariantIndex(spec.afterUnit, spec.rowIndex),
          beforeProjection,
          afterProjection,
          beforeSample,
          afterSample,
          lumaSeparation: round(lumaSeparation, 6),
          normalizedLumaSeparation: round(meanPairLuma > 0 ? lumaSeparation / meanPairLuma : 0, 6),
          inFrame: Boolean(beforeSample?.samples && afterSample?.samples && !beforeProjection.behind && !afterProjection.behind),
        };
      }
    }
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      geometryOwners: window.__UVA_PERF__?.getGeometryOwnerProofStatus?.() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      frameSamples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    results.push({
      id: view.id,
      role: view.role,
      note: view.note,
      file: filename,
      bytes: fileStats.size,
      x: view.x,
      z: view.z,
      targetX: view.targetX,
      targetZ: view.targetZ,
      yaw,
      pitch: view.pitch,
      groundY,
      terrainY,
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      geometryOwners: state.geometryOwners,
      quality: state.quality,
      capture: state.capture,
      frame: frameCostSummary(state.frameSamples),
      pixels,
      frameToFrame,
      cellProbe,
    });
  }
  await browser.close();

  const summary = {
    schemaVersion: 2,
    lane: LANE_ID,
    generatedAt: new Date().toISOString(),
    url: proofUrl.toString(),
    outDir: path.resolve(outDir),
    label,
    webglBackend,
    consoleErrors,
    pageErrors,
    geometryCensus: census,
    centralPaverAtlas,
    variantCensus,
    atlasCorrelation,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      frameMeanMsMax: round(Math.max(0, ...results.map((result) => result.frame.meanFrameMs)), 4),
      frameP95MsMax: round(Math.max(0, ...results.map((result) => result.frame.p95FrameMs)), 4),
    },
    views: results,
  };
  const summaryPath = path.join(outDir, `${label}-walking-surface-materials.json`);
  await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ summaryPath, totals: summary.totals, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }, null, 2)}\n`);
  if (consoleErrors.length > 0 || pageErrors.length > 0 || summary.totals.collisionViolations > 0) process.exitCode = 1;
}

if (args[0] === "--compare") {
  await compareMode(args.slice(1));
} else if (args[0] === "--census") {
  await censusMode(args.slice(1));
} else {
  await captureMode(args);
}
