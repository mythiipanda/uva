import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS } from "../src/game/world/buildings.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after", runtimeSuppression = "suppressed"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-commerce-engineering-fidelity.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const LANE_ID = "eng3-thornton-court";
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
        try { owner = readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim(); } catch { /* diagnostics only */ }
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
    id: "rouss-robertson-approach",
    note: "walking approach across the McIntire terrace toward the Rouss temple front and Robertson brick range; checks entry sequence, stair contact, bay scale, trim depth, and cornice legibility",
    x: -97,
    z: 293,
    targetX: -76.9,
    targetZ: 300.8,
  },
  {
    id: "cobb-shumway-context",
    note: "walking-scale context across Cobb and Shumway, checking roofline articulation, masonry/plinth transitions, facade rhythm, atrium glazing, and blank-wall avoidance",
    x: 58,
    z: 300,
    targetX: 35,
    targetZ: 350,
  },
  {
    id: "thornton-courtyard-approach",
    note: "Darden Court interior walking approach to Thornton arched bays; checks physical reveal depth, stringcourse continuity, entry rhythm, and courtyard contact",
    x: -565,
    z: 315,
    targetX: -589,
    targetZ: 286,
  },
  {
    id: "olsson-entry-sequence",
    note: "Engineering Way approach to Olsson's raised portico and stair; checks walking-scale door, stair contact, pilaster/portico depth, sash rhythm, sills, and cornice",
    x: -610,
    z: 446,
    targetX: -612,
    targetZ: 424,
  },
  {
    id: "wilsdorf-engineering-way-walk",
    note: "Engineering Way walking view toward Wilsdorf; checks atrium entry canopy, precast band depth, fin spacing, ribbon-window scale, and approach legibility",
    x: -655,
    z: 261,
    targetX: -676.9,
    targetZ: 252,
  },
  {
    id: "rouss-close-facade-bay",
    note: "close inspection of one Rouss/Robertson facade bay; checks window recess, muntins, projecting sill/lintel, masonry base contact, and non-glued-on trim",
    x: -87,
    z: 303,
    targetX: -76.9,
    targetZ: 300.8,
  },
  {
    id: "thornton-court-close-composition",
    note: "closer court-level composition toward Thornton's central entries; checks brick approach color, worn olive lawn, foundation-planting gaps and layering, bench and planting ground contact, sash muntins, and preserved triple-arch rhythm",
    x: -570.5,
    z: 294.3,
    targetX: -589,
    targetZ: 286,
  },
];

// Same-view production baseline measured from a newly created clean
// exact-parent worktree at bd094a26720e3fa63813396a685c7fdd83cf2fab.
// These are renderer-wide view costs, not isolated landmark triangles; the
// after proof reports the delta explicitly and draw calls may not increase.
const BASELINE_RENDERER = [
  { calls: 213, triangles: 446979 },
  { calls: 221, triangles: 459598 },
  { calls: 199, triangles: 325660 },
  { calls: 238, triangles: 476691 },
  { calls: 180, triangles: 286259 },
  { calls: 209, triangles: 472884 },
  { calls: 199, triangles: 383991 },
];
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsPerView: 0,
  maxAdditionalTrianglesPerView: 24000,
};
const MAX_SETTLE_DRIFT_METERS = 0.05;
const ENGINEERING_LANDMARK_COST_GATES = {
  "landmark-thornton-hall": { exactParentTriangles: 1566, maxTriangles: 3500 },
  "landmark-olsson-hall": { exactParentTriangles: 787, maxTriangles: 2500 },
  "landmark-wilsdorf-hall": { exactParentTriangles: 522, maxTriangles: 3000 },
};
const MAX_COMBINED_ENGINEERING_TRIANGLE_GROWTH = 6000;

function landmarkCostEvidence(costs) {
  const rows = Object.entries(ENGINEERING_LANDMARK_COST_GATES).map(([name, gate]) => {
    const cost = costs[name];
    const triangles = cost?.triangles ?? null;
    const delta = triangles === null ? null : triangles - gate.exactParentTriangles;
    return {
      name,
      meshes: cost?.meshes ?? null,
      exactParentTriangles: gate.exactParentTriangles,
      triangles,
      deltaFromExactParent: delta,
      maxTriangles: gate.maxTriangles,
      twoMeshSolidGlazingPattern: cost?.meshes === 2,
      violation: cost?.meshes !== 2 || triangles === null || triangles > gate.maxTriangles,
    };
  });
  const exactParentCombined = Object.values(ENGINEERING_LANDMARK_COST_GATES).reduce((total, gate) => total + gate.exactParentTriangles, 0);
  const combinedTriangles = rows.reduce((total, row) => total + (row.triangles ?? 0), 0);
  const combinedGrowth = combinedTriangles - exactParentCombined;
  return {
    rows,
    exactParentCombinedTriangles: exactParentCombined,
    combinedTriangles,
    combinedGrowthOverExactParent: combinedGrowth,
    maxCombinedGrowthAllowed: MAX_COMBINED_ENGINEERING_TRIANGLE_GROWTH,
    combinedGrowthViolation: combinedGrowth > MAX_COMBINED_ENGINEERING_TRIANGLE_GROWTH,
    violationCount: rows.filter((row) => row.violation).length + (combinedGrowth > MAX_COMBINED_ENGINEERING_TRIANGLE_GROWTH ? 1 : 0),
  };
}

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
  };
}

function landmarkCosts() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const names = ["landmark-commerce-precinct", "landmark-thornton-hall", "landmark-olsson-hall", "landmark-wilsdorf-hall"];
  const costs = Object.fromEntries(names.map((name) => [name, meshAndTriangleCost(result.group.getObjectByName(name))]));
  materials.dispose();
  return costs;
}

function ringArea(ring) {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function pointInRing(x, z, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const xi = ring[index][0];
    const zi = ring[index][1];
    const xj = ring[previous][0];
    const zj = ring[previous][1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function sampledSameFootprintOverlap(canonicalId, duplicateId) {
  const canonical = world.buildings.find((building) => building.id === canonicalId);
  const duplicate = world.buildings.find((building) => building.id === duplicateId);
  if (!canonical || !duplicate) return null;
  const step = 0.2;
  const xs = [...canonical.footprint, ...duplicate.footprint].map((point) => point[0]);
  const zs = [...canonical.footprint, ...duplicate.footprint].map((point) => point[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  let canonicalSamples = 0;
  let duplicateSamples = 0;
  let intersectionSamples = 0;
  for (let x = minX + step / 2; x < maxX; x += step) {
    for (let z = minZ + step / 2; z < maxZ; z += step) {
      const inCanonical = pointInRing(x, z, canonical.footprint);
      const inDuplicate = pointInRing(x, z, duplicate.footprint);
      if (inCanonical) canonicalSamples += 1;
      if (inDuplicate) duplicateSamples += 1;
      if (inCanonical && inDuplicate) intersectionSamples += 1;
    }
  }
  const sampleArea = step * step;
  const intersectionArea = intersectionSamples * sampleArea;
  const canonicalSampleArea = canonicalSamples * sampleArea;
  const duplicateSampleArea = duplicateSamples * sampleArea;
  const unionArea = canonicalSampleArea + duplicateSampleArea - intersectionArea;
  return {
    canonicalId,
    duplicateId,
    canonicalHeightMeters: canonical.height,
    duplicateHeightMeters: duplicate.height,
    canonicalAreaSquareMeters: Number(ringArea(canonical.footprint).toFixed(2)),
    duplicateAreaSquareMeters: Number(ringArea(duplicate.footprint).toFixed(2)),
    sampledIntersectionAreaSquareMeters: Number(intersectionArea.toFixed(2)),
    sampledOverlapCoefficient: Number((unionArea > 0 ? intersectionArea / unionArea : 0).toFixed(4)),
    sampledContainmentCoefficient: Number((Math.min(
      canonicalSampleArea > 0 ? intersectionArea / canonicalSampleArea : 0,
      duplicateSampleArea > 0 ? intersectionArea / duplicateSampleArea : 0,
    )).toFixed(4)),
    canonicalCoverage: Number((canonicalSampleArea > 0 ? intersectionArea / canonicalSampleArea : 0).toFixed(4)),
    duplicateCoverage: Number((duplicateSampleArea > 0 ? intersectionArea / duplicateSampleArea : 0).toFixed(4)),
    sampleStepMeters: step,
    duplicateRendererSuppressedInTargetRuntime: runtimeSuppression === "suppressed" && SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS.has(duplicateId),
    laneRendererSuppressionConfigured: SUPPRESSED_SAME_FOOTPRINT_DUPLICATE_BUILDING_IDS.has(duplicateId),
    consumptionNote: "the lane renderer suppresses only the second same-footprint shell; collision and source world data remain unchanged; target-runtime suppression is explicit because this static scan is shared by before/after proofs",
  };
}

function duplicateFootprintEvidence() {
  return [
    sampledSameFootprintOverlap("w44528325", "w341569770"),
    sampledSameFootprintOverlap("w44528393", "w341688937"),
  ].filter(Boolean);
}

function frameCostSummary(samples) {
  const durations = samples.map((sample) => sample.durationMs).sort((a, b) => a - b);
  const webgl = samples.map((sample) => sample.phases?.["webgl-render"] ?? 0).sort((a, b) => a - b);
  const pick = (values, fraction) => values.length === 0 ? null : values[Math.min(values.length - 1, Math.floor((values.length - 1) * fraction))];
  const sum = (values) => values.reduce((total, value) => total + value, 0);
  return {
    sampleCount: samples.length,
    meanFrameMs: durations.length ? Number((sum(durations) / durations.length).toFixed(3)) : null,
    p95FrameMs: pick(durations, 0.95),
    maxFrameMs: durations.length ? durations[durations.length - 1] : null,
    meanWebglRenderMs: webgl.length ? Number((sum(webgl) / webgl.length).toFixed(3)) : null,
    p95WebglRenderMs: pick(webgl, 0.95),
    maxWebglRenderMs: webgl.length ? webgl[webgl.length - 1] : null,
  };
}

await mkdir(outDir, { recursive: true });
const costs = landmarkCosts();
const landmarkCostGates = landmarkCostEvidence(costs);
const duplicateFootprints = duplicateFootprintEvidence();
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
  // This is architecture/collision evidence, not first-discovery progression
  // evidence. Pre-seed the legitimate v5 gameplay save so celebration
  // particles cannot contaminate comparable walking-composition frames.
  window.localStorage.setItem("uva-simulator:save", JSON.stringify({
    version: 5,
    savedAt: "2026-01-01T00:00:00.000Z",
    progress: { discoveredLandmarks: landmarkIds, betaBridgePaintIndex: 0 },
    gameplay: { bucketCompleted: [], paintsApplied: 0, emotesUsed: [], eventsAttended: [], traditionsHonored: [] },
  }));
}, proofDiscoveredLandmarkIds);

await page.goto(url, { waitUntil: "domcontentloaded" });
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
  const baseline = BASELINE_RENDERER[index];
  const rendererDelta = {
    calls: (state.renderer?.calls ?? 0) - baseline.calls,
    triangles: (state.renderer?.triangles ?? 0) - baseline.triangles,
  };
  const rendererCostViolation = rendererDelta.calls > RENDERER_DELTA_BOUNDS.maxAdditionalCallsPerView
    || rendererDelta.triangles > RENDERER_DELTA_BOUNDS.maxAdditionalTrianglesPerView;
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
    rendererBaseline: baseline,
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
  lane: "commerce-engineering-fidelity-v1",
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && landmarkCostGates.violationCount === 0
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation),
  progressionNote: "The browser proof pre-seeds the legitimate v5 save with all landmark ids only to suppress first-discovery celebration particles in evidence frames; production progression gameplay code is unchanged.",
  evidenceClassification: {
    measured: "OSM footprints, footprint holes, measured building-height records already present in world data, and terrain heights are consumed in-place; no footprint or height evidence is copied into decoration metadata",
    referenceEvidence: "public architect/UVA/Wikimedia evidence URLs already recorded by commerce.ts and engineering-way.ts guide only the physical systems: entries, bay rhythm, recesses, cornices, rooflines, plinths, stairs, and material transitions",
    inference: "individual mullion spacing, sill projection, pier widths, parapet thickness, and stair cheek dimensions remain conservative inferred walking-scale construction rather than measured ornament",
  },
  browserProofLock: {
    path: LOCK_DIR,
    owner: LANE_ID,
    acquisition: "atomic directory creation; release removes only an exact owner match",
    preview: "external strictPort-compatible production preview URL",
  },
  landmarkCosts: costs,
  landmarkCostGates,
  duplicateFootprints,
  rendererDeltaBounds: RENDERER_DELTA_BOUNDS,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    landmarkCostViolations: landmarkCostGates.violationCount,
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: Math.max(...results.map((result) => result.rendererDelta.calls)),
    maxAdditionalRendererTriangles: Math.max(...results.map((result) => result.rendererDelta.triangles)),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    maxMeanFrameMs: Math.max(...results.map((result) => result.frameCost.meanFrameMs ?? 0)),
    maxP95FrameMs: Math.max(...results.map((result) => result.frameCost.p95FrameMs ?? 0)),
    maxMeanWebglRenderMs: Math.max(...results.map((result) => result.frameCost.meanWebglRenderMs ?? 0)),
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, `${label}-commerce-engineering-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCosts: costs, duplicateFootprints, rendererCalls: summary.totals.rendererCalls, rendererTriangles: summary.totals.rendererTriangles, frameCostTotals: { maxMeanFrameMs: summary.totals.maxMeanFrameMs, maxP95FrameMs: summary.totals.maxP95FrameMs, maxMeanWebglRenderMs: summary.totals.maxMeanWebglRenderMs }, consoleErrors, pageErrors }, null, 2));
if (!summary.ok) process.exit(1);
