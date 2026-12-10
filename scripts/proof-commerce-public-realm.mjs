import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execSync } from "node:child_process";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { buildCommercePublicRealm } from "../src/game/world/landmarks/commerce-public-realm.ts";
import { createSink } from "../src/game/render/merge.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after", baselinePath = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-commerce-public-realm.mjs <url> <out-dir> [label] [baseline-summary-json]");
  process.exit(2);
}
if (!url.includes("uvaProofHideLocalAvatar=1") || !url.includes("uvaProofHideNpcs=1")) {
  console.error("proof url must include literal uvaProofHideLocalAvatar=1&uvaProofHideNpcs=1");
  process.exit(2);
}

const LANE_ID = "commcap1-commerce-stair-coping";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const MAX_SETTLE_DRIFT_METERS = 0.05;
const EXACT_BASE_COMMERCE_ISOLATED_TRIANGLES = 14_179;
const MAX_COMMERCE_TRIANGLES = 15_375;
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsPerView: 0,
  maxAdditionalMeshesPerView: 0,
  maxAdditionalGeometriesPerView: 0,
  maxAdditionalTexturesPerView: 0,
  maxAdditionalProgramsPerView: 0,
  maxAdditionalTrianglesPerView: 0,
  targetApproximateTrianglesPerView: 1_196,
  conservativeStressProjectionTrianglesPerView: 1_200,
};
const FRAME_TIME_BOUNDS = {
  maxMeanFrameMs: 10,
  maxP95FrameMs: 14,
};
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

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const scanningProcess = {
  headSha: execSync("git rev-parse HEAD", { encoding: "utf8" }).trim(),
  worktreeDiffSha256: execSync("git diff --binary | sha256sum", { encoding: "utf8" }).trim().split(/\s+/)[0],
  targetUrl: url,
  nodeSideLandmarkCostScan: "lane-source-only diagnostic; baseline renderer comparison uses the externally archived exact-base browser summary, never this lane-static scan",
};
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "ruppel-pedestrian-walk-eye-level",
    note: "eye-level walk along the measured w19779353 centerline; unit paving and joints should replace the prior asphalt-road reading while preserving the measured alignment",
    x: -23,
    z: 396,
    targetX: -20.7,
    targetZ: 390.5,
  },
  {
    id: "cobb-shumway-court",
    note: "shared Cobb/Shumway outdoor court; the two-story Shumway atrium glazing, Cobb threshold, court pavers, planting rooms, and terrace edges should read as one inhabited courtyard without merging the buildings",
    x: 30,
    z: 354,
    targetX: 38,
    targetZ: 361,
  },
  {
    id: "rouss-robertson-west-link",
    note: "westward step-free terrace link toward Rouss and Robertson; multiple terrain-keyed terraces and planted garden edges should make the grade change legible without a monolithic retaining mass",
    x: 10,
    z: 344,
    targetX: -8,
    targetZ: 342,
  },
  {
    id: "jefferson-park-avenue-gateway-glancing",
    note: "glancing Jefferson Park Avenue gateway approach toward Commerce; Ruppel Drive should read as a pedestrian precinct threshold and the Cobb/Shumway court edge should remain terrain-following at a shallow angle",
    x: 5,
    z: 399,
    targetX: -24,
    targetZ: 393,
  },
  {
    id: "cobb-walk-inside-east",
    note: "COMMTERRACE2 residual view inside the Cobb walk looking east toward the court margin, planted edge, and raised-bed composition",
    x: 28,
    z: 345.5,
    targetX: 49,
    targetZ: 351,
  },
  {
    id: "crescent-east-margin",
    note: "COMMTERRACE2 residual view across the crescent toward the east facade-margin wedge and planted bed ownership",
    x: 32,
    z: 359.5,
    targetX: 48,
    targetZ: 352,
  },
  {
    id: "court-reverse-west-connector",
    note: "COMMTERRACE2 reverse court view west along the connector, checking raised-bed planting and facade-margin closure without disturbing the slab-band composition",
    x: 41,
    z: 360,
    targetX: 25,
    targetZ: 344,
  },
  {
    id: "outer-retaining-west-margin",
    note: "outdoor lower-grade southwest view facing the Cobb retaining arris, pale cap, masonry face, and adjacent grade/planted-edge composition at walking scale",
    x: 12,
    z: 334,
    targetX: 20.5,
    targetZ: 337.5,
  },
  {
    id: "stair-w341343974-close-rail",
    note: "COMMRAIL1 close walking-scale view on the long measured w341343974 stair; black continuous rails should flank the measured treads and follow the masonry cheek/cap slope without blocking the centerline",
    x: -25,
    z: 342,
    targetX: -32,
    targetZ: 339,
  },
  {
    id: "stair-w341343968-close-rail",
    note: "COMMRAIL1 close walking-scale view on measured w341343968; rail vertical rhythm should sit on the pale cheek caps while the stair tread center remains open",
    x: -30,
    z: 362,
    targetX: -28.2,
    targetZ: 356.5,
  },
  {
    id: "stair-w339366938-close-rail",
    note: "COMMRAIL1 close walking-scale view on measured w339366938; the rail family should follow the rising measured stair profile rather than floating horizontally",
    x: -36.1,
    z: 382.5,
    targetX: -36.3,
    targetZ: 378.3,
  },
  {
    id: "stair-w341343974-glancing-coping-contact",
    note: "COMMCAP1 glancing-angle contact view along the long measured w341343974 cheek; the pale coping and masonry face should read as one continuous terrain-contacting construction line with no shimmer, orphan fragments, or alternating exposure noise",
    x: -35.6,
    z: 334.4,
    targetX: -18,
    targetZ: 344.8,
  },
];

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

function landmarkCosts() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const commerce = meshAndTriangleCost(result.group.getObjectByName("landmark-commerce-precinct"));
  result.group.traverse((object) => {
    if (object.isMesh) object.geometry.dispose();
  });
  materials.dispose();
  return { "landmark-commerce-precinct": commerce };
}

function commerceMeasuredRailScan() {
  const cobb = world.buildings.find((building) => building.id === "w1290085119");
  const shumway = world.buildings.find((building) => building.id === "w1290085120");
  const stats = buildCommercePublicRealm(world, createSink(), createSink(), terrain, cobb, shumway);
  const rails = stats.measuredStairRails ?? [];
  return {
    present: rails.length > 0,
    totalRailTriangles: stats.measuredStairRailTriangles ?? 0,
    rails: rails.map((scan) => ({
      lineId: scan.lineId,
      stairLengthMeters: scan.stairLengthMeters,
      railLengthMeters: scan.railLengthMeters,
      sideCount: scan.sideCount,
      railSegments: scan.railSegments,
      verticalCueCount: scan.verticalCueCount,
      postCueCount: scan.postCueCount,
      balusterCueCount: scan.balusterCueCount,
      triangles: scan.triangles,
      maximumCapProfileDeviationMeters: scan.maximumCapProfileDeviationMeters,
      minimumCapMountClearanceMeters: scan.minimumCapMountClearanceMeters,
      minimumMasonryFaceSeparationMeters: scan.minimumMasonryFaceSeparationMeters,
      omissionReason: scan.omissionReason,
    })),
  };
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

function loadBaseline() {
  if (!baselinePath) return null;
  try {
    return JSON.parse(readFileSync(baselinePath, "utf8"));
  } catch (error) {
    throw new Error(`could not read baseline summary ${baselinePath}: ${error.message}`);
  }
}

await mkdir(outDir, { recursive: true });
const baseline = loadBaseline();
const costs = landmarkCosts();
const measuredRailScan = commerceMeasuredRailScan();
const commerceCost = costs["landmark-commerce-precinct"];
const commerceCostViolation = !commerceCost
  || commerceCost.meshes !== 2
  || commerceCost.triangles > MAX_COMMERCE_TRIANGLES
  || commerceCost.triangles - EXACT_BASE_COMMERCE_ISOLATED_TRIANGLES > 1_200;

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
  // Proof-only preseed of the legitimate v5 gameplay save suppresses first-discovery
  // celebration particles; production progression behavior is unchanged.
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
  const groundY = collision.raycastDown(view.x, view.z, 80) ?? terrain.sampleHeight(view.x, view.z);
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
  const baselineView = baseline?.views?.[index] ?? null;
  const rendererBaseline = baselineView?.renderer ?? null;
  const rendererDelta = rendererBaseline && state.renderer ? {
    calls: state.renderer.calls - rendererBaseline.calls,
    triangles: state.renderer.triangles - rendererBaseline.triangles,
    geometries: state.renderer.geometries - rendererBaseline.geometries,
    textures: state.renderer.textures - rendererBaseline.textures,
    programs: state.renderer.programs - rendererBaseline.programs,
  } : null;
  const frameCost = frameCostSummary(state.frameSamples);
  const frameTimeViolation = (frameCost.meanFrameMs ?? Infinity) > FRAME_TIME_BOUNDS.maxMeanFrameMs
    || (frameCost.p95FrameMs ?? Infinity) > FRAME_TIME_BOUNDS.maxP95FrameMs;
  const rendererCostViolation = rendererDelta === null
    ? false
    : rendererDelta.calls !== RENDERER_DELTA_BOUNDS.maxAdditionalCallsPerView
      || rendererDelta.geometries !== RENDERER_DELTA_BOUNDS.maxAdditionalGeometriesPerView
      || rendererDelta.textures !== RENDERER_DELTA_BOUNDS.maxAdditionalTexturesPerView
      || rendererDelta.programs !== RENDERER_DELTA_BOUNDS.maxAdditionalProgramsPerView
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
    rendererBaseline,
    rendererDelta,
    rendererCostViolation,
    frameCost,
    frameTimeViolation,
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
    && !commerceCostViolation
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation && !result.frameTimeViolation),
  progressionNote: "The browser proof pre-seeds the legitimate v5 save with all landmark ids only to suppress first-discovery celebration particles in evidence frames; production progression gameplay code is unchanged.",
  evidenceClassification: {
    measured: "OSM footprints/ways, committed entrance anchors, world terrain, and the measured w19779353 centerline/width/surface facts are used for placement.",
    qualitativeDesignEvidence: "RAMSA/Glave/OLIN/UVA evidence guides spatial organization only; no imagery is copied or vendored.",
    inference: "paver-unit size, mortar joints, terrace curb heights, planting bed dimensions, mulch form, masonry cladding thickness, exact terrace edges, sparse planting, rail height/profile, simplified rail vertical-cue spacing, and exact rail mount position are inferred walking-scale construction; direct final photography supports the black continuous-rail/vertical-rhythm family but not exact dimensions or spacing.",
  },
  browserProofLock: {
    path: LOCK_DIR,
    owner: LANE_ID,
    acquisition: "atomic directory creation; release removes only an exact owner match",
    preview: "external strictPort-compatible production preview URL",
    vulkanArgs: VULKAN_ARGS,
  },
  baselinePath: baselinePath || null,
  scanningProcess,
  landmarkCosts: costs,
  measuredRailScan,
  commerceCostViolation,
  rendererDeltaBounds: RENDERER_DELTA_BOUNDS,
  frameTimeBounds: FRAME_TIME_BOUNDS,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    frameTimeViolations: results.filter((result) => result.frameTimeViolation).length,
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.calls ?? -Infinity)) : null,
    maxAdditionalRendererTriangles: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.triangles ?? -Infinity)) : null,
    maxAdditionalRendererGeometries: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.geometries ?? -Infinity)) : null,
    maxAdditionalRendererTextures: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.textures ?? -Infinity)) : null,
    maxAdditionalRendererPrograms: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.programs ?? -Infinity)) : null,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    maxMeanFrameMs: Math.max(...results.map((result) => result.frameCost.meanFrameMs ?? 0)),
    maxP95FrameMs: Math.max(...results.map((result) => result.frameCost.p95FrameMs ?? 0)),
    maxMeanWebglRenderMs: Math.max(...results.map((result) => result.frameCost.meanWebglRenderMs ?? 0)),
  },
  consoleErrors,
  pageErrors,
  views: results,
};

await writeFile(path.join(outDir, `${label}-commerce-public-realm-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
releaseBrowserProofLock();
console.log(JSON.stringify({
  ok: summary.ok,
  outDir,
  label,
  totals: summary.totals,
  commerceTriangles: commerceCost?.triangles ?? null,
}, null, 2));
process.exitCode = summary.ok ? 0 : 1;
