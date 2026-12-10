import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { inflateSync } from "node:zlib";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { herringbonePaverSample, LAWN_COLONNADE_HERRINGBONE_MODEL, scanLawnColonnadeOpeningRhythm } from "../src/game/world/landmarks/lawn.ts";
import { axisCoords, axisPoint, lawnAxis } from "../src/game/world/lawn.ts";
import {
  buildLawnSection,
  colonnadeBrickSupportHeight,
  colonnadeStripEdgesAt,
  colonnadeStripPositionAt,
  colonnadeTerraceStairRectangles,
} from "../src/game/world/lawn-section.ts";
import { pointInPolygon } from "../src/game/world/geo.ts";
import { collectMeasuredStairRuns } from "../src/game/world/steps.ts";
import { buildTerrain } from "../src/game/world/terrain.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import {
  UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
  UVA_PROOF_HIDE_NPCS_QUERY_PARAM,
} from "../src/lib/interface.ts";

const [url, outDir, label = "after", baselinePath = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-lawn-terrace.mjs <url> <out-dir> [label] [baseline-proof-json]");
  process.exit(2);
}

const LANE_ID = "lawnreveal1-opening-depth";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const MAX_SETTLE_DRIFT_METERS = 0.05;
const EXACT_BASELINE_COSTS = { lawnTriangles: 22_812, herringboneTriangles: 1_375, combinedTriangles: 24_187, combinedMeshes: 2 };
const MAX_COMBINED_LAWN_TRIANGLES = EXACT_BASELINE_COSTS.combinedTriangles;
const TARGET_COMBINED_LAWN_TRIANGLES = 24_047;
const RENDERER_DELTA_BOUNDS = { maxAdditionalCallsPerView: 0, maxAdditionalTrianglesPerView: 0 };
const FRAME_TIME_BOUNDS = { maxMeanFrameMs: 10, maxP95FrameMs: 14 };
const COLONNADE_INTERIOR_PIXEL_REGIONS = {
  shadedCeiling: [500, 130, 850, 330],
  deepShadedFloorWallContact: [250, 570, 720, 850],
  foregroundShadedColumn: [1010, 200, 1300, 900],
  // Fixed sunlit outdoor control visible through the bright colonnade opening.
  // It must remain comparatively stable while shaded regions lift.
  sunlitOpenEdgeControl: [930, 500, 1010, 590],
};
let lockHeld = false;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function acquireBrowserProofLock(timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      lockHeld = true;
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > timeoutMs) {
        let owner = "unknown";
        try { owner = readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim(); } catch { /* diagnostics */ }
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(750);
    }
  }
}
function releaseBrowserProofLock() {
  if (!lockHeld) return;
  try {
    const ownerPath = path.join(LOCK_DIR, "owner");
    if (readFileSync(ownerPath, "utf8").trim() === LANE_ID) {
      unlinkSync(ownerPath);
      rmdirSync(LOCK_DIR);
    }
  } catch { /* never disturb a replacement/foreign lock */ }
  lockHeld = false;
}
process.once("exit", releaseBrowserProofLock);

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Minimal deterministic PNG RGB decoder for fixed proof statistics. The
 * Playwright proof screenshots are non-interlaced 8-bit PNGs; supporting only
 * truecolor/truecolor-alpha keeps this audit helper narrow and dependency-free. */
function decodePngRgb(buffer) {
  const signature = "89504e470d0a1a0a";
  if (buffer.subarray(0, 8).toString("hex") !== signature) throw new Error("not a PNG screenshot");
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`unsupported proof PNG format width=${width} height=${height} bitDepth=${bitDepth} colorType=${colorType} interlace=${interlace}`);
  }
  const bytesPerPixel = colorType === 6 ? 4 : 3;
  const stride = width * bytesPerPixel;
  const inflated = inflateSync(Buffer.concat(idat));
  const pixels = Buffer.alloc(width * height * 3);
  let sourceOffset = 0;
  let prior = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = inflated[sourceOffset];
    const raw = inflated.subarray(sourceOffset + 1, sourceOffset + 1 + stride);
    sourceOffset += 1 + stride;
    const row = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
      const up = prior[x] ?? 0;
      const upLeft = x >= bytesPerPixel ? prior[x - bytesPerPixel] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = Math.floor((left + up) / 2);
      else if (filter === 4) predictor = paethPredictor(left, up, upLeft);
      else if (filter !== 0) throw new Error(`unsupported PNG filter ${filter}`);
      row[x] = (raw[x] + predictor) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const source = x * bytesPerPixel;
      const target = (y * width + x) * 3;
      pixels[target] = row[source];
      pixels[target + 1] = row[source + 1];
      pixels[target + 2] = row[source + 2];
    }
    prior = row;
  }
  return { width, height, pixels };
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function pngRegionStats(filePath, region) {
  const [x0, y0, x1, y1] = region;
  const { width, height, pixels } = decodePngRgb(readFileSync(filePath));
  const channels = [[], [], []];
  const xEnd = Math.min(x1, width);
  const yEnd = Math.min(y1, height);
  for (let y = Math.max(0, y0); y < yEnd; y += 1) {
    for (let x = Math.max(0, x0); x < xEnd; x += 1) {
      const index = (y * width + x) * 3;
      channels[0].push(pixels[index]);
      channels[1].push(pixels[index + 1]);
      channels[2].push(pixels[index + 2]);
    }
  }
  const count = channels[0].length;
  if (!count) throw new Error(`empty pixel region ${region.join(",")} in ${filePath}`);
  const mean = channels.map((values) => Number((values.reduce((sum, value) => sum + value, 0) / count).toFixed(2)));
  const medians = channels.map((values) => Number(median(values).toFixed(2)));
  return { region, count, mean, median: medians };
}

function colonnadePixelStats(imagePath, baselineImagePath = null) {
  const regions = {};
  for (const [name, region] of Object.entries(COLONNADE_INTERIOR_PIXEL_REGIONS)) {
    const after = pngRegionStats(imagePath, region);
    const before = baselineImagePath ? pngRegionStats(baselineImagePath, region) : null;
    regions[name] = {
      ...after,
      before: before ? { mean: before.mean, median: before.median } : null,
      deltaMean: before ? after.mean.map((value, index) => Number((value - before.mean[index]).toFixed(2))) : null,
      deltaMedian: before ? after.median.map((value, index) => Number((value - before.median[index]).toFixed(2))) : null,
    };
  }
  return regions;
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);
const axis = lawnAxis(world);
const section = buildLawnSection(world, terrain);
if (!axis || !section) throw new Error("missing Lawn axis/section");

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}
function axisXZ(t, l) {
  const [x, z] = axisPoint(axis, t, l);
  return { x, z, axisT: t, axisL: l };
}
function meshAndTriangleCost(object) {
  if (!object) return null;
  let meshes = 0;
  let triangles = 0;
  object.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles) };
}
function lawnCosts() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const lawn = meshAndTriangleCost(result.group.getObjectByName("landmark-the-lawn"));
  const herringbone = meshAndTriangleCost(result.group.getObjectByName("lawn-colonnade-herringbone-floors"));
  result.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  return {
    lawn,
    herringbone,
    combinedTriangles: (lawn?.triangles ?? 0) + (herringbone?.triangles ?? 0),
    combinedMeshes: (lawn?.meshes ?? 0) + (herringbone?.meshes ?? 0),
  };
}

function colonnadeMachineProof() {
  const support = { samples: 0, missing: 0, maxError: 0, violations: 0, excludedStairOwned: 0 };
  const measuredStairPolygons = collectMeasuredStairRuns(world, terrain).runs.flatMap((run) => [
    ...run.supportCells.map((cell) => cell.points),
    ...run.rampPieces.map((piece) => piece.points),
  ]);
  const terraceStairRectangles = colonnadeTerraceStairRectangles(section);
  for (const side of [-1, 1]) {
    const model = section.colonnadeStrips[side];
    if (!model) continue;
    for (let t = Math.max(59, model.minT + 0.2); t < Math.min(176, model.maxT - 0.2); t += 0.75) {
      const edges = colonnadeStripEdgesAt(model, t);
      if (!edges) continue;
      for (const fraction of [0.08, 0.3, 0.55, 0.85]) {
        const l = edges.frontL + (edges.rearL - edges.frontL) * fraction;
        const [x, z] = axisPoint(axis, t, l);
        // Brick equality is a non-stair contract. Exclude exactly the same
        // measured-stair cells/ramps and terrace throat rectangles that are
        // cut from both the rendered slab and the brick collision owner.
        if (terraceStairRectangles.some((rectangle) => t >= rectangle.minT && t <= rectangle.maxT && l >= rectangle.minL && l <= rectangle.maxL)
          || measuredStairPolygons.some((polygon) => pointInPolygon(x, z, polygon))) {
          support.excludedStairOwned += 1;
          continue;
        }
        const expected = colonnadeBrickSupportHeight(section, terrain, x, z);
        if (expected === null) { support.missing += 1; continue; }
        const actual = collision.raycastDown(x, z, expected + 1.5);
        if (actual === null) { support.missing += 1; continue; }
        const error = Math.abs(actual - expected);
        support.samples += 1;
        support.maxError = Math.max(support.maxError, error);
        if (error > 0.03) support.violations += 1;
      }
    }
  }

  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrainBuild = buildTerrain(world, chunks, materials, undefined, { hardscape: false, groundDetail: true });
  const green = { upward: 0, green: 0, mixed: 0 };
  terrainBuild.group.traverse((object) => {
    if (!object.isMesh || !object.name.includes("terrain")) return;
    const position = object.geometry.getAttribute("position");
    const color = object.geometry.getAttribute("color");
    const normal = object.geometry.getAttribute("normal");
    const index = object.geometry.index;
    if (!position || !color || !index) return;
    for (let triangle = 0; triangle < index.count; triangle += 3) {
      const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
      let x = 0, z = 0, r = 0, g = 0, b = 0, ny = 0;
      for (const id of ids) {
        x += position.getX(id) / 3; z += position.getZ(id) / 3;
        r += color.getX(id) / 3; g += color.getY(id) / 3; b += color.getZ(id) / 3;
        ny += (normal?.getY(id) ?? 1) / 3;
      }
      if (ny < 0.45 || !colonnadeStripPositionAt(section, x, z, 0)) continue;
      green.upward += 1;
      const centroidGreen = g > r * 1.08 && g > b * 1.08;
      const anyVertexGreen = ids.some((id) => color.getY(id) > color.getX(id) * 1.08 && color.getY(id) > color.getZ(id) * 1.08);
      if (centroidGreen) green.green += 1;
      if (!centroidGreen && anyVertexGreen) green.mixed += 1;
    }
  });
  materials.dispose();
  return { support, green };
}

function brickConformanceProof() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const mesh = result.group.getObjectByName("lawn-colonnade-herringbone-floors");
  const conformance = {
    samples: 0,
    maxError: 0,
    violations: 0,
    triangles: mesh?.geometry.index ? mesh.geometry.index.count / 3 : 0,
    paverInputs: { samples: 0, maxLateralError: 0, maxChainageError: 0, maxWidthError: 0, violations: 0 },
  };
  if (mesh?.geometry.index) {
    const position = mesh.geometry.getAttribute("position");
    const paverData = mesh.geometry.getAttribute("paverData");
    const index = mesh.geometry.index;
    for (let triangle = 0; triangle < index.count; triangle += 3) {
      const ids = [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
      for (const [u, v] of [[1 / 3, 1 / 3], [0.58, 0.21]]) {
        const w = 1 - u - v;
        const x = w * position.getX(ids[0]) + u * position.getX(ids[1]) + v * position.getX(ids[2]);
        const z = w * position.getZ(ids[0]) + u * position.getZ(ids[1]) + v * position.getZ(ids[2]);
        const y = w * position.getY(ids[0]) + u * position.getY(ids[1]) + v * position.getY(ids[2]);
        const error = Math.abs(y - (terrain.sampleHeight(x, z) + 0.105));
        conformance.samples += 1;
        conformance.maxError = Math.max(conformance.maxError, error);
        if (error > 0.02) conformance.violations += 1;
      }
    }
    if (paverData) {
      for (let vertex = 0; vertex < position.count; vertex += 1) {
        const coord = axisCoords(section.axis, position.getX(vertex), position.getZ(vertex));
        const side = coord.l >= 0 ? 1 : -1;
        const model = section.colonnadeStrips[side];
        if (!model) continue;
        const clampedT = Math.min(model.maxT, Math.max(model.minT, coord.t));
        const edges = colonnadeStripEdgesAt(model, clampedT);
        if (!edges) continue;
        const inward = side === 1 ? 1 : -1;
        const expectedLateral = (coord.l - edges.frontL) * inward;
        const expectedWidth = Math.abs(edges.rearL - edges.frontL);
        const lateralError = Math.abs(paverData.getX(vertex) - expectedLateral);
        const chainageError = Math.abs(paverData.getY(vertex) - coord.t);
        const widthError = Math.abs(paverData.getZ(vertex) - expectedWidth);
        conformance.paverInputs.samples += 1;
        conformance.paverInputs.maxLateralError = Math.max(conformance.paverInputs.maxLateralError, lateralError);
        conformance.paverInputs.maxChainageError = Math.max(conformance.paverInputs.maxChainageError, chainageError);
        conformance.paverInputs.maxWidthError = Math.max(conformance.paverInputs.maxWidthError, widthError);
        if (lateralError > 0.001 || chainageError > 0.001 || widthError > 0.001) conformance.paverInputs.violations += 1;
      }
    }
  }
  result.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  return conformance;
}

function paverPatternAndToneProof() {
  const widths = [];
  for (const side of [-1, 1]) {
    const model = section.colonnadeStrips[side];
    if (!model) continue;
    for (const station of model.stations) widths.push(Math.abs(station.rearL - station.frontL));
  }
  widths.sort((a, b) => a - b);
  const pick = (fraction) => widths[Math.min(widths.length - 1, Math.floor((widths.length - 1) * fraction))];
  const widthStats = {
    stations: widths.length,
    min: widths[0] ?? null,
    p10: pick(0.1),
    median: pick(0.5),
    p90: pick(0.9),
    max: widths[widths.length - 1] ?? null,
    over10PercentFromFixedWidth: widths.filter((width) => Math.abs(width / LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters - 1) > 0.1).length,
    over25PercentFromFixedWidth: widths.filter((width) => Math.abs(width / LAWN_COLONNADE_HERRINGBONE_MODEL.floorWidthMeters - 1) > 0.25).length,
  };

  const auditedWidths = [widths[0] ?? 1.800204, pick(0.5) ?? 3.063639, widths[widths.length - 1] ?? 4.477133];
  const scale = { comparisons: 0, mismatches: 0, widths: auditedWidths };
  for (const y of [31.11, 59.37, 103.19]) {
    for (let x = LAWN_COLONNADE_HERRINGBONE_MODEL.borderWidthMeters + 0.012; x < 1.48; x += 0.037) {
      const reference = herringbonePaverSample(x, y, auditedWidths[1]);
      for (const width of auditedWidths) {
        const sample = herringbonePaverSample(x, y, width);
        scale.comparisons += 1;
        if (sample.zone !== reference.zone || sample.material !== reference.material || sample.orientation !== reference.orientation || sample.brickU !== reference.brickU || sample.brickV !== reference.brickV) scale.mismatches += 1;
      }
    }
  }

  const counts = { samples: 0, finite: 0, border: 0, interior: 0, mortar: 0, brick: 0, rising: 0, falling: 0 };
  const brickLuminances = [];
  const mortarLuminances = [];
  const brickColors = new Set();
  const luminance = (color) => color[0] * 0.2126 + color[1] * 0.7152 + color[2] * 0.0722;
  for (const width of auditedWidths) {
    for (let x = 0.004; x < width - 0.002; x += 0.031) {
      for (let y = 59.02; y < 62.8; y += 0.043) {
        const sample = herringbonePaverSample(x, y, width);
        counts.samples += 1;
        if (sample.color.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 255)) counts.finite += 1;
        counts[sample.zone] += 1;
        counts[sample.material] += 1;
        if (sample.orientation === "rising") counts.rising += 1;
        if (sample.orientation === "falling") counts.falling += 1;
        if (sample.material === "brick") {
          brickLuminances.push(luminance(sample.color));
          brickColors.add(sample.color.map((channel) => channel.toFixed(1)).join(","));
        } else {
          mortarLuminances.push(luminance(sample.color));
        }
      }
    }
  }
  const mean = (values) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  const tone = {
    brickMeanLuminanceSrgb: mean(brickLuminances),
    mortarMeanLuminanceSrgb: mean(mortarLuminances),
    brickMinLuminanceSrgb: Math.min(...brickLuminances),
    brickMaxLuminanceSrgb: Math.max(...brickLuminances),
    distinctBrickColors: brickColors.size,
    mortarBelowBrick: mean(mortarLuminances) < mean(brickLuminances),
    mortarAbovePriorNearBlackRange: mean(mortarLuminances) > 78,
    brickVariationRestrained: Math.max(...brickLuminances) - Math.min(...brickLuminances) < 70,
  };
  const orientationTotal = counts.rising + counts.falling;
  const patternValid = counts.finite === counts.samples && counts.interior > counts.border && counts.mortar > 0 && counts.mortar < counts.brick * 0.45
    && orientationTotal > 0 && counts.rising / orientationTotal > 0.3 && counts.rising / orientationTotal < 0.7;
  return { widthStats, scale, counts, orientationBalance: orientationTotal ? counts.rising / orientationTotal : null, tone, patternValid };
}

function colonnadeEdgeRelationshipProof() {
  const result = { stations: 0, columnInsetMin: Infinity, columnInsetMax: -Infinity, frontEdgeSamples: 0, projectedColumnCentersOutsideStrip: 0 };
  for (const side of [-1, 1]) {
    const model = section.colonnadeStrips[side];
    if (!model) continue;
    const inward = side === 1 ? 1 : -1;
    for (const station of model.stations) {
      const inset = (station.columnCenterL - station.frontL) * inward;
      result.stations += 1;
      result.columnInsetMin = Math.min(result.columnInsetMin, inset);
      result.columnInsetMax = Math.max(result.columnInsetMax, inset);
      if (inset < -0.001) result.projectedColumnCentersOutsideStrip += 1;
    }
    for (let t = Math.max(59, model.minT + 0.2); t < Math.min(176, model.maxT - 0.2); t += 0.75) {
      const edges = colonnadeStripEdgesAt(model, t);
      if (!edges) continue;
      result.frontEdgeSamples += 1;
      // Samples lawnward of this measured front edge are outside owned covered
      // walking-floor construction. The existing zero-green scan above remains
      // the intrusion gate inside ownership; this relationship scan only checks
      // that the measured column line remains inside the brick datum.
      if ((edges.columnCenterL - edges.frontL) * inward < -0.001) result.projectedColumnCentersOutsideStrip += 1;
    }
  }
  if (!Number.isFinite(result.columnInsetMin)) result.columnInsetMin = null;
  if (!Number.isFinite(result.columnInsetMax)) result.columnInsetMax = null;
  return result;
}

// Canonical fixed Academical proof positions. The east interior pair uses the
// exact visual-proof-matrix plan coordinates in LAWN_AXIS_FIXED_VIEW_FRAME;
// the Lawn-axis and Pavilion V entries use the canonical walking-scale matrix positions.
const lawnLandmark = world.landmarks.find((landmark) => landmark.id === "the-lawn");
const frame = { ux: -0.3916348343665067, uz: 0.9201207293125826, vx: 0.9201207293125826, vz: 0.3916348343665067 };
const planPoint = (u, v) => ({
  x: lawnLandmark.position[0] + u * frame.ux + v * frame.vx,
  z: lawnLandmark.position[1] + u * frame.uz + v * frame.vz,
});
const eastPlayer = planPoint(-110.03402732322184, 30.64818271876066);
const eastTarget = planPoint(-54.07402732322184, 30.64818271876066);
const terrace = (id, pt, pl, tt, tl, note) => {
  const player = axisXZ(pt, pl);
  const target = axisXZ(tt, tl);
  return { id, note, ...player, targetX: target.x, targetZ: target.z };
};
const views = [
  { id: "lawn-axis", note: "canonical Lawn axis composition regression view", x: -66.11435545133666, z: 156.07282529143617, targetX: -11.561233007535423, targetZ: 44.55514897281432 },
  { id: "pavilion-v-colonnade", note: "canonical Pavilion V colonnade walking-scale regression view", x: -40.167823088404205, z: 101.20830722097458, targetX: -33.0, targetZ: 104.0 },
  { id: "east-lawn-colonnade-interior", note: "exact fixed covered colonnade interior: continuous brick/subgrade without green intrusion", ...eastPlayer, targetX: eastTarget.x, targetZ: eastTarget.z, fixedPlan: { playerPlanU: -110.03402732322184, playerPlanV: 30.64818271876066, targetPlanU: -54.07402732322184, targetPlanV: 30.64818271876066 } },
  terrace("first-terrace-overview", 91, -10, 104, 29, "LAWN terrace proof position: first terrace overview"),
  terrace("second-terrace-east-stair", 174.9, 31.8, 170.7, 31.8, "LAWN terrace proof position: second terrace east stair"),
  terrace("second-terrace-centerline", 166.2, 0, 171.8, 0, "LAWN terrace proof position: second terrace centerline"),
  terrace("lower-terrace-sequence", 205, 0, 245, 28, "LAWN terrace proof position: lower terrace sequence"),
  terrace("colonnade-clipped-floor", 158, 32.1, 172.5, 31.75, "LAWN terrace proof position: colonnade clipped floor"),
  // Lane-specific close readability views are appended after the inherited
  // regression sequence so renderer-memory deltas for the baseline-matched
  // views are not contaminated by a different lazy-load visitation order.
  terrace("east-single-bay-frontal", 155.07, 29.75, 155.07, 32.9, "LAWNREVEAL1 close frontal paired door/shuttered-window bay centered in a column gap"),
  terrace("east-glancing-reveal", 118.7, 31.18, 123.2, 32.95, "LAWNREVEAL1 glancing beveled reveal and deep backing view"),
];

function frameCostSummary(samples) {
  const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const pick = (values, fraction) => values.length === 0 ? null : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))];
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  return { sampleCount: samples.length, meanFrameMs: durations.length ? Number((sum(durations) / durations.length).toFixed(3)) : null, p95FrameMs: pick(durations, 0.95), maxFrameMs: durations.length ? durations[durations.length - 1] : null };
}
function loadBaseline() {
  if (!baselinePath) return null;
  try { return JSON.parse(readFileSync(baselinePath, "utf8")); }
  catch (error) { throw new Error(`could not read baseline proof ${baselinePath}: ${error.message}`); }
}

await mkdir(outDir, { recursive: true });
const baseline = loadBaseline();
const costs = lawnCosts();
const openingRhythm = scanLawnColonnadeOpeningRhythm(world, terrain);
const machine = colonnadeMachineProof();
const brickConformance = brickConformanceProof();
const paverProof = paverPatternAndToneProof();
const edgeRelationship = colonnadeEdgeRelationshipProof();
const openingRhythmViolation = openingRhythm.bayCount !== 90 || openingRhythm.doorCount !== 90 || openingRhythm.shutteredWindowCount !== 90
  || openingRhythm.pairedCount !== 90 || openingRhythm.columnCount !== 115 || openingRhythm.unsupportedTransomCount !== 0
  || openingRhythm.roomMassPunctureCount !== 0 || openingRhythm.coplanarDuplicateTrimCount !== 0 || openingRhythm.minDoorWindowGapMeters <= 0
  || openingRhythm.minAssemblyGapMeters <= 0
  || openingRhythm.doorPanelScan?.centerVerticalStileCueCountPerDoor !== 1
  || openingRhythm.doorPanelScan?.horizontalRailCueCountPerDoor !== 2
  || openingRhythm.doorPanelScan?.rowCount !== 3
  || openingRhythm.doorPanelScan?.columnCount !== 2
  || openingRhythm.doorPanelScan?.panelCount !== 6
  || !(openingRhythm.revealDepthScan?.glazingBackingOffsetBeyondPriorMeters >= 0.02)
  || !(openingRhythm.revealDepthScan?.glazingToTrimPhysicalSeparationMeters >= 0.085)
  || !(openingRhythm.revealDepthScan?.doorLeafToTrimPhysicalSeparationMeters >= 0.06);
const costDelta = {
  lawnTriangles: costs.lawn.triangles - EXACT_BASELINE_COSTS.lawnTriangles,
  herringboneTriangles: costs.herringbone.triangles - EXACT_BASELINE_COSTS.herringboneTriangles,
  combinedTriangles: costs.combinedTriangles - EXACT_BASELINE_COSTS.combinedTriangles,
};
const costViolation = costs.combinedTriangles > MAX_COMBINED_LAWN_TRIANGLES || costs.herringbone?.triangles !== EXACT_BASELINE_COSTS.herringboneTriangles
  || costs.combinedMeshes !== EXACT_BASELINE_COSTS.combinedMeshes || costs.herringbone?.meshes !== 1 || costs.lawn?.meshes !== 1;

await acquireBrowserProofLock();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("console", (msg) => { if (msg.type() === "error") consoleErrors.push(msg.text()); });
page.on("pageerror", (error) => pageErrors.push(error.message));
const landmarkIds = (world.landmarks ?? []).map((landmark) => landmark.id);
await page.addInitScript((ids) => {
  HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
  window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
    version: 2,
    state: {
      settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
      customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
      discoveredLandmarks: ids,
      foundMarks: [],
    },
  }));
  // Proof-only preseed suppresses first-discovery celebration particles.
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 5,
    savedAt: "2026-01-01T00:00:00.000Z",
    progress: { discoveredLandmarks: ids, betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
}, landmarkIds);

const captureUrl = new URL(url);
captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
captureUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
await menuButton.click({ timeout: 60000 });
await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
await page.waitForTimeout(1800);
await page.evaluate(() => {
  window.__UVA_PERF__?.configurePerfAttribution({ enabled: true, capacity: 240, userTiming: false });
  window.__UVA_PERF__?.resetPerfAttribution();
});
const webgl = await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl");
  const extension = gl?.getExtension("WEBGL_debug_renderer_info");
  return extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : "unavailable";
});

const results = [];
for (const [index, view] of views.entries()) {
  const terrainY = terrain.sampleHeight(view.x, view.z);
  const supportY = colonnadeBrickSupportHeight(section, terrain, view.x, view.z) ?? terrainY;
  const raycastGroundY = collision.raycastDown(view.x, view.z, supportY + 2.5);
  const groundY = raycastGroundY ?? supportY;
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  // Teleporting can synchronously compile/upload newly visible materials and
  // geometry. Exclude that one-shot settle work from the steady fixed-view
  // frame-cost gate, then measure a fixed post-settle interval. Collision and
  // settle-position gates still use the teleported
  // position itself, so this does not weaken traversal or support validation.
  await page.waitForTimeout(1500);
  await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
  await page.waitForTimeout(1500);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    frameSamples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.36, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.36, groundY + 0.03, groundY + 1.75).map((hit) => hit.id);
  const supportDelta = raycastGroundY === null ? null : raycastGroundY - supportY;
  const collisionViolation = raycastGroundY === null || Math.abs(supportDelta) > 0.03 || circleHits.length > 0 || capsuleHits.length > 0;
  const settleDrift = state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) : null;
  const settlePositionViolation = settleDrift === null || settleDrift > MAX_SETTLE_DRIFT_METERS;
  const baselineView = baseline?.views?.find((candidate) => candidate.id === view.id) ?? baseline?.views?.[index] ?? null;
  const rendererBaseline = baselineView?.renderer ?? null;
  const rendererDelta = rendererBaseline && state.renderer ? {
    calls: state.renderer.calls - rendererBaseline.calls,
    triangles: state.renderer.triangles - rendererBaseline.triangles,
    geometries: (state.renderer.geometries ?? 0) - (rendererBaseline.geometries ?? 0),
    textures: (state.renderer.textures ?? 0) - (rendererBaseline.textures ?? 0),
    programs: (state.renderer.programs ?? 0) - (rendererBaseline.programs ?? 0),
  } : null;
  const rendererCostViolation = rendererDelta !== null && (rendererDelta.calls > RENDERER_DELTA_BOUNDS.maxAdditionalCallsPerView || rendererDelta.triangles > RENDERER_DELTA_BOUNDS.maxAdditionalTrianglesPerView
    || rendererDelta.geometries > 0 || rendererDelta.textures > 0 || rendererDelta.programs > 0);
  const frameCost = frameCostSummary(state.frameSamples);
  const frameCostViolation = frameCost.meanFrameMs === null || frameCost.p95FrameMs === null
    || frameCost.meanFrameMs > FRAME_TIME_BOUNDS.maxMeanFrameMs || frameCost.p95FrameMs > FRAME_TIME_BOUNDS.maxP95FrameMs;
  const baselineImagePath = baselinePath && baselineView?.file ? path.join(path.dirname(baselinePath), baselineView.file) : null;
  const pixelRegions = view.id === "east-lawn-colonnade-interior"
    ? colonnadePixelStats(path.join(outDir, filename), baselineImagePath)
    : null;
  results.push({
    id: view.id, note: view.note, file: filename,
    x: view.x, z: view.z, axisT: view.axisT ?? axisCoords(axis, view.x, view.z).t, axisL: view.axisL ?? axisCoords(axis, view.x, view.z).l,
    targetX: view.targetX, targetZ: view.targetZ, fixedPlan: view.fixedPlan ?? null,
    yaw, terrainY, supportY, groundY, raycastGroundY, supportDelta,
    collisionCircleHits: circleHits, collisionCapsuleHits: capsuleHits, collisionViolation,
    settleDrift, settlePositionViolation, rendererBaseline, rendererDelta, rendererCostViolation,
    frameCost, frameCostViolation, pixelRegions, player: state.player, renderer: state.renderer,
  });
}
await browser.close();
releaseBrowserProofLock();

const summary = {
  schemaVersion: "lawnreveal1-opening-depth-proof-v1",
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url,
  captureUrl: captureUrl.toString(),
  webgl,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && !costViolation && !openingRhythmViolation
    && captureUrl.searchParams.get(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM) === "1"
    && captureUrl.searchParams.get(UVA_PROOF_HIDE_NPCS_QUERY_PARAM) === "1"
    && machine.support.violations === 0 && machine.support.missing === 0
    && machine.green.green === 0 && machine.green.mixed === 0
    && brickConformance.violations === 0 && brickConformance.paverInputs.violations === 0
    && paverProof.scale.mismatches === 0 && paverProof.patternValid
    && paverProof.tone.mortarBelowBrick && paverProof.tone.mortarAbovePriorNearBlackRange && paverProof.tone.brickVariationRestrained
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation && !result.frameCostViolation),
  progressionNote: "The proof pre-seeds the legitimate v5 save only to suppress first-discovery celebration particles; production gameplay is unchanged.",
  proofHiddenActors: {
    localAvatarParam: UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM,
    npcsParam: UVA_PROOF_HIDE_NPCS_QUERY_PARAM,
    localAvatarHidden: captureUrl.searchParams.get(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM) === "1",
    npcsHidden: captureUrl.searchParams.get(UVA_PROOF_HIDE_NPCS_QUERY_PARAM) === "1",
  },
  browserProofLock: { path: LOCK_DIR, owner: LANE_ID, acquisition: "atomic directory creation", preview: "external strictPort production preview", vulkanArgs: VULKAN_ARGS },
  baselinePath: baselinePath || null,
  costs,
  costDelta,
  costBudget: { maxCombinedLawnTriangles: MAX_COMBINED_LAWN_TRIANGLES, targetCombinedLawnTriangles: TARGET_COMBINED_LAWN_TRIANGLES, exactBaselineCosts: EXACT_BASELINE_COSTS, expectedCombinedMeshes: EXACT_BASELINE_COSTS.combinedMeshes, rendererDeltaBounds: RENDERER_DELTA_BOUNDS, frameTimeBounds: FRAME_TIME_BOUNDS },
  costViolation,
  openingRhythm,
  openingRhythmViolation,
  machine,
  brickConformance,
  paverProof,
  edgeRelationship,
  measuredEdges: Object.fromEntries([-1, 1].map((side) => [side, {
    stationCount: section.colonnadeStrips[side]?.stations.length ?? 0,
    rangeT: [section.colonnadeStrips[side]?.minT, section.colonnadeStrips[side]?.maxT],
    t103: colonnadeStripEdgesAt(section.colonnadeStrips[side], 103),
    evidence: section.colonnadeStrips[side]?.evidence,
  }])),
  consoleErrors,
  pageErrors,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    frameCostViolations: results.filter((result) => result.frameCostViolation).length,
    maxMeanFrameMs: Math.max(...results.map((result) => result.frameCost.meanFrameMs ?? Infinity)),
    maxP95FrameMs: Math.max(...results.map((result) => result.frameCost.p95FrameMs ?? Infinity)),
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
  },
  views: results,
};
await writeFile(path.join(outDir, "proof.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ outDir, label, ok: summary.ok, views: results.length, costs, costDelta, openingRhythm, openingRhythmViolation, machine, brickConformance, paverProof, edgeRelationship, consoleErrors: consoleErrors.length, pageErrors: pageErrors.length }));
collision.dispose();
if (!summary.ok) process.exitCode = 1;
