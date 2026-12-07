import { chromium } from "@playwright/test";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { pushBuilding } from "../src/game/world/buildings.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { pointInPolygon } from "../src/game/world/geo.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import {
  measureScottStadiumFootprintConsumption,
  scottStadiumConsumptionEnvelope,
} from "../src/game/world/landmarks/scott-stadium.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { createTeleportPlanner } from "../src/game/world/teleport.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import {
  resolveCuratedViewDestination,
  VISUAL_PROOF_GATES,
  VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
} from "./lib/visual-proof-gates.ts";

const laneId = "scott-overlap-consumption-v1";
const lockPath = "/tmp/uva-browser-proof.lock";
const expectedDuplicateId = "w44528259";

function usage() {
  return "Usage: npx tsx scripts/proof-scott-overlap.mjs [url] [outdir] [--baseline=<baseline-cost-json>] [--baseline-visual=<baseline-visual-proof-matrix.json>]";
}

function parseArgs(argv) {
  const positional = [];
  let baseline = null;
  let baselineVisual = null;
  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg.startsWith("--baseline=")) baseline = arg.slice("--baseline=".length);
    else if (arg.startsWith("--baseline-visual=")) baselineVisual = arg.slice("--baseline-visual=".length);
    else positional.push(arg);
  }
  return {
    help: false,
    url: positional[0] ?? "http://localhost:4444",
    outDir: positional[1] ?? ".artifacts/scott-overlap-proof",
    baseline,
    baselineVisual,
  };
}

function round(value, digits = 4) {
  return Number(value.toFixed(digits));
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function disposeBuiltGroup(group) {
  group.traverse((object) => {
    if (object instanceof THREE.Mesh) object.geometry.dispose();
  });
  group.clear();
}

function measureOrdinaryFootprintCost(world, building) {
  const chunks = new ChunkBuilder(128);
  pushBuilding(chunks, building, createFrontageIndex(world), createTerrainSampler(world.terrain));
  const material = new THREE.MeshBasicMaterial();
  const built = chunks.build({ solid: material, water: material, window: material });
  const meshCount = built.cells.reduce((sum, cell) => sum + Object.keys(cell.meshes).length, 0);
  const result = {
    triangles: built.triangles,
    chunks: chunks.chunkCount,
    meshes: meshCount,
  };
  disposeBuiltGroup(built.group);
  material.dispose();
  return result;
}

function wallLengthInsideEnvelope(ring, envelope, sampleStep = 2) {
  let insideLength = 0;
  let totalLength = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    totalLength += length;
    if (length < 1e-6) continue;
    const pieces = Math.max(1, Math.ceil(length / sampleStep));
    const pieceLength = length / pieces;
    for (let piece = 0; piece < pieces; piece += 1) {
      const t = (piece + 0.5) / pieces;
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      if (pointInPolygon(x, z, envelope)) insideLength += pieceLength;
    }
  }
  return { insideLength, totalLength };
}

async function acquireBrowserProofLock(owner, timeoutMs = 10 * 60 * 1000) {
  const started = Date.now();
  for (;;) {
    try {
      await mkdir(lockPath);
      await writeFile(path.join(lockPath, "owner"), `${owner}\n`, "utf8");
      return async () => {
        await rm(lockPath, { recursive: true, force: true });
      };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > timeoutMs) {
        let ownerText = "unknown";
        try {
          ownerText = (await readFile(path.join(lockPath, "owner"), "utf8")).trim();
        } catch {
          // Keep the timeout diagnostic non-blocking; never delete another lane's lock.
        }
        throw new Error(`timed out waiting for ${lockPath}; current owner: ${ownerText}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const cli = parseArgs(process.argv.slice(2));
if (cli.help) {
  console.log(usage());
  process.exit(0);
}

await mkdir(cli.outDir, { recursive: true });
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const scott = world.landmarks.find((landmark) => landmark.id === "scott-stadium");
if (!scott) throw new Error("scott-stadium landmark is missing from world.json");
const duplicate = world.buildings.find((building) => building.id === expectedDuplicateId);
if (!duplicate) throw new Error(`${expectedDuplicateId} is missing from world.json`);

const duplicateMatch = measureScottStadiumFootprintConsumption(duplicate, scott.position);
const consumedCandidates = world.buildings
  .filter((building) => !building.landmarkId)
  .map((building) => ({ id: building.id, kind: building.kind, match: measureScottStadiumFootprintConsumption(building, scott.position) }))
  .filter((entry) => entry.match.consume)
  .map((entry) => ({
    id: entry.id,
    kind: entry.kind,
    planWidthMeters: round(entry.match.planWidthMeters, 2),
    planDepthMeters: round(entry.match.planDepthMeters, 2),
    candidateCoverage: round(entry.match.candidateCoverage),
    envelopeCoverage: round(entry.match.envelopeCoverage),
    overlapCoefficient: round(entry.match.overlapCoefficient),
    intersectionAreaSquareMeters: round(entry.match.intersectionAreaSquareMeters, 1),
  }));

const landmarkMaterials = createWorldMaterials();
const landmarkBuild = buildLandmarks(world, landmarkMaterials);
const consumedByDetailedLandmark = landmarkBuild.consumedBuildingIds.has(expectedDuplicateId);
const consumedMetadata = landmarkBuild.group.getObjectByName("landmark-scott-stadium")?.userData.consumedMeasuredFootprints ?? [];
landmarkMaterials.dispose();

const envelope = scottStadiumConsumptionEnvelope(scott.position);
const wallLength = wallLengthInsideEnvelope(duplicate.footprint, envelope);
const ordinaryCost = measureOrdinaryFootprintCost(world, duplicate);
const renderer = createWorldRenderer(world);
const detailedScottPresent = renderer.group.getObjectByName("landmark-scott-stadium") !== undefined;
const productionTrianglesAfter = renderer.stats.triangles;
renderer.dispose();
const productionTrianglesBeforeEquivalent = productionTrianglesAfter + ordinaryCost.triangles;

let baselineComparison = null;
if (cli.baseline) {
  const baseline = JSON.parse(await readFile(cli.baseline, "utf8"));
  const actualBeforeTriangles = baseline.production?.rendererStats?.triangles ?? null;
  baselineComparison = {
    path: cli.baseline,
    actualBeforeTriangles,
    counterfactualBeforeTriangles: productionTrianglesBeforeEquivalent,
    matchesCounterfactual: actualBeforeTriangles === productionTrianglesBeforeEquivalent,
    triangleReduction: actualBeforeTriangles === null ? null : actualBeforeTriangles - productionTrianglesAfter,
  };
}

const staticProof = {
  measuredFootprint: {
    id: duplicate.id,
    kind: duplicate.kind,
    landmarkId: duplicate.landmarkId ?? null,
    heightMeters: duplicate.height,
    vertexCount: duplicate.footprint.length,
    match: {
      consume: duplicateMatch.consume,
      planWidthMeters: round(duplicateMatch.planWidthMeters, 2),
      planDepthMeters: round(duplicateMatch.planDepthMeters, 2),
      candidateAreaSquareMeters: round(duplicateMatch.candidateAreaSquareMeters, 1),
      envelopeAreaSquareMeters: round(duplicateMatch.envelopeAreaSquareMeters, 1),
      intersectionAreaSquareMeters: round(duplicateMatch.intersectionAreaSquareMeters, 1),
      candidateCoverage: round(duplicateMatch.candidateCoverage),
      envelopeCoverage: round(duplicateMatch.envelopeCoverage),
      overlapCoefficient: round(duplicateMatch.overlapCoefficient),
    },
    wallInsideDetailedEnvelope: {
      lengthMeters: round(wallLength.insideLength, 2),
      totalPerimeterMeters: round(wallLength.totalLength, 2),
      heightMeters: duplicate.height,
      verticalWallAreaSquareMetersBefore: round(wallLength.insideLength * duplicate.height, 1),
      verticalWallAreaSquareMetersAfter: consumedByDetailedLandmark ? 0 : round(wallLength.insideLength * duplicate.height, 1),
    },
  },
  consumedCandidates,
  consumedByDetailedLandmark,
  consumedMetadata,
  detailedScottPresent,
  rendererCost: {
    method: "production chunk triangles after plus exact isolated ordinary-footprint triangle cost; pushBuilding output is additive, so the sum is the unsuppressed before-equivalent",
    ordinaryFootprint: ordinaryCost,
    productionTrianglesAfter,
    productionTrianglesBeforeEquivalent,
    triangleReduction: ordinaryCost.triangles,
    percentReduction: round((ordinaryCost.triangles / productionTrianglesBeforeEquivalent) * 100, 4),
  },
  baselineComparison,
};

const staticPass =
  duplicateMatch.consume &&
  consumedCandidates.some((entry) => entry.id === expectedDuplicateId) &&
  consumedByDetailedLandmark &&
  consumedMetadata.includes(expectedDuplicateId) &&
  detailedScottPresent &&
  ordinaryCost.triangles > 0 &&
  wallLength.insideLength > 0 &&
  (baselineComparison === null || baselineComparison.matchesCounterfactual !== false);

const releaseLock = await acquireBrowserProofLock(laneId);
const consoleErrors = [];
const pageErrors = [];
let browser = null;
const browserViews = [];
let browserFailure = null;
try {
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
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
  await page.goto(cli.url, { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 120000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => typeof window.__UVA_PERF__?.teleport === "function", undefined, { timeout: 120000 });
  await page.waitForTimeout(2500);

  const collision = createCollisionSystem(world);
  const planner = createTeleportPlanner(world, collision);
  const bowlGate = VISUAL_PROOF_GATES.find((gate) => gate.id === "scott-bowl-interior");
  const views = [
    {
      id: "scott-stadium-arrival",
      destination: planner.destinationFor("scott-stadium", 0),
    },
    {
      id: "scott-bowl-interior",
      destination: bowlGate ? resolveCuratedViewDestination(bowlGate, world, collision) : null,
    },
  ];

  for (const view of views) {
    const consoleStart = consoleErrors.length;
    const pageStart = pageErrors.length;
    if (!view.destination) {
      browserViews.push({ id: view.id, pass: false, error: "no destination" });
      continue;
    }
    const destination = view.destination;
    const aimX = destination.aimX ?? destination.targetX;
    const aimZ = destination.aimZ ?? destination.targetZ;
    const yaw = yawToward(destination.x, destination.z, aimX, aimZ);
    const teleport = await page.evaluate(async ({ x, z, yaw: nextYaw, groundY }) => {
      const perf = window.__UVA_PERF__;
      if (!perf || typeof perf.teleport !== "function") return { hookAvailable: false };
      perf.teleport(x, z, nextYaw, groundY);
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
      return { hookAvailable: true, player: perf.getPlayer?.() ?? null };
    }, { x: destination.x, z: destination.z, yaw, groundY: destination.groundY });
    await page.waitForTimeout(VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS);
    const file = `${view.id}.png`;
    await page.screenshot({ path: path.join(cli.outDir, file), timeout: 60000 });
    const screenshotStats = await stat(path.join(cli.outDir, file));
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    }));
    const circleHits = collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY).length;
    const capsuleHits = collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95).length;
    const groundError = state.player ? Math.abs(state.player.y - destination.groundY) : null;
    const consoleDelta = consoleErrors.slice(consoleStart);
    const pageDelta = pageErrors.slice(pageStart);
    const pass =
      teleport.hookAvailable === true &&
      state.player !== null &&
      groundError !== null &&
      groundError <= 0.05 &&
      circleHits + capsuleHits === 0 &&
      screenshotStats.size > 20_000 &&
      (state.renderer?.triangles ?? 0) > 0 &&
      consoleDelta.length === 0 &&
      pageDelta.length === 0;
    browserViews.push({
      id: view.id,
      pass,
      screenshot: { file, bytes: screenshotStats.size },
      destination: {
        x: round(destination.x, 3),
        z: round(destination.z, 3),
        groundY: round(destination.groundY, 3),
        targetX: round(destination.targetX, 3),
        targetZ: round(destination.targetZ, 3),
        arrivalOffset: round(destination.arrivalOffset, 3),
      },
      yaw: round(yaw, 5),
      player: state.player,
      renderer: state.renderer,
      collision: { circleHits, capsuleHits, groundError },
      errors: { console: consoleDelta, page: pageDelta },
    });
  }
} catch (error) {
  browserFailure = error instanceof Error ? error.message : String(error);
} finally {
  if (browser) await browser.close();
  await releaseLock();
}

let visualBaselineComparison = null;
if (cli.baselineVisual) {
  const baselineVisual = JSON.parse(await readFile(cli.baselineVisual, "utf8"));
  visualBaselineComparison = {
    path: cli.baselineVisual,
    views: browserViews.map((after) => {
      const before = baselineVisual.views?.find((view) => view.id === after.id) ?? null;
      return {
        id: after.id,
        before: before
          ? {
            renderer: before.renderer,
            pixels: before.pixels,
            screenshotBytes: before.screenshot?.bytes ?? null,
          }
          : null,
        after: {
          renderer: after.renderer,
          screenshotBytes: after.screenshot?.bytes ?? null,
        },
        rendererTriangleDelta: before?.renderer?.triangles !== undefined && after.renderer?.triangles !== undefined
          ? before.renderer.triangles - after.renderer.triangles
          : null,
        rendererCallDelta: before?.renderer?.calls !== undefined && after.renderer?.calls !== undefined
          ? before.renderer.calls - after.renderer.calls
          : null,
      };
    }),
  };
}

const zeroConsoleErrors = consoleErrors.length === 0;
const zeroPageErrors = pageErrors.length === 0;
const browserPass = browserFailure === null && zeroConsoleErrors && zeroPageErrors && browserViews.length === 2 && browserViews.every((view) => view.pass);
const report = {
  schemaVersion: 1,
  lane: laneId,
  generatedAt: new Date().toISOString(),
  url: cli.url,
  mechanism: "two-way measured-footprint overlap consumes the ordinary source mass because the authored Scott landmark is the authoritative representation; kind and source id are not suppression inputs",
  staticPass,
  browserPass,
  pass: staticPass && browserPass,
  zeroConsoleErrors,
  zeroPageErrors,
  consoleErrors,
  pageErrors,
  browserFailure,
  staticProof,
  visualBaselineComparison,
  browserViews,
};
await writeFile(path.join(cli.outDir, "scott-overlap-proof.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({
  pass: report.pass,
  staticPass,
  browserPass,
  consumedCandidates,
  rendererCost: staticProof.rendererCost,
  baselineComparison,
  wallInsideDetailedEnvelope: staticProof.measuredFootprint.wallInsideDetailedEnvelope,
  zeroConsoleErrors,
  zeroPageErrors,
  views: browserViews.map((view) => ({ id: view.id, pass: view.pass, screenshot: view.screenshot, renderer: view.renderer })),
}, null, 2));
if (!report.pass) process.exitCode = 1;
