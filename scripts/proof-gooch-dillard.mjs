import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createGoochDillardMassingModel } from "../src/game/world/landmarks/gooch-dillard-district.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "resgd5-house-articulation";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
// Recaptured RESGD4 exact-base measurements at main commit
// 9c6d2b463086a6f5f39392a4a8ecbe5e946ed750. RESGD5 compares added house
// articulation against this continuous-measured-shell baseline rather than
// the older pre-footprint-correction nine-bar massing.
const INTEGRATION_HEAD_BASELINE_TRIANGLES = 1_246_667;
const INTEGRATION_HEAD_BASELINE_SCENE_TRIANGLES = 1_898_027;
const BASELINE_GOOCH_DILLARD_DISTRICT_TRIANGLES = 8_479;
const FIXED_VIEW_EXACT_MAIN_BASELINE = new Map([
  ["alderman-road-arrival", { calls: 107, triangles: 140_124 }],
  ["gooch-courtyard-interior", { calls: 213, triangles: 414_616 }],
  ["dillard-courtyard-connector", { calls: 91, triangles: 99_091 }],
  ["dillard-north-entry-link", { calls: 99, triangles: 115_355 }],
  ["pedestrian-path-toward-alderman", { calls: 214, triangles: 416_171 }],
  ["wide-district-context", { calls: 106, triangles: 135_202 }],
]);
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-gooch-dillard.mjs <url> <out-dir> [label]");
  process.exit(2);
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
      await sleep(1000);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) throw new Error(`refusing to release browser proof lock owned by ${owner}`);
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function meshAndTriangleCost(object) {
  if (!object) return { meshes: 0, triangles: 0, triangleBudget: null };
  let meshes = 0;
  let triangles = 0;
  object.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles), triangleBudget: object.userData.triangleBudget ?? null };
}

function sceneTriangleCost(object) {
  let triangles = 0;
  object.traverse((child) => {
    if (!child.geometry) return;
    const position = child.geometry.getAttribute("position");
    const count = child.geometry.index ? child.geometry.index.count : position?.count ?? 0;
    triangles += Math.floor(count / 3) * (child.count ?? 1);
  });
  return triangles;
}

function rendererCost(world, terrain) {
  const renderer = createWorldRenderer(world);
  const object = renderer.group.getObjectByName("landmark-gooch-dillard-district");
  const district = meshAndTriangleCost(object);
  const stats = { ...renderer.stats };
  const sceneTriangles = sceneTriangleCost(renderer.group);
  renderer.dispose();

  // A second isolated landmark build exposes the registration contract without
  // depending on chunk visibility or camera frustum state.
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const landmarkOnly = meshAndTriangleCost(landmarks.group.getObjectByName("landmark-gooch-dillard-district"));
  materials.dispose();
  const footprintMassing = createGoochDillardMassingModel(world).map((shell) => ({
    buildingId: shell.buildingId,
    measuredAreaSquareMeters: shell.measuredAreaSquareMeters,
    primaryMassingCoverageRatio: shell.primaryMassingCoverageRatio,
    primaryMassingOutsideRatio: shell.primaryMassingOutsideRatio,
    houseCount: shell.assignments.length,
    houseAssignments: shell.assignments.map((assignment) => ({
      houseKey: assignment.houseKey,
      edgeCount: assignment.edgeIndexes.length,
      runCount: assignment.runs.length,
      perimeterMeters: assignment.perimeterMeters,
      jointRevealEdgeIndex: assignment.jointRevealEdgeIndex ?? null,
    })),
  }));
  return {
    footprintMassing,
    footprintEvidenceLabels: {
      measured: "OSM ways w44528238 and w44528276 plus committed terrain lattice/courtyard areas",
      derived: "production-ring coverage ratios, facade edge assignment, roof-volume containment, collision probes, and renderer cost",
      inferredBounded: "nine-house subdivision boundaries, entries, shallow reveals, terraces, facade rhythm, and connector",
    },
    baselineIntegrationHeadTriangles: INTEGRATION_HEAD_BASELINE_TRIANGLES,
    baselineGoochDillardDistrictTriangles: BASELINE_GOOCH_DILLARD_DISTRICT_TRIANGLES,
    afterWorldTriangles: stats.triangles,
    afterSceneTriangles: sceneTriangles,
    afterWorldChunks: stats.chunks,
    baselineIntegrationHeadSceneTriangles: INTEGRATION_HEAD_BASELINE_SCENE_TRIANGLES,
    afterMinusIntegrationBaselineTriangles: stats.triangles - INTEGRATION_HEAD_BASELINE_TRIANGLES,
    afterMinusIntegrationBaselineSceneTriangles: sceneTriangles - INTEGRATION_HEAD_BASELINE_SCENE_TRIANGLES,
    districtInRenderer: district,
    districtIsolated: landmarkOnly,
    districtTriangleDeltaVsExactMain: landmarkOnly.triangles - BASELINE_GOOCH_DILLARD_DISTRICT_TRIANGLES,
  };
}

const views = [
  {
    id: "alderman-road-arrival",
    note: "Alderman Road arrival composed obliquely from the open road edge rather than through the tree row, checking walking-scale attached-house articulation, punched windows, trim, entries, and terrain-stepped foundation contact",
    x: -1120.0,
    z: 646.0,
    targetX: -1188.0,
    targetZ: 658.0,
    pitch: 0.13,
  },
  {
    id: "gooch-courtyard-interior",
    note: "interior courtyard pedestrian view angled along the measured Gooch chain, checking repetitive articulated four-floor house identities on the measured attached footprint rather than either detached bars or a featureless monolith, while preserving open courtyard scale",
    x: -1256.0,
    z: 675.0,
    targetX: -1195.0,
    targetZ: 650.0,
    pitch: 0.13,
  },
  {
    id: "dillard-courtyard-connector",
    note: "courtyard view toward the Dillard spine/south-wing connector from far enough east to avoid a close blank wall, checking terraced grade contact, entries, stairs, parapet variation, and the interior-courtyard edge",
    x: -1236.0,
    z: 704.0,
    targetX: -1298.0,
    targetZ: 735.0,
    pitch: 0.13,
  },
  {
    id: "dillard-north-entry-link",
    note: "open courtyard-edge view of the lowered Dillard north circulation link and adjoining house end, checking that connector massing reads as secondary fabric rather than a tenth residence hall",
    x: -1248.0,
    z: 664.0,
    targetX: -1285.0,
    targetZ: 630.0,
    pitch: 0.11,
  },
  {
    id: "pedestrian-path-toward-alderman",
    note: "measured pedestrian path toward the Alderman residence/road edge, checking path-scale composition, attached Gooch house articulation, entries, and collision-free walking approach",
    x: -1232.0,
    z: 706.0,
    targetX: -1158.0,
    targetZ: 675.0,
    pitch: 0.125,
  },
  {
    id: "wide-district-context",
    note: "wide context from the open southeast pedestrian edge across both measured footprints, checking the nine-building courtyard district structure, roofline variation, slope registration, and surrounding landscape scale without excessive empty foreground",
    x: -1164.0,
    z: 724.0,
    targetX: -1248.0,
    targetZ: 674.0,
    pitch: 0.14,
  },
];

await acquireBrowserProofLock();
let browser;
let collision;
let rendererForCost;
try {
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  rendererForCost = rendererCost(world, terrain);

  const consoleErrors = [];
  const pageErrors = [];
  browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.requestPointerLock = function requestPointerLockProofStub() {};
    window.localStorage.setItem("uva-simulator:interface", JSON.stringify({
      version: 2,
      state: {
        settings: { qualityPreference: "high", season: "autumn", timeOfDay: "day", sound: false, reducedMotion: true, firstPerson: true },
        customization: { displayName: "Proof", skinTone: "#C68642", shirtColor: "#E57200", pantsColor: "#232D4B", hat: "cap" },
        discoveredLandmarks: [],
        foundMarks: [],
      },
    }));
  });
  const captureUrl = new URL(url);
  captureUrl.searchParams.set(UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM, "1");
  await page.goto(captureUrl.toString(), { waitUntil: "domcontentloaded" });
  const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
  await menuButton.waitFor({ state: "visible", timeout: 90000 });
  await menuButton.click({ timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__UVA_PERF__?.getPlayer?.()), null, { timeout: 90000 });
  await page.waitForTimeout(1800);

  let currentPitch = 0;
  async function setPitch(targetPitch) {
    const deltaPixels = (currentPitch - targetPitch) / 0.0024;
    if (Math.abs(deltaPixels) >= 1) {
      const startX = 800;
      const startY = 500;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      const steps = 8;
      for (let step = 1; step <= steps; step += 1) {
        await page.mouse.move(startX, startY + (deltaPixels * step) / steps);
      }
      await page.mouse.up();
      await page.waitForTimeout(240);
    }
    currentPitch = targetPitch;
  }

  const results = [];
  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const groundY = terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(90);
    const initialPlayer = await page.evaluate(() => window.__UVA_PERF__?.getPlayer() ?? null);
    await setPitch(view.pitch);
    await page.waitForTimeout(1100);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
      proofCapture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const raycastY = collision.raycastDown(view.x, view.z, groundY + 3);
    const finalPlayer = state.player;
    const settleDrift = initialPlayer && finalPlayer ? Math.hypot(finalPlayer.x - initialPlayer.x, finalPlayer.z - initialPlayer.z) : null;
    const positionError = finalPlayer ? Math.hypot(finalPlayer.x - view.x, finalPlayer.z - view.z) : null;
    const intendedPositionExact = positionError !== null && positionError <= 0.05;
    const settleDriftWithinGate = settleDrift !== null && settleDrift <= 0.05;
    const exactMainBaseline = FIXED_VIEW_EXACT_MAIN_BASELINE.get(view.id) ?? null;
    const rendererCalls = state.renderer?.calls ?? null;
    const rendererTriangles = state.renderer?.triangles ?? null;
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      artifactPath: path.resolve(outDir, filename),
      x: view.x,
      z: view.z,
      terrainY,
      groundY,
      raycastY,
      raycastDelta: raycastY === null ? null : raycastY - groundY,
      yaw,
      pitch: view.pitch,
      targetX: view.targetX,
      targetZ: view.targetZ,
      circleHits,
      capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0 || raycastY === null || Math.abs(raycastY - groundY) > 0.03,
      initialPlayer,
      settleDrift,
      positionError,
      intendedPositionExact,
      settleDriftWithinGate,
      exactMainBaseline,
      rendererCallDeltaVsExactMain: exactMainBaseline && rendererCalls !== null ? rendererCalls - exactMainBaseline.calls : null,
      rendererTriangleDeltaVsExactMain: exactMainBaseline && rendererTriangles !== null ? rendererTriangles - exactMainBaseline.triangles : null,
      state,
    });
  }

  const maxPositiveFixedViewDrawCallDelta = Math.max(0, ...results.map((view) => view.rendererCallDeltaVsExactMain ?? 0));
  const maxFixedViewRendererTriangleIncrease = Math.max(0, ...results.map((view) => view.rendererTriangleDeltaVsExactMain ?? 0));
  const zeroCollisionViolations = results.every((view) => !view.collisionViolation);
  const intendedPositionsExact = results.every((view) => view.intendedPositionExact);
  const settleDriftWithinGate = results.every((view) => view.settleDriftWithinGate);
  const report = {
    schemaVersion: 1,
    lane: LANE_ID,
    url,
    generatedAt: new Date().toISOString(),
    chromiumArgs: VULKAN_ARGS,
    browserProofLock: { path: LOCK_DIR, ownerLane: LANE_ID, acquired: true },
    evidenceLabels: rendererForCost.footprintEvidenceLabels,
    cost: rendererForCost,
    zeroConsoleErrors: consoleErrors.length === 0,
    zeroPageErrors: pageErrors.length === 0,
    zeroCollisionViolations,
    maxPositiveFixedViewDrawCallDelta,
    maxFixedViewRendererTriangleIncrease,
    intendedPositionsExact,
    settleDriftWithinGate,
    consoleErrors,
    pageErrors,
    views: results,
  };
  await writeFile(path.join(outDir, `gooch-dillard-proof-${label}.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    zeroConsoleErrors: report.zeroConsoleErrors,
    zeroPageErrors: report.zeroPageErrors,
    zeroCollisionViolations,
    intendedPositionsExact,
    settleDriftWithinGate,
    cost: rendererForCost,
    views: results.map((view) => ({
      id: view.id,
      screenshot: view.file,
      player: view.state.player,
      drawCalls: view.state.renderer?.calls,
      triangles: view.state.renderer?.triangles,
      collisionViolation: view.collisionViolation,
      settleDrift: view.settleDrift,
      positionError: view.positionError,
    })),
  }, null, 2));
  if (consoleErrors.length > 0 || pageErrors.length > 0 || !zeroCollisionViolations || !intendedPositionsExact || !settleDriftWithinGate) process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  collision?.dispose?.();
  releaseBrowserProofLock();
}
