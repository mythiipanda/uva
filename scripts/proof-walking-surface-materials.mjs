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
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "centwalkmat2-unit-paver-ownership-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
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
          const data = context.getImageData(x, y, 1, 1).data;
          r += data[0] ?? 0;
          g += data[1] ?? 0;
          b += data[2] ?? 0;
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
    for (let y = 1; y < height - 1; y += 1) {
      for (let x = 1; x < width - 1; x += 1) {
        const center = y * width + x;
        const gx = ((luminance[center + 1] ?? 0) - (luminance[center - 1] ?? 0)) * 0.5;
        const gy = ((luminance[center + width] ?? 0) - (luminance[center - width] ?? 0)) * 0.5;
        gradientSum += Math.hypot(gx, gy);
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
        count += 1;
      }
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / Math.max(1, count) / 255).toFixed(6)),
      changedPixelShare: Number((changed / Math.max(1, count)).toFixed(6)),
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
      },
      cellProbe: afterView.cellProbe ?? null,
    });
  }
  await browser.close();

  const comparable = rows.filter((row) => row.pixelChange?.comparable);
  const targetRows = comparable.filter((row) => row.role === "paver-target");
  const controlRows = comparable.filter((row) => row.role === "strict-control");
  const rendererDeltaMax = (key) => Math.max(0, ...comparable.map((row) => row.renderer?.delta?.[key] ?? 0));
  const rendererDeltaMin = (key) => Math.min(0, ...comparable.map((row) => row.renderer?.delta?.[key] ?? 0));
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
    indicesHashChanged: geometryAfter.indicesSha256 !== geometryBefore.indicesSha256,
    canonicalPositionsHashChanged: geometryAfter.canonicalPositionsSha256 !== geometryBefore.canonicalPositionsSha256,
    canonicalNormalsHashChanged: geometryAfter.canonicalNormalsSha256 !== geometryBefore.canonicalNormalsSha256,
  } : null;
  // CENTWALKMAT2 intentionally moves only existing target joint vertices and
  // narrows those same ribbons, so position/normal hashes are diagnostic rather
  // than exact-preservation gates. The hard renderer geometry contract remains
  // exact: no mesh/material/triangle/index additions, with every vertex-scalar
  // weld-count delta reported explicitly.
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
    && geometryDelta.canonicalPositionScalarCount === 0
    && geometryDelta.canonicalNormalScalarCount === 0
    && geometryDelta.indexScalarCount === 0
    && weldedScalarDeltaMax <= 128;

  const probeRows = targetRows.map((row) => {
    const afterView = after.views.find((candidate) => candidate.id === row.id);
    const probe = afterView?.cellProbe ?? null;
    return { id: row.id, probe };
  }).filter((row) => row.probe?.inFrame);
  const probeSeparations = probeRows.map((row) => row.probe.normalizedLumaSeparation ?? 0);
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
    projectedCellProbeCount: probeRows.length,
    meanProjectedCellSeparation: round(mean(probeSeparations), 6),
    minProjectedCellSeparation: round(probeSeparations.length ? Math.min(...probeSeparations) : 0, 6),
    maxProjectedCellSeparation: round(probeSeparations.length ? Math.max(...probeSeparations) : 0, 6),
  };
  const targetPass = targetRows.length >= 4
    && probeRows.length >= 3
    && targetMetrics.minProjectedCellSeparation >= 0.006
    && targetMetrics.maxProjectedCellSeparation <= 0.18
    && targetMetrics.meanBroadLowFrequencyRatio <= 1.02
    && targetMetrics.maxBroadLowFrequencyRatio <= 1.08
    && targetMetrics.darkWarmShareRatio <= 0.8
    && targetMetrics.meanLumaRatio >= 0.9
    && targetMetrics.meanLumaRatio <= 1.1
    && targetMetrics.warmMeanLumaRatio >= 0.9
    && targetMetrics.warmMeanLumaRatio <= 1.1
    && targetMetrics.meanLumaStdRatio <= 1.6
    && targetMetrics.meanWarmStdRatio <= 1.6;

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
  const rendererCostPass = comparable.length >= 9
    && rendererDeltaMax("calls") === 0
    && rendererDeltaMin("calls") === 0
    && rendererDeltaMax("triangles") === 0
    && rendererDeltaMin("triangles") === 0
    && rendererDeltaMax("geometries") === 0
    && rendererDeltaMin("geometries") === 0
    && rendererDeltaMax("textures") === 0
    && rendererDeltaMin("textures") === 0
    && rendererDeltaMax("programs") === 0
    && rendererDeltaMin("programs") === 0;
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
      paverTargets: "at least 4 target views; at least 3 projected adjacent-cell probes with bounded nonzero normalized separation (0.006-0.18); broad 64px low-frequency energy does not increase materially; near-black warm share falls to at most 80% of baseline; target mean crop luminance stays within ±10%; no >1.6x contrast/noise blowup",
      strictControls: "at least 5; crop meanAbsChannelDifference <=0.0015, changedPixelShare <=0.025, mean luma drift <=1.5%, hue/chroma drift <=0.01",
      rendererCost: "per-view draw calls, triangles, geometries, textures, and programs exactly unchanged; static mesh/material census exactly unchanged and no lighting files or scene-light construction are touched",
      geometryCensus: "mesh/material/triangle/index-scalar counts exactly unchanged; position/normal/color weld scalar deltas explicitly reported and bounded to <=128 floats per attribute (the observed metadata-only +84 floats = 28 extra welded vertices, about 1KiB across three attributes, while joint-only geometry is -6 floats); position/normal hash changes from intentional target joint edits are diagnostic",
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
      rendererTextureDeltaMax: rendererDeltaMax("textures"),
      frameMeanMsMax: round(Math.max(0, ...frameRows.map((frame) => frame.meanFrameMs ?? 0)), 4),
      frameP95MsMax: round(Math.max(0, ...frameRows.map((frame) => frame.p95FrameMs ?? 0)), 4),
      geometryDelta,
      weldedScalarDeltaMax,
    },
    gateResults: {
      targetPass,
      controlsPass,
      rendererCostPass,
      geometryPass,
      framePass,
    },
    weldedVertexScalarExplanation: "Affine paver metadata is intentionally nonconstant vertex color, so float interpolation order can defeat the pre-existing color-aware weld at a small number of terrain-conformance seam vertices. Variant census isolates the cause: metadata-only +84 scalars per position/normal/color attribute (28 vertices, about 1KiB total across the three arrays); joint-width/lift-only is -6 scalars. Triangles, indices, meshes, materials, and canonical triangle-order scalar counts remain exactly unchanged.",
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
  await acquireBrowserProofLock();
  process.once("exit", releaseBrowserProofLock);
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  const collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  const views = makeViews(world);
  const census = geometryCensus(world);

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
    // measuring the steady walking-frame cost. The screenshot is taken from the
    // same settled interval, so visual and frame evidence describe one state.
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__UVA_PERF__?.resetPerfAttribution());
    await page.waitForTimeout(850);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const fileStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(analysisPage, screenshot, view.crop ?? DEFAULT_CROP);
    let cellProbe = null;
    if (view.role === "paver-target" && view.line?.lineId) {
      const spec = chooseCentralPaverCellProbe(world, view.line.lineId, Math.min(0.68, (view.line.playerFraction ?? view.line.targetFraction) + 0.08));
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
      quality: state.quality,
      capture: state.capture,
      frame: frameCostSummary(state.frameSamples),
      pixels,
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
