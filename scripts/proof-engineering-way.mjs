import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { pushBuilding } from "../src/game/world/buildings.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import { ENGINEERING_WAY_FACADE_OWNERSHIP, engineeringWayEntrancePlacement } from "../src/game/world/engineering-way-facade-ownership.ts";

const [url, outDir, label = "after", baselineReportPath = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-engineering-way.mjs <url> <out-dir> [label] [baseline-report-json]");
  process.exit(2);
}

const LANE_ID = "engfac1-chemical-entry";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
let lockHeld = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
        try { owner = readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim(); } catch { /* diagnostic only */ }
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
  } catch {
    // Never disturb a replacement/foreign lock; rmdir only succeeds when empty.
  }
  lockHeld = false;
}
process.once("exit", releaseBrowserProofLock);

const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "thornton-courtyard-approach",
    note: "matched Thornton courtyard walking composition; existing arched-entry hierarchy, axial brick path, turf, benches, and planting contact must remain intact",
    x: -570.5,
    z: 294.3,
    targetX: -589,
    targetZ: 286,
  },
  {
    id: "wilsdorf-engineering-way-walk",
    note: "matched Wilsdorf entrance view; curtain-wall/precast stair composition and grounded threshold must remain intact while Chemical/Jesser context becomes continuous",
    x: -655,
    z: 261,
    targetX: -676.9,
    targetZ: 252,
  },
  {
    id: "olsson-entry-sequence",
    note: "matched Engineering Way approach to Olsson's raised portico and stair; existing portico, sash rhythm, and stair contact must remain intact",
    x: -610,
    z: 446,
    targetX: -612,
    targetZ: 424,
  },
  {
    id: "chemical-courtyard-threshold",
    note: "new Chemical Engineering passage/entrance context on the measured footway approach; checks exact measured entrance anchoring, preserved opening rhythm, conflict-free plinth contact, and restrained recessed threshold",
    x: -675,
    z: 249,
    targetX: -665.8,
    targetZ: 240.2,
  },
  {
    id: "jesser-materials-corridor-gap",
    note: "new Jesser/Materials Science corridor continuity view between Chemical, Wilsdorf, and MAE; checks measured entrance and non-monolithic grade contact",
    x: -677,
    z: 257,
    targetX: -672.6,
    targetZ: 262,
  },
  {
    id: "mae-east-corridor-rhythm",
    note: "new Mechanical/Aerospace east corridor view; checks long measured facade continuity, preserved opening rhythm, conflict-free base-course segmentation and corridor scale",
    x: -648,
    z: 337,
    targetX: -657,
    targetZ: 341,
  },
  {
    id: "mae-south-entry-sequence",
    note: "new Mechanical/Aerospace south entry sequence along the measured OSM footway; checks exact entry anchors, recessed thresholds, local terrain contact, grounded thresholds, and walking composition",
    x: -674.2,
    z: 302.7,
    targetX: -663.6,
    targetZ: 305.1,
  },
  {
    id: "mae-small-north-context",
    note: "north MAE/Small corridor context; checks secondary measured entrances and consistent walking-scale brick/precast/glass hierarchy without unsupported ornament",
    x: -693.3,
    z: 360.4,
    targetX: -688.1,
    targetZ: 357.2,
  },
];

const MAX_SETTLE_DRIFT_METERS = 0.05;
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsAcrossMatchedViews: 0,
  maxAdditionalTrianglesPerView: 250,
};
// Measured directly from the exact 968a763 base: Thornton 2180, Olsson 1423,
// Wilsdorf 1064. The lane may add at most 6000 triangles beyond that clean
// exact-base corridor total while preserving those existing identities.
const EXACT_BASE_EXISTING_TRIANGLES = 2180 + 1423 + 1064;
const MAX_COMBINED_CORRIDOR_GROWTH = 6000;
const EXISTING_COST_GATES = {
  "landmark-thornton-hall": 3500,
  "landmark-olsson-hall": 2500,
  "landmark-wilsdorf-hall": 3000,
};
// Chemical, paired Wilsdorf courtyard fabric, Jesser, and MAE detail are
// emitted into their existing ordinary chunk sinks; no new landmark object or
// per-building mesh is created.
const NEW_COST_GATES = {};
const EXACT_BASE_ORDINARY_TRIANGLES = { "w44528542": 294, "w44528451": 508, "w44528421": 370, "w44528393": 312 };
const ORDINARY_TRIANGLE_BUDGETS = { "w44528542": 500, "w44528451": 600, "w44528421": 700, "w44528393": 550 };
function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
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
  return {
    meshes,
    triangles: Math.round(triangles),
    triangleBudget: object.userData.triangleBudget ?? null,
    features: object.userData.features ?? null,
  };
}

function productionRing(building) {
  const ring = ensureCCW(building.footprint);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  return simplifyRing(ring, Math.min(0.5, Math.max(0.15, halfWidth * 0.04)));
}

function entranceAnchorEvidence() {
  return ENGINEERING_WAY_FACADE_OWNERSHIP.flatMap((spec) => {
    const building = world.buildings.find((candidate) => candidate.id === spec.buildingId);
    if (!building) return [];
    const ring = productionRing(building);
    return spec.entrances.map((anchor) => {
      const placement = engineeringWayEntrancePlacement(spec, anchor, ring);
      const x = placement.edge.mx + placement.edge.ux * placement.along + placement.edge.nx * placement.outward;
      const z = placement.edge.mz + placement.edge.uz * placement.along + placement.edge.nz * placement.outward;
      const exteriorPlaneErrorMeters = Math.hypot(x - anchor.x, z - anchor.z);
      const footprintVertexDistanceMeters = Math.min(...building.footprint.map(([vx, vz]) => Math.hypot(vx - anchor.x, vz - anchor.z)));
      return {
        buildingId: spec.buildingId,
        nodeId: anchor.osmNodeId,
        x: anchor.x,
        z: anchor.z,
        edgeIndex: placement.edge.index,
        alongMeters: placement.along,
        outwardResidualMeters: placement.outward,
        exteriorPlaneErrorMeters,
        footprintVertexDistanceMeters,
        withinTolerance: exteriorPlaneErrorMeters <= 0.05 && footprintVertexDistanceMeters <= 0.05,
      };
    });
  });
}

function ordinaryBuildingCosts() {
  const frontage = createFrontageIndex(world);
  return Object.fromEntries(Object.keys(EXACT_BASE_ORDINARY_TRIANGLES).map((id) => {
    const building = world.buildings.find((candidate) => candidate.id === id);
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, building, frontage, terrain);
    const triangles = chunks.snapshotSinks().reduce((total, snapshot) => total + snapshot.sink.triangleCount, 0);
    const meshSlots = chunks.snapshotSinks().map((snapshot) => snapshot.slot).sort();
    return [id, {
      triangles,
      meshSlots,
      exactBaseTriangles: EXACT_BASE_ORDINARY_TRIANGLES[id],
      deltaFromExactBase: triangles - EXACT_BASE_ORDINARY_TRIANGLES[id],
      budget: ORDINARY_TRIANGLE_BUDGETS[id],
      withinBudget: triangles <= ORDINARY_TRIANGLE_BUDGETS[id],
    }];
  }));
}

function landmarkCosts() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const names = [...Object.keys(EXISTING_COST_GATES), ...Object.keys(NEW_COST_GATES)];
  const costs = Object.fromEntries(names.map((name) => [name, meshAndTriangleCost(result.group.getObjectByName(name))]));
  materials.dispose();
  return costs;
}

function landmarkCostEvidence(costs) {
  const rows = [];
  let violationCount = 0;
  for (const [name, maximum] of Object.entries(EXISTING_COST_GATES)) {
    const cost = costs[name];
    const violation = !cost || cost.meshes !== 2 || cost.triangles > maximum;
    if (violation) violationCount += 1;
    rows.push({ name, role: "existing-preserved", maximum, cost, violation });
  }
  for (const [name, maximum] of Object.entries(NEW_COST_GATES)) {
    const cost = costs[name];
    const missingAllowedInBefore = label === "before" && !cost;
    // A before run may be driven by the candidate proof script while serving
    // the exact-base browser build; landmark construction cost is therefore
    // enforced only in the after run, never inferred from the probe's local source.
    const violation = label === "before" ? false : !cost || cost.meshes !== 2 || cost.triangles > maximum;
    if (violation) violationCount += 1;
    rows.push({ name, role: "new-corridor-completion", maximum, cost, missingAllowedInBefore, violation });
  }
  const combinedTriangles = rows.reduce((total, row) => total + (row.cost?.triangles ?? 0), 0);
  const combinedGrowth = combinedTriangles - EXACT_BASE_EXISTING_TRIANGLES;
  const combinedViolation = label !== "before" && combinedGrowth > MAX_COMBINED_CORRIDOR_GROWTH;
  if (combinedViolation) violationCount += 1;
  return {
    rows,
    exactBaseExistingTriangles: EXACT_BASE_EXISTING_TRIANGLES,
    combinedTriangles,
    combinedGrowthOverExactBase: combinedGrowth,
    maxCombinedGrowthAllowed: MAX_COMBINED_CORRIDOR_GROWTH,
    combinedViolation,
    violationCount,
  };
}

function frameCostSummary(samples) {
  const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const pick = (values, fraction) => values.length === 0 ? null : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))];
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  return {
    sampleCount: samples.length,
    meanFrameMs: durations.length ? Number((sum(durations) / durations.length).toFixed(3)) : null,
    p95FrameMs: pick(durations, 0.95),
    maxFrameMs: durations.length ? durations[durations.length - 1] : null,
  };
}

await mkdir(outDir, { recursive: true });
const costs = landmarkCosts();
const ordinaryCosts = ordinaryBuildingCosts();
const landmarkCostGates = landmarkCostEvidence(costs);
const entranceAnchors = entranceAnchorEvidence();
const entranceAnchorViolations = entranceAnchors.filter((anchor) => !anchor.withinTolerance).length;
const ordinaryCostViolations = Object.values(ordinaryCosts).filter((cost) => !cost.withinBudget).length;
const ordinaryCombinedGrowth = Object.values(ordinaryCosts).reduce((total, cost) => total + cost.deltaFromExactBase, 0);
let baselineViews = null;
if (baselineReportPath) {
  const baseline = JSON.parse(await readFile(baselineReportPath, "utf8"));
  baselineViews = new Map(baseline.views.map((view) => [view.id, view]));
}

await acquireBrowserProofLock();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

const proofDiscoveredLandmarkIds = (world.landmarks ?? []).map((landmark) => landmark.id);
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
    version: 5,
    savedAt: "2026-01-01T00:00:00.000Z",
    progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
}, proofDiscoveredLandmarkIds);

const proofUrl = new URL(url);
proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
proofUrl.searchParams.set("uvaProofHideNpcs", "1");
await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
await menuButton.click({ timeout: 60000 });
await page.waitForTimeout(2500);
await page.evaluate(() => {
  window.__UVA_PERF__?.configurePerfAttribution({ enabled: true, capacity: 240, userTiming: false });
  window.__UVA_PERF__?.resetPerfAttribution();
});

const results = [];
for (const [index, view] of views.entries()) {
  const groundY = terrain.sampleHeight(view.x, view.z);
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
    window.__UVA_PERF__?.resetPerfAttribution();
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1000);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    world: window.__UVA_PERF__?.getWorldInfo() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
    frameSamples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const raycastGroundY = collision.raycastDown(view.x, view.z, 80);
  const roofDelta = raycastGroundY === null ? null : raycastGroundY - groundY;
  const collisionViolation = raycastGroundY === null || Math.abs(roofDelta) > 0.03 || circleHits.length > 0 || capsuleHits.length > 0;
  const settleDriftX = state.player ? state.player.x - view.x : null;
  const settleDriftZ = state.player ? state.player.z - view.z : null;
  const settleDrift = settleDriftX === null || settleDriftZ === null ? null : Math.hypot(settleDriftX, settleDriftZ);
  const settlePositionViolation = settleDrift === null || settleDrift > MAX_SETTLE_DRIFT_METERS;
  const baseline = baselineViews?.get(view.id) ?? null;
  const rendererDelta = baseline ? {
    calls: (state.renderer?.calls ?? 0) - (baseline.renderer?.calls ?? 0),
    triangles: (state.renderer?.triangles ?? 0) - (baseline.renderer?.triangles ?? 0),
  } : { calls: 0, triangles: 0 };
  const rendererCostViolation = Boolean(baseline)
    && (rendererDelta.calls > RENDERER_DELTA_BOUNDS.maxAdditionalCallsAcrossMatchedViews
      || rendererDelta.triangles > RENDERER_DELTA_BOUNDS.maxAdditionalTrianglesPerView);
  results.push({
    id: view.id,
    note: view.note,
    file: filename,
    x: view.x,
    z: view.z,
    groundY,
    yaw,
    targetX: view.targetX,
    targetZ: view.targetZ,
    raycastGroundY,
    roofDelta,
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation,
    settleDriftX,
    settleDriftZ,
    settleDrift,
    settlePositionViolation,
    baselineMatched: Boolean(baseline),
    rendererDelta,
    rendererCostViolation,
    frameCost: frameCostSummary(state.frameSamples),
    player: state.player,
    world: state.world,
    renderer: state.renderer,
  });
}

const summary = {
  schemaVersion: 1,
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && landmarkCostGates.violationCount === 0
    && ordinaryCostViolations === 0
    && ordinaryCombinedGrowth <= MAX_COMBINED_CORRIDOR_GROWTH
    && entranceAnchorViolations === 0
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation),
  evidenceClassification: {
    measured: "OSM building footprints and entrance node positions already packed into world data; USGS terrain samples; existing measured building heights",
    derived: "facade bay spacing and corridor alignment are derived from measured footprint edges and official UVA Engineering tour/map circulation order",
    inferred: "door mullion proportions, reveal depth, and threshold dimensions are restrained inferred walking-scale construction; no exact window survey, canopy, portal, dormer, chimney, planting survey, or decorative system is claimed",
  },
  browserProofLock: {
    path: LOCK_DIR,
    owner: LANE_ID,
    acquisition: "atomic directory creation; release removes only an exact owner match",
  },
  landmarkCosts: costs,
  landmarkCostGates,
  ordinaryCosts,
  ordinaryCombinedGrowthOverExactBase: ordinaryCombinedGrowth,
  entranceAnchors,
  rendererDeltaBounds: RENDERER_DELTA_BOUNDS,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    landmarkCostViolations: landmarkCostGates.violationCount,
    ordinaryCostViolations,
    entranceAnchorViolations,
    maxEntranceAnchorErrorMeters: Math.max(...entranceAnchors.map((anchor) => Math.max(anchor.exteriorPlaneErrorMeters, anchor.footprintVertexDistanceMeters))),
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: Math.max(...results.map((result) => result.rendererDelta.calls)),
    maxAdditionalRendererTriangles: Math.max(...results.map((result) => result.rendererDelta.triangles)),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    maxMeanFrameMs: Math.max(...results.map((result) => result.frameCost.meanFrameMs ?? 0)),
    maxP95FrameMs: Math.max(...results.map((result) => result.frameCost.p95FrameMs ?? 0)),
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, `${label}-${LANE_ID}-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCosts: costs, ordinaryCosts, totals: summary.totals, consoleErrors, pageErrors }, null, 2));
if (!summary.ok) process.exit(1);
