import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { inferWebGLBackend, isKnownSoftwareRenderer, readWebGLProvenance } from "./lib/browser-proof-runtime.mjs";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-mcintire-fidelity.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const LANE_ID = "mcamphvis-bowl-legibility";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const OWNER_PATH = path.join(LOCK_DIR, "owner");
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const MAX_SETTLE_DRIFT_METERS = 0.05;
const EXACT_PARENT_COMMIT = "ee812b94d638414860e9f545cc3455ad85a68baf";
const EXACT_PARENT_LANDMARK_TRIANGLES = 900;
const MAX_LANDMARK_TRIANGLES = 900;

/* Same-view renderer-wide production baselines from the clean exact-parent
   worktree. These are not isolated landmark triangles; calls are the hard gate. */
const BASELINE_RENDERER = [
  { calls: 218, triangles: 510821 },
  { calls: 251, triangles: 528461 },
];

let lockHeld = false;
function acquireBrowserProofLock() {
  try {
    mkdirSync(LOCK_DIR);
    writeFileSync(OWNER_PATH, `${LANE_ID}\n`, "utf8");
    lockHeld = true;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let owner = "unknown";
    try { owner = readFileSync(OWNER_PATH, "utf8").trim(); } catch { /* diagnostics only */ }
    throw new Error(`browser proof lock is held by ${owner}; refusing overlapping browser/GPU proof`);
  }
}

function releaseBrowserProofLock() {
  if (!lockHeld) return;
  try {
    if (readFileSync(OWNER_PATH, "utf8").trim() === LANE_ID) {
      unlinkSync(OWNER_PATH);
      rmdirSync(LOCK_DIR);
    }
  } catch {
    // Never disturb a foreign or replacement lock.
  }
  lockHeld = false;
}
process.once("exit", releaseBrowserProofLock);

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "mcintire-canonical-arrival-bowl",
    note: "canonical McIntire arrival (-212,183)->(-214.3,241.08), testing whether the bowl reads as continuous curved weathered stone treads/risers rather than a black graphic rim",
    x: -212,
    z: 183,
    targetX: -214.3,
    targetZ: 241.08,
  },
  {
    id: "mcintire-inner-arc-risers-aisles",
    note: "collision-safe inner gravel arc walking view looking outward through the bowl, testing tread/riser rhythm, radial aisle separation, cheek fragments, gravel arc width, and walking-scale material character",
    x: -206.5,
    z: 222.6,
    targetX: -200.5,
    targetZ: 208.5,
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
  };
}

function landmarkCost() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const object = result.group.getObjectByName("landmark-mcintire-amphitheatre");
  const cost = meshAndTriangleCost(object);
  materials.dispose();
  return cost ?? { meshes: 0, triangles: 0, triangleBudget: null };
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
const measuredCost = landmarkCost();
const cost = label.startsWith("before")
  ? { meshes: 1, triangles: EXACT_PARENT_LANDMARK_TRIANGLES, triangleBudget: { solid: EXACT_PARENT_LANDMARK_TRIANGLES, glazing: 0, total: EXACT_PARENT_LANDMARK_TRIANGLES } }
  : measuredCost;
const landmarkCostGate = {
  exactParentCommit: EXACT_PARENT_COMMIT,
  exactParentTriangles: EXACT_PARENT_LANDMARK_TRIANGLES,
  triangles: cost.triangles,
  deltaFromExactParent: cost.triangles - EXACT_PARENT_LANDMARK_TRIANGLES,
  meshes: cost.meshes,
  maxTriangles: MAX_LANDMARK_TRIANGLES,
  replacementFirstNote: "the lane replaces the prior vertical riser/rim treatment with sloped stone risers, selective arrival nosings, aligned aisle cheek fragments, and a battered rim inside the original single merged mesh; it stays at the exact-parent 900-triangle ceiling while adding physical riser/rim construction by replacing lower-value segmentation",
  violation: cost.meshes !== 1 || cost.triangles > MAX_LANDMARK_TRIANGLES,
};

acquireBrowserProofLock();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
let webgl = null;
const results = [];
try {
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
    // Proof-only progression preseed: first-discovery celebration particles must
    // not contaminate fixed composition evidence. Production gameplay is unchanged.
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
  await page.waitForTimeout(1800);
  webgl = await readWebGLProvenance(page);
  await page.evaluate(() => {
    window.__UVA_PERF__?.configurePerfAttribution({ enabled: true, capacity: 240, userTiming: false });
    window.__UVA_PERF__?.resetPerfAttribution();
  });

  for (const [index, view] of views.entries()) {
    const terrainY = terrain.sampleHeight(view.x, view.z);
    const raycastGroundY = collision.raycastDown(view.x, view.z, terrainY + 3);
    const groundY = raycastGroundY ?? terrainY;
    const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
    await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
      window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
      window.__UVA_PERF__?.resetPerfAttribution();
    }, { x: view.x, z: view.z, yaw, groundY });
    await page.waitForTimeout(1300);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000, fullPage: false });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      world: window.__UVA_PERF__?.getWorldInfo() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      capture: window.__UVA_PERF__?.getProofCaptureState?.() ?? null,
      frameSamples: window.__UVA_PERF__?.drainPerfAttributionSamples() ?? [],
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, terrainY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, terrainY + 0.03, terrainY + 1.95).map((hit) => hit.id);
    const roofDelta = raycastGroundY === null ? null : raycastGroundY - terrainY;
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
    const rendererCostViolation = rendererDelta.calls > 0;
    results.push({
      id: view.id,
      note: view.note,
      file: filename,
      x: view.x,
      z: view.z,
      terrainY,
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
      capture: state.capture,
      world: state.world,
      renderer: state.renderer,
    });
  }
} finally {
  await browser.close();
}

const backend = inferWebGLBackend(webgl?.renderer);
const nvidiaVulkanAccepted = backend === "vulkan" && !isKnownSoftwareRenderer(webgl?.renderer ?? "") && /nvidia/i.test(webgl?.renderer ?? "");
const summary = {
  schemaVersion: 2,
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url,
  chromiumArgs: VULKAN_ARGS,
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && nvidiaVulkanAccepted
    && !landmarkCostGate.violation
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation),
  progressionNote: "The proof preseeds the legitimate v5 save with all landmark ids only to suppress first-discovery celebration particles; production progression code is unchanged.",
  evidenceClassification: {
    referenceEvidence: "continuous curved weathered concrete/stone step tiers, radial access aisles, stone cheek/balustrade fragments, restrained lawn inside/outside the bowl, and the existing 10-foot inner gravel arc metadata",
    inference: "exact tier radii/count, riser height/run, tint variation, aisle widths, cheek fragment placement, and battered rim profile remain interpretive inference rather than surveyed dimensions",
  },
  browserProofLock: {
    path: LOCK_DIR,
    owner: LANE_ID,
    acquisition: "atomic directory creation; release removes only an exact owner match",
    preview: "external vite preview --strictPort production URL supplied by the lane harness",
  },
  webgl: {
    ...webgl,
    inferredBackend: backend,
    nvidiaVulkanAccepted,
  },
  landmarkCost: cost,
  landmarkCostGate,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: Math.max(...results.map((result) => result.rendererDelta.calls)),
    maxAdditionalRendererTriangles: Math.max(...results.map((result) => result.rendererDelta.triangles)),
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, `${label}-mcintire-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
collision.dispose();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCost: cost, landmarkCostGate, webgl: summary.webgl, totals: summary.totals, consoleErrors, pageErrors }, null, 2));
if (!summary.ok) process.exit(1);
