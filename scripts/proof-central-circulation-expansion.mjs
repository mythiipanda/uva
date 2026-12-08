import { chromium } from "@playwright/test";
import { createHash } from "node:crypto";
import { mkdir, readFile, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { closestPointOnSegment } from "../src/game/world/geo.ts";
import { createRouteSequenceDefinitions, groundRouteSequenceFrames, planRouteSequence } from "./lib/route-sequence-proof.ts";
import { gradeTerrainForMeasuredStairs } from "../src/game/world/steps.ts";
import { createSink } from "../src/game/render/merge.ts";
import {
  circulationCurbCollisionRuns,
  circulationPointAtLateral,
  circulationSurfacePatches,
  FLAT_ROAD_RIBBON_Y,
  collectCirculationCrossSections,
  projectToCirculationSlice,
  sampleCirculationProfile,
  sampleCirculationSurface,
} from "../src/game/world/circulation-cross-section.ts";
import { pushCirculationCrossSectionTo } from "../src/game/world/circulation-cross-section-render.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir || !["before", "after"].includes(label)) {
  console.error("usage: tsx scripts/proof-central-circulation-expansion.mjs <url> <out-dir> <before|after>");
  process.exit(2);
}

const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const LOCK_OWNER = "central-circulation-expansion-v1";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const OWNER_FILE = "owner";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      await mkdir(LOCK_DIR);
      await writeFile(path.join(LOCK_DIR, OWNER_FILE), LOCK_OWNER, "utf8");
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) throw new Error("timed out waiting for /tmp/uva-browser-proof.lock");
      await sleep(1000);
    }
  }
}

async function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, OWNER_FILE);
  const owner = await readFile(ownerPath, "utf8");
  if (owner !== LOCK_OWNER) throw new Error(`browser proof lock owner mismatch: expected ${LOCK_OWNER}, got ${owner}`);
  await unlink(ownerPath);
  await rmdir(LOCK_DIR);
}

const world = gradeTerrainForMeasuredStairs(JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8")));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function yawErrorDegrees(expected, actual) {
  const degrees = Math.abs((expected - actual) * 180 / Math.PI) % 360;
  return Math.min(degrees, 360 - degrees);
}

function lineChainageFrameAt(lineId, chainage, lateralOffset = 0) {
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
  const station = Math.max(0, Math.min(length, chainage));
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
    tangent: [dx, dz],
    leftNormal: [nx, nz],
    length,
  };
}

function chainageView(id, note, lineId, playerChainage, playerLateral, targetChainage, targetLateral, pitch) {
  const player = lineChainageFrameAt(lineId, playerChainage, playerLateral);
  const target = lineChainageFrameAt(lineId, targetChainage, targetLateral);
  return {
    id,
    note,
    line: { lineId, playerChainage, playerLateral, targetChainage, targetLateral },
    x: player.x,
    z: player.z,
    targetX: target.x,
    targetZ: target.z,
    pitch,
    stabilityPair: true,
  };
}

const views = [
  chainageView(
    "hospital-curb-gutter-eye-level",
    "Hospital Drive chainage 60 right measured sidewalk looking along depressed gutter and curb face",
    "w19779352",
    60,
    -6.35,
    72,
    -4.5,
    -0.14,
  ),
  chainageView(
    "hospital-supported-crossing-ramp",
    "Hospital Drive w339395931 measured supported lowered-kerb crossing, looking across both ramp endpoints",
    "w19779352",
    8.971,
    -7.0,
    8.971,
    5.5,
    -0.18,
  ),
  chainageView(
    "hospital-east-evidence-boundary-blend",
    "Hospital Drive chainage 115 evidence boundary: legacy foreground blending into measured midblock without continuation invention",
    "w19779352",
    118,
    -5.0,
    110,
    0,
    -0.13,
  ),
  chainageView(
    "university-central-midblock-glancing",
    "University Avenue w19780202 chainage 100 measured two-sided cross-section at walking-scale glancing angle",
    "w19780202",
    100,
    -7.8,
    135,
    0,
    -0.11,
  ),
  chainageView(
    "university-west-evidence-boundary-blend",
    "University Avenue w19780202 chainage 35 start evidence boundary and legacy blend",
    "w19780202",
    31,
    -6.7,
    45,
    0,
    -0.13,
  ),
];

async function analyzeScreenshotPixels(page, screenshot) {
  const base64 = screenshot.toString("base64");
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
    const x0 = Math.floor(width * 0.1);
    const x1 = Math.ceil(width * 0.9);
    const y0 = Math.floor(height * 0.28);
    const y1 = Math.ceil(height * 0.94);
    const data = context.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    const sampleWidth = x1 - x0;
    const sampleHeight = y1 - y0;
    const luminance = new Float32Array(sampleWidth * sampleHeight);
    let samples = 0;
    let hardscapeSamples = 0;
    let paleMineralSamples = 0;
    let asphaltSamples = 0;
    let darkJointSamples = 0;
    let greenSamples = 0;
    for (let y = 0; y < sampleHeight; y += 1) {
      for (let x = 0; x < sampleWidth; x += 1) {
        const offset = (y * sampleWidth + x) * 4;
        const r = (data[offset] ?? 0) / 255;
        const g = (data[offset + 1] ?? 0) / 255;
        const b = (data[offset + 2] ?? 0) / 255;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
        luminance[y * sampleWidth + x] = lum;
        samples += 1;
        const greenish = g > r * 1.03 && g > b * 1.08;
        if (greenish) {
          greenSamples += 1;
          continue;
        }
        const paleMineral = Math.min(r, g, b) > 0.24 && lum > 0.3 && Math.max(r, g, b) - Math.min(r, g, b) < 0.16;
        const asphalt = lum > 0.08 && lum < 0.34 && b >= r * 0.86 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        const darkJoint = lum > 0.045 && lum < 0.22 && Math.max(r, g, b) - Math.min(r, g, b) < 0.12;
        if (paleMineral) paleMineralSamples += 1;
        if (asphalt) asphaltSamples += 1;
        if (darkJoint) darkJointSamples += 1;
        if (paleMineral || asphalt || darkJoint) hardscapeSamples += 1;
      }
    }
    const blockSize = 8;
    let localContrastSum = 0;
    let localContrastBlocks = 0;
    for (let blockY = 0; blockY + blockSize <= sampleHeight; blockY += blockSize) {
      for (let blockX = 0; blockX + blockSize <= sampleWidth; blockX += blockSize) {
        let minimum = 1;
        let maximum = 0;
        for (let y = 0; y < blockSize; y += 1) {
          for (let x = 0; x < blockSize; x += 1) {
            const value = luminance[(blockY + y) * sampleWidth + blockX + x] ?? 0;
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
          }
        }
        localContrastSum += maximum - minimum;
        localContrastBlocks += 1;
      }
    }
    const round = (value) => Number(value.toFixed(5));
    return {
      width,
      height,
      hardscapeShare: round(samples === 0 ? 0 : hardscapeSamples / samples),
      paleMineralShare: round(samples === 0 ? 0 : paleMineralSamples / samples),
      asphaltShare: round(samples === 0 ? 0 : asphaltSamples / samples),
      darkJointShare: round(samples === 0 ? 0 : darkJointSamples / samples),
      greenShare: round(samples === 0 ? 0 : greenSamples / samples),
      localContrastMean: round(localContrastBlocks === 0 ? 0 : localContrastSum / localContrastBlocks),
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
    let sum = 0;
    let changed = 0;
    let valid = 0;
    let dynamicMasked = 0;
    let dynamicShadowMasked = 0;
    const x0 = Math.floor(a.width * 0.08);
    const x1 = Math.ceil(a.width * 0.92);
    const y0 = Math.floor(a.height * 0.68);
    const y1 = Math.ceil(a.height * 0.96);
    const vegetation = (data, offset) => {
      const r = data[offset] ?? 0;
      const g = data[offset + 1] ?? 0;
      const b = data[offset + 2] ?? 0;
      return g > r * 1.04 && g > b * 1.08;
    };
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * a.width + x) * 4;
        if (vegetation(a.data, offset) || vegetation(b.data, offset)) {
          dynamicMasked += 1;
          continue;
        }
        valid += 1;
        const dr = (a.data[offset] ?? 0) - (b.data[offset] ?? 0);
        const dg = (a.data[offset + 1] ?? 0) - (b.data[offset + 1] ?? 0);
        const db = (a.data[offset + 2] ?? 0) - (b.data[offset + 2] ?? 0);
        const diff = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db));
        const sameDirection = (dr >= 0 && dg >= 0 && db >= 0) || (dr <= 0 && dg <= 0 && db <= 0);
        const deltaSpread = Math.max(dr, dg, db) - Math.min(dr, dg, db);
        const foliageShadowNoise = diff > 2 && diff <= 24 && sameDirection && deltaSpread <= 6;
        if (foliageShadowNoise) dynamicShadowMasked += 1;
        sum += diff;
        if (diff > 2 && !foliageShadowNoise) changed += 1;
      }
    }
    return {
      comparable: true,
      meanAbsChannelDifference: Number((sum / Math.max(1, valid) / 255).toFixed(6)),
      changedPixelShare: Number((changed / Math.max(1, valid)).toFixed(6)),
      isolation: "lower hardscape band y=68%-96%, x=8%-92%; green vegetation pixels and small same-direction foliage-shadow noise masked",
      dynamicMaskedPixelShare: Number((dynamicMasked / Math.max(1, valid + dynamicMasked)).toFixed(6)),
      dynamicFoliageShadowMaskedPixelShare: Number((dynamicShadowMasked / Math.max(1, valid)).toFixed(6)),
    };
  }, [before.toString("base64"), after.toString("base64")]);
}

function circulationSurfaceAtPosition(slices, x, z) {
  for (const slice of slices) {
    const projected = projectToCirculationSlice(slice, x, z);
    if (!projected) continue;
    const sample = sampleCirculationSurface(slice, projected.chainage, projected.lateral);
    if (sample) return sample;
  }
  return null;
}

function circulationConstructionCosts(slices) {
  return slices.map((slice) => {
    const sink = createSink();
    const renderCost = pushCirculationCrossSectionTo(slice, () => sink);
    return {
      activationId: slice.activationId,
      assemblyId: slice.assembly.id,
      chainageStartMeters: slice.startChainage,
      chainageEndMeters: slice.endChainage,
      measuredTriangles: renderCost.triangles,
      constructionDrawCalls: renderCost.drawCalls,
      collisionSurfacePatches: circulationSurfacePatches(slice).length,
      collisionCurbSegments: circulationCurbCollisionRuns(slice).reduce((sum, run) => sum + Math.max(0, run.points.length - 1), 0),
    };
  });
}

function totalConstructionCost(costs) {
  return {
    measuredTriangles: costs.reduce((sum, cost) => sum + cost.measuredTriangles, 0),
    constructionDrawCalls: costs.reduce((sum, cost) => sum + cost.constructionDrawCalls, 0),
    collisionSurfacePatches: costs.reduce((sum, cost) => sum + cost.collisionSurfacePatches, 0),
    collisionCurbSegments: costs.reduce((sum, cost) => sum + cost.collisionCurbSegments, 0),
  };
}

function activationInventoryWorld(slices) {
  return (world.circulation?.assemblies ?? []).map((assembly) => {
    const slice = slices.find((candidate) => candidate.assembly.id === assembly.id);
    return {
      id: assembly.id,
      roadLineId: assembly.roadLineId,
      chainageStartMeters: assembly.chainageStartMeters,
      chainageEndMeters: assembly.chainageEndMeters,
      runtimeActivation: slice?.activationId ?? "inactive-compiled-evidence-only",
      runtimeGeometry: slice ? "measured-cross-section-active" : "none",
      runtimeCollision: slice ? "measured-cross-section-active" : "none",
      crossingLineIds: assembly.crossings.map((crossing) => crossing.lineId),
      insufficientReasons: assembly.insufficientReasons ?? [],
    };
  });
}

function curbCapsuleHitsForContract(slice, x, z, radius, bottomY, topY, contract) {
  const runs = circulationCurbCollisionRuns(slice, contract.maximumStep, contract.walkableTopClearance, contract.honorActivationStep);
  const hits = [];
  for (const [runIndex, run] of runs.entries()) {
    for (let index = 0; index < run.points.length - 1; index += 1) {
      const a = run.points[index];
      const b = run.points[index + 1];
      const groundA = terrain.sampleHeight(a.x, a.z);
      const groundB = terrain.sampleHeight(b.x, b.z);
      const height = (groundA + a.topOffset + groundB + b.topOffset) / 2;
      const bottom = Math.min(groundA + a.bottomOffset, groundB + b.bottomOffset);
      if (!(bottomY < height && topY > bottom)) continue;
      const halfWidth = Math.max(a.halfWidth, b.halfWidth);
      const reach = radius + halfWidth;
      const close = closestPointOnSegment(x, z, a.x, a.z, b.x, b.z);
      if (close.d2 < reach * reach) hits.push(`${slice.activationId}:${run.side}-curb-${runIndex}-${index}`);
    }
  }
  return hits;
}

function circulationCurbCollisionNecessityEvidence(slices) {
  const university = slices.find((slice) => slice.line.id === "w19780202");
  if (!university) return { pass: false, reason: "University central slice unavailable" };
  const contracts = {
    priorCoarseNoClearance: { maximumStep: 1, walkableTopClearance: 0, honorActivationStep: false },
    coarseWithClearance: { maximumStep: 1, walkableTopClearance: 0.005, honorActivationStep: false },
    fineNoClearance: { maximumStep: 1, walkableTopClearance: 0, honorActivationStep: true },
    selectiveFineWithClearance: { maximumStep: 1, walkableTopClearance: 0.005, honorActivationStep: true },
  };
  const definition = createRouteSequenceDefinitions(world).find((candidate) => candidate.proofRole === "jpj-arena-arrival");
  const plan = planRouteSequence(world, definition);
  const grounded = groundRouteSequenceFrames(world, collision, plan.frames);
  const rows = [];
  for (const frame of grounded) {
    const bottomY = frame.groundY + 0.03;
    const topY = frame.groundY + 1.95;
    const hits = Object.fromEntries(Object.entries(contracts).map(([name, contract]) => [
      name,
      curbCapsuleHitsForContract(university, frame.x, frame.z, 0.62, bottomY, topY, contract),
    ]));
    if (Object.values(hits).some((contractHits) => contractHits.length > 0)) {
      rows.push({
        routeFrameIndex: frame.index,
        x: frame.x,
        z: frame.z,
        groundY: frame.groundY,
        capsuleBottomY: bottomY,
        capsuleTopY: topY,
        hits,
      });
    }
  }

  const obstructionProbes = [];
  const profile = sampleCirculationProfile(university, 105);
  for (const side of ["left", "right"]) {
    const lateral = side === "left"
      ? profile.leftEdgeOffset + profile.curbTopWidth / 2
      : -profile.rightEdgeOffset - profile.curbTopWidth / 2;
    const [x, z] = circulationPointAtLateral(profile, lateral);
    const feetY = terrain.sampleHeight(x, z) + FLAT_ROAD_RIBBON_Y;
    const circleHits = collision.resolveCircle(x, z, 0.24, feetY).map((hit) => hit.id);
    obstructionProbes.push({
      side,
      chainageMeters: 105,
      x,
      z,
      feetY,
      radius: 0.24,
      circleHits,
      pass: circleHits.some((id) => id.includes(`${side}-curb`)),
    });
  }

  const count = (name) => rows.reduce((sum, row) => sum + row.hits[name].length, 0);
  const priorFalsePositiveCount = count("priorCoarseNoClearance");
  const coarseWithClearanceFalsePositiveCount = count("coarseWithClearance");
  const fineNoClearanceFalsePositiveCount = count("fineNoClearance");
  const selectiveFalsePositiveCount = count("selectiveFineWithClearance");
  return {
    pass: priorFalsePositiveCount > 0 && coarseWithClearanceFalsePositiveCount > 0 && fineNoClearanceFalsePositiveCount > 0 && selectiveFalsePositiveCount === 0 && obstructionProbes.every((probe) => probe.pass),
    routeId: plan.id,
    routeProofRole: definition.proofRole,
    probeRadius: 0.62,
    capsuleBottomOffset: 0.03,
    capsuleTopOffset: 1.95,
    contracts: {
      priorCoarseNoClearance: { chainageStepMeters: 1, walkableTopClearance: 0, activationStepHonored: false, falsePositiveCount: priorFalsePositiveCount },
      coarseWithClearance: { chainageStepMeters: 1, walkableTopClearance: 0.005, activationStepHonored: false, falsePositiveCount: coarseWithClearanceFalsePositiveCount },
      fineNoClearance: { chainageStepMeters: 0.5, walkableTopClearance: 0, activationStepHonored: true, falsePositiveCount: fineNoClearanceFalsePositiveCount },
      selectiveFineWithClearance: { chainageStepMeters: 0.5, walkableTopClearance: 0.005, activationStepHonored: true, falsePositiveCount: selectiveFalsePositiveCount },
    },
    affectedRoutePositions: rows,
    trueCurbObstructionProbes: obstructionProbes,
  };
}

function centralCirculationProbes(slices) {
  const hospital = slices.find((slice) => slice.line.id === "w19779352");
  const university = slices.find((slice) => slice.line.id === "w19780202");
  if (!hospital || !university) return [{ id: "central-slices-active", pass: false, reason: "Hospital or University runtime slice unavailable" }];
  const hospitalProfile = sampleCirculationProfile(hospital, 60);
  const universityProfile = sampleCirculationProfile(university, 105);
  const hospitalCenter = sampleCirculationSurface(hospital, 60, 0);
  const hospitalRightSidewalk = sampleCirculationSurface(hospital, 60, -hospitalProfile.rightEdgeOffset - hospitalProfile.curbTopWidth - 0.55);
  const hospitalUnsupportedLeft = sampleCirculationSurface(hospital, 60, hospitalProfile.leftEdgeOffset + hospitalProfile.curbTopWidth + 0.55);
  const universityLeftSidewalk = sampleCirculationSurface(university, 105, universityProfile.leftEdgeOffset + universityProfile.curbTopWidth + 0.45);
  const universityRightSidewalk = sampleCirculationSurface(university, 105, -universityProfile.rightEdgeOffset - universityProfile.curbTopWidth - 0.45);
  const hospitalEnd = sampleCirculationProfile(hospital, 115);
  const universityStart = sampleCirculationProfile(university, 35);
  const universityEnd = sampleCirculationProfile(university, 175);
  const rampProfile = sampleCirculationProfile(hospital, 8.971);
  const rampLeft = sampleCirculationSurface(hospital, 8.971, rampProfile.leftEdgeOffset + rampProfile.curbTopWidth * 0.5);
  const rampRight = sampleCirculationSurface(hospital, 8.971, -rampProfile.rightEdgeOffset - rampProfile.curbTopWidth * 0.5);
  const routeProbes = [];
  for (const [model, chainages] of [[hospital, [30, 70, 110]], [university, [40, 105, 170]]]) {
    for (const chainage of chainages) {
      const profile = sampleCirculationProfile(model, chainage);
      const [cx, cz] = circulationPointAtLateral(profile, 0);
      const centerGround = collision.raycastDown(cx, cz, terrain.sampleHeight(cx, cz) + 3);
      const centerHits = collision.resolveCircle(cx, cz, 0.28, centerGround ?? 0).map((hit) => hit.id);
      const sidewalkLateral = -profile.rightEdgeOffset - profile.curbTopWidth - Math.min(0.55, profile.rightSidewalkWidth * 0.5);
      const [sx, sz] = circulationPointAtLateral(profile, sidewalkLateral);
      const sidewalkGround = collision.raycastDown(sx, sz, terrain.sampleHeight(sx, sz) + 3);
      const sidewalkHits = collision.resolveCircle(sx, sz, 0.24, sidewalkGround ?? 0).map((hit) => hit.id);
      routeProbes.push({
        lineId: model.line.id,
        chainage,
        centerGroundOffset: centerGround === null ? null : centerGround - terrain.sampleHeight(cx, cz),
        sidewalkGroundOffset: sidewalkGround === null ? null : sidewalkGround - terrain.sampleHeight(sx, sz),
        centerHits,
        sidewalkHits,
        pass: centerGround !== null && sidewalkGround !== null && centerHits.length === 0 && sidewalkHits.length === 0,
      });
    }
  }
  return [
    {
      id: "hospital-measured-cross-section-and-honest-left-omission",
      profile: {
        detailFactor: hospitalProfile.detailFactor,
        carriagewayWidthMeters: hospitalProfile.leftEdgeOffset + hospitalProfile.rightEdgeOffset,
        leftSidewalkWidth: hospitalProfile.leftSidewalkWidth,
        rightSidewalkWidth: hospitalProfile.rightSidewalkWidth,
      },
      surfaces: {
        center: hospitalCenter?.surfaceKind ?? null,
        rightSidewalk: hospitalRightSidewalk?.surfaceKind ?? null,
        unsupportedLeft: hospitalUnsupportedLeft?.surfaceKind ?? null,
      },
      pass: hospitalProfile.detailFactor === 1 &&
        Math.abs((hospitalProfile.leftEdgeOffset + hospitalProfile.rightEdgeOffset) - 9.81) < 0.03 &&
        hospitalProfile.leftSidewalkWidth === 0 &&
        hospitalProfile.rightSidewalkWidth > 2.4 &&
        hospitalCenter?.surfaceKind === "carriageway" &&
        hospitalRightSidewalk?.surfaceKind === "sidewalk" &&
        hospitalUnsupportedLeft === null,
    },
    {
      id: "hospital-measured-crossing-ramp-support",
      crossingLineIds: hospital.crossings.map((crossing) => crossing.lineId),
      rampSides: hospital.ramps.map((ramp) => ramp.side),
      heights: { left: rampLeft?.heightOffset ?? null, right: rampRight?.heightOffset ?? null },
      pass: hospital.crossings.map((crossing) => crossing.lineId).join(",") === "w339395931" &&
        hospital.ramps.filter((ramp) => ramp.crossingLineId === "w339395931").map((ramp) => ramp.side).sort().join(",") === "left,right" &&
        (rampLeft?.heightOffset ?? 1) < 0.19 &&
        (rampRight?.heightOffset ?? 1) < 0.19,
    },
    {
      id: "university-central-measured-two-sided-cross-section",
      profile: {
        detailFactor: universityProfile.detailFactor,
        carriagewayWidthMeters: universityProfile.leftEdgeOffset + universityProfile.rightEdgeOffset,
        leftSidewalkWidth: universityProfile.leftSidewalkWidth,
        rightSidewalkWidth: universityProfile.rightSidewalkWidth,
      },
      surfaces: {
        leftSidewalk: universityLeftSidewalk?.surfaceKind ?? null,
        rightSidewalk: universityRightSidewalk?.surfaceKind ?? null,
      },
      pass: universityProfile.detailFactor === 1 &&
        Math.abs((universityProfile.leftEdgeOffset + universityProfile.rightEdgeOffset) - 12.135) < 0.03 &&
        universityProfile.leftSidewalkWidth > 1.2 &&
        universityProfile.rightSidewalkWidth > 1.5 &&
        universityLeftSidewalk?.surfaceKind === "sidewalk" &&
        universityRightSidewalk?.surfaceKind === "sidewalk" &&
        university.crossings.length === 0,
    },
    {
      id: "evidence-boundary-detail-factor-zero",
      detailFactors: {
        hospitalEnd: hospitalEnd.detailFactor,
        universityStart: universityStart.detailFactor,
        universityEnd: universityEnd.detailFactor,
      },
      pass: hospitalEnd.detailFactor === 0 && universityStart.detailFactor === 0 && universityEnd.detailFactor === 0,
    },
    {
      id: "collision-free-central-route-probes",
      probes: routeProbes,
      pass: routeProbes.every((probe) => probe.pass),
    },
    {
      id: "w341713427-remains-inactive-compiled-evidence",
      pass: slices.every((slice) => slice.line.id !== "w341713427") &&
        (world.circulation?.assemblies ?? []).some((assembly) => assembly.roadLineId === "w341713427") &&
        (world.circulation?.assemblies ?? []).find((assembly) => assembly.roadLineId === "w341713427")?.insufficientReasons?.includes("vertical-profile-unmeasured") === true,
    },
  ];
}

async function fileDigest(relativePath) {
  const data = await readFile(path.join(process.cwd(), relativePath));
  return { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
}

await mkdir(outDir, { recursive: true });
await acquireBrowserProofLock();
let browser;
let runtimeCollision;
try {
  const consoleErrors = [];
  const pageErrors = [];
  // Build the view/grounding oracle from the exact world artifact served by the
  // target preview. This keeps exact-parent before evidence honest: positions
  // inside newly activated corridors correctly stand on the parent's legacy
  // walking surface rather than being judged against the lane's future curb solver.
  const runtimeWorldResponse = await fetch(new URL("/data/world.json", url));
  if (!runtimeWorldResponse.ok) throw new Error(`failed to fetch runtime world.json from ${url}: ${runtimeWorldResponse.status}`);
  const runtimeWorldBuffer = Buffer.from(await runtimeWorldResponse.arrayBuffer());
  const runtimeWorld = gradeTerrainForMeasuredStairs(JSON.parse(runtimeWorldBuffer.toString("utf8")));
  const runtimeBinResponse = await fetch(new URL("/data/world.bin", url));
  if (!runtimeBinResponse.ok) throw new Error(`failed to fetch runtime world.bin from ${url}: ${runtimeBinResponse.status}`);
  const runtimeBinBuffer = Buffer.from(await runtimeBinResponse.arrayBuffer());
  runtimeCollision = createCollisionSystem(runtimeWorld);
  const runtimeTerrain = createTerrainSampler(runtimeWorld.terrain);
  const runtimeWorldData = {
    "public/data/world.json": { bytes: runtimeWorldBuffer.length, sha256: createHash("sha256").update(runtimeWorldBuffer).digest("hex") },
    "public/data/world.bin": { bytes: runtimeBinBuffer.length, sha256: createHash("sha256").update(runtimeBinBuffer).digest("hex") },
  };
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const proofDiscoveredLandmarkIds = (world.landmarks ?? []).map((landmark) => landmark.id);
  await page.addInitScript((landmarkIds) => {
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: landmarkIds,
        foundMarks: [],
      },
    }));
    // Proof-only progression preseed: first-discovery celebration particles must not
    // contaminate fixed composition evidence. Production progression code is unchanged.
    window.localStorage.setItem("uva-simulator:save", JSON.stringify({
      version: 5,
      savedAt: "2026-01-01T00:00:00.000Z",
      progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
      gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
    }));
  }, proofDiscoveredLandmarkIds);

  const proofUrl = `${url}${url.includes("?") ? "&" : "?"}uvaProofHideLocalAvatar=1`;
  await page.goto(proofUrl, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  const hasProofCaptureState = await page.evaluate(() => typeof window.__UVA_PERF__?.getProofCaptureState === "function");
  if (!hasProofCaptureState) throw new Error(`preview does not expose the proof capture hook; refusing stale/wrong build: ${url}`);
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
        // Use a touch-type drag rather than mouse/pointer-lock input. Synthetic mouse
        // PointerEvents do not carry meaningful movementX/Y once pointer lock engages,
        // while touch drags deterministically use client-coordinate deltas and never
        // request pointer lock in KeyboardMouseInput.
        const touchPointer = { bubbles: true, pointerId: 77, pointerType: "touch", isPrimary: true, clientX: startX };
        canvas.dispatchEvent(new globalThis.PointerEvent("pointerdown", { ...touchPointer, button: 0, clientY: startY }));
        const steps = 8;
        for (let step = 1; step <= steps; step += 1) {
          globalThis.dispatchEvent(new globalThis.PointerEvent("pointermove", { ...touchPointer, clientY: startY + (delta * step) / steps }));
        }
        globalThis.dispatchEvent(new globalThis.PointerEvent("pointerup", { ...touchPointer, button: 0, clientY: startY + delta }));
      }, { delta: deltaPixels });
      await page.waitForTimeout(160);
    }
    currentPitch = targetPitch;
  }

  const runtimeCirculationSlices = collectCirculationCrossSections(world);
  const results = [];
  for (const [index, view] of views.entries()) {
    const terrainY = runtimeTerrain.sampleHeight(view.x, view.z);
    const groundY = runtimeCollision.raycastDown(view.x, view.z, terrainY + 3) ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await setPitch(view.pitch);
    await page.waitForTimeout(4600);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    const screenshot = await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
    const screenshotStats = await stat(path.join(outDir, filename));
    const pixels = await analyzeScreenshotPixels(page, screenshot);
    await page.waitForTimeout(520);
    const stabilityFilename = filename.replace(".png", "-stability-b.png");
    const second = await page.screenshot({ path: path.join(outDir, stabilityFilename), timeout: 60000, fullPage: false });
    const stability = {
      firstFile: filename,
      secondFile: stabilityFilename,
      separationMs: 520,
      comparison: await compareScreenshots(page, screenshot, second),
    };
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = runtimeCollision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = runtimeCollision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const circulationSurface = circulationSurfaceAtPosition(runtimeCirculationSlices, view.x, view.z);
    const horizontalError = state.player ? Math.hypot(state.player.x - view.x, state.player.z - view.z) : Infinity;
    const groundError = state.player ? Math.abs(state.player.y - groundY) : Infinity;
    const viewYawErrorDegrees = state.player ? yawErrorDegrees(yaw, state.player.yaw) : Infinity;
    const hardscapeMinimum = view.id.includes("boundary") ? 0.055 : 0.09;
    const checks = {
      teleportHorizontalOk: horizontalError <= 0.05,
      groundingOk: groundError <= 0.05,
      yawOk: viewYawErrorDegrees <= 0.25,
      collisionOk: circleHits.length === 0 && capsuleHits.length === 0,
      screenshotBytesOk: screenshotStats.size > 20 * 1024,
      rendererOk: Boolean(state.renderer && state.renderer.calls > 0 && state.renderer.triangles > 0),
      hardscapeShareOk: pixels.hardscapeShare >= hardscapeMinimum,
      greenShareOk: pixels.greenShare <= 0.80,
    };
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      bytes: screenshotStats.size,
      line: view.line,
      x: view.x,
      z: view.z,
      terrainY,
      groundY,
      yaw,
      pitch: view.pitch,
      targetX: view.targetX,
      targetZ: view.targetZ,
      horizontalError,
      groundError,
      yawErrorDegrees: viewYawErrorDegrees,
      circulationSurface: circulationSurface ? {
        assemblyId: circulationSurface.assemblyId,
        activationId: circulationSurface.activationId,
        chainage: circulationSurface.chainage,
        lateralOffset: circulationSurface.lateralOffset,
        surfaceKind: circulationSurface.surfaceKind,
        heightOffset: circulationSurface.heightOffset,
        collisionClass: circulationSurface.collisionClass,
        provenance: circulationSurface.provenance,
      } : null,
      hardscapeMinimum,
      checks,
      viewOk: Object.values(checks).every(Boolean),
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
      proofCapture: state.proofCapture,
      pixels,
      stability,
    });
  }

  const curbCollisionNecessity = circulationCurbCollisionNecessityEvidence(runtimeCirculationSlices);
  const curbCollisionNecessityOk = curbCollisionNecessity.pass;

  // Exact-parent baseline cost includes the three pre-existing active controls
  // but excludes the two newly activated central-corridor expansion slices. Use
  // the same lane measurement code for both sides so the delta is apples-to-apples.
  const constructionCostSlices = label === "before"
    ? runtimeCirculationSlices.filter((slice) => slice.line.id !== "w19779352" && slice.line.id !== "w19780202")
    : runtimeCirculationSlices;
  const constructionCosts = circulationConstructionCosts(constructionCostSlices);
  const constructionTotals = totalConstructionCost(constructionCosts);
  const probes = label === "after" ? centralCirculationProbes(runtimeCirculationSlices) : [];
  const probesOk = label === "before" ? true : probes.every((probe) => probe.pass);
  const proofStateOk = results.every((result) => result.proofCapture?.proofHideLocalAvatar === true && result.proofCapture?.localAvatarGroupVisible === false);
  const stabilityOk = results.every((result) => result.stability.comparison.comparable && result.stability.comparison.changedPixelShare <= 0.001 && result.stability.comparison.meanAbsChannelDifference <= 0.0005);
  const viewGatesOk = results.every((result) => result.viewOk);
  const constructionBudgetOk = constructionTotals.measuredTriangles <= 10500 && constructionTotals.constructionDrawCalls === 0 && constructionTotals.collisionSurfacePatches <= 430 && constructionTotals.collisionCurbSegments <= 1400;
  const sourceWorldData = {
    "public/data/world.json": await fileDigest("public/data/world.json"),
    "public/data/world.bin": await fileDigest("public/data/world.bin"),
  };
  const worldData = runtimeWorldData;

  let beforeComparison = null;
  let comparisonGatesOk = true;
  if (label === "after") {
    const beforeSummary = JSON.parse(await readFile(path.join(outDir, "before-central-circulation-expansion-proof.json"), "utf8"));
    const beforeViews = new Map(beforeSummary.views.map((view) => [view.id, view]));
    const viewComparisons = results.map((afterView) => {
      const beforeView = beforeViews.get(afterView.id);
      if (!beforeView) return { id: afterView.id, comparable: false, reason: "missing-before-view" };
      const rendererTrianglesDelta = (afterView.renderer?.triangles ?? 0) - (beforeView.renderer?.triangles ?? 0);
      const rendererCallsDelta = (afterView.renderer?.calls ?? 0) - (beforeView.renderer?.calls ?? 0);
      const rendererGeometriesDelta = (afterView.renderer?.geometries ?? 0) - (beforeView.renderer?.geometries ?? 0);
      return {
        id: afterView.id,
        comparable: true,
        beforeFile: beforeView.file,
        afterFile: afterView.file,
        rendererCallsBefore: beforeView.renderer?.calls ?? null,
        rendererCallsAfter: afterView.renderer?.calls ?? null,
        rendererCallsDelta,
        rendererTrianglesBefore: beforeView.renderer?.triangles ?? null,
        rendererTrianglesAfter: afterView.renderer?.triangles ?? null,
        rendererTrianglesDelta,
        rendererGeometriesBefore: beforeView.renderer?.geometries ?? null,
        rendererGeometriesAfter: afterView.renderer?.geometries ?? null,
        rendererGeometriesDelta,
        rendererCostBoundOk: rendererTrianglesDelta <= 14000 && rendererCallsDelta <= 20,
        screenshotBytesBefore: beforeView.bytes,
        screenshotBytesAfter: afterView.bytes,
        hardscapeShareBefore: beforeView.pixels.hardscapeShare,
        hardscapeShareAfter: afterView.pixels.hardscapeShare,
        hardscapeShareDelta: afterView.pixels.hardscapeShare - beforeView.pixels.hardscapeShare,
      };
    });
    const beforeTotals = beforeSummary.constructionTotals;
    beforeComparison = {
      beforeLabel: beforeSummary.label,
      beforeGeneratedAt: beforeSummary.generatedAt,
      views: viewComparisons,
      constructionTotalsBefore: beforeTotals,
      constructionTotalsAfter: constructionTotals,
      constructionTotalsDelta: {
        measuredTriangles: constructionTotals.measuredTriangles - beforeTotals.measuredTriangles,
        constructionDrawCalls: constructionTotals.constructionDrawCalls - beforeTotals.constructionDrawCalls,
        collisionSurfacePatches: constructionTotals.collisionSurfacePatches - beforeTotals.collisionSurfacePatches,
        collisionCurbSegments: constructionTotals.collisionCurbSegments - beforeTotals.collisionCurbSegments,
      },
      worldDataBefore: beforeSummary.worldData,
      worldDataAfter: worldData,
      rendererCostBounds: "per-view triangles delta <= +14000 and calls delta <= +20; merged construction drawCalls must remain zero",
    };
    comparisonGatesOk = viewComparisons.every((comparison) => comparison.comparable && comparison.rendererCostBoundOk);
  }

  const summary = {
    schemaVersion: 1,
    label,
    generatedAt: new Date().toISOString(),
    url,
    browserLaunchArgs: VULKAN_ARGS,
    proofLockOwner: LOCK_OWNER,
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && viewGatesOk && proofStateOk && stabilityOk && probesOk && constructionBudgetOk && comparisonGatesOk && curbCollisionNecessityOk,
    totals: {
      views: results.length,
      viewGateFailures: results.filter((result) => !result.viewOk).length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      proofStateFailures: proofStateOk ? 0 : 1,
      stabilityFailures: stabilityOk ? 0 : 1,
      circulationProbeFailures: probes.filter((probe) => !probe.pass).length,
    },
    gates: { viewGatesOk, proofStateOk, stabilityOk, probesOk, constructionBudgetOk, comparisonGatesOk, curbCollisionNecessityOk },
    constructionCosts,
    constructionTotals,
    activationInventory: activationInventoryWorld(runtimeCirculationSlices),
    activeMeasuredChainageMeters: constructionCostSlices.reduce((sum, slice) => sum + slice.endChainage - slice.startChainage, 0),
    worldData,
    sourceWorldData,
    beforeComparison,
    circulationProbes: probes,
    curbCollisionNecessity,
    views: results,
    consoleErrors,
    pageErrors,
  };
  await writeFile(path.join(outDir, `${label}-central-circulation-expansion-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
  await browser.close();
  browser = null;
  process.stdout.write(`${JSON.stringify({ ok: summary.ok, totals: summary.totals, gates: summary.gates, constructionTotals, activeMeasuredChainageMeters: summary.activeMeasuredChainageMeters, outDir }, null, 2)}\n`);
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  collision.dispose();
  runtimeCollision?.dispose();
  await releaseBrowserProofLock();
}
