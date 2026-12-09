import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after", baselinePath = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-commerce-architecture.mjs <url> <out-dir> [label] [baseline-summary-json]");
  process.exit(2);
}

const LANE_ID = "comm6-commerce-physical-residuals";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const MAX_SETTLE_DRIFT_METERS = 0.05;
const MAX_COMMERCE_TRIANGLES = 18_500;
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsPerView: 0,
  maxAdditionalTrianglesPerView: 500,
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
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "commerce-rouss-robertson",
    note: "registered walking-scale collegiate-court comparison toward Rouss/Robertson; checks continuous lower arch order, restrained upper-order rhythm, measured massing, and absence of repetitive sticker-like facade strips",
    x: -100,
    z: 270,
    targetX: -35,
    targetZ: 292,
  },
  {
    id: "rouss-robertson-approach",
    note: "fixed walking approach toward the Rouss temple front and Robertson brick range; checks four-column portico hierarchy, recessed sash construction, masonry/pale-trim contrast, stair contact, and non-sticker glazing",
    x: -97,
    z: 293,
    targetX: -76.9,
    targetZ: 300.8,
  },
  {
    id: "rouss-close-facade-bay",
    note: "fixed close facade-bay inspection; checks fine multi-pane sash/grid hierarchy, dark recessed glass, casing/jamb/head/sill projection, and masonry base contact",
    x: -87,
    z: 303,
    targetX: -76.9,
    targetZ: 300.8,
  },
  {
    id: "cobb-shumway-court-eye-level",
    note: "collision-safe courtyard eye-level composition using Cobb/Shumway outdoor room evidence; checks coherent pavers, sparse grounded planting/pergola cues, dark atrium glazing, thresholds, and unobstructed accessible space",
    x: 30,
    z: 354,
    targetX: 38,
    targetZ: 361,
  },
  {
    id: "shumway-cobb-context",
    note: "fixed walking-scale Shumway/Cobb context; checks large precast grid windows, pale base/cornice, curved glazed atrium identity, Cobb classical brick detail, and roofline articulation",
    x: 58,
    z: 300,
    targetX: 35,
    targetZ: 350,
  },
  {
    id: "shumway-jpa-arch-rhythm",
    note: "fixed JPA walking view; verifies the measured five-bay/four-story Shumway composition and generous arched window rhythm without rectangular ordinary-shell vestiges",
    x: 28,
    z: 402,
    targetX: 28.4,
    targetZ: 386.9,
  },
  {
    id: "shumway-entry-close",
    note: "fixed close Shumway entrance view; verifies recessed glazed portal, explicit finished-floor/plinth/terrace mediation, and terrain-grounded threshold construction",
    x: 28,
    z: 394,
    targetX: 28.4,
    targetZ: 386.9,
  },
  {
    id: "robertson-threshold-loggia",
    note: "fixed Robertson entrance/loggia view; verifies masonry entrance surround, recessed arch construction, thresholds, and non-sticker glazing",
    x: 5,
    z: 326,
    targetX: 1.4,
    targetZ: 313.6,
  },
  {
    id: "cobb-threshold-front",
    note: "fixed Cobb front threshold view; verifies elevated threshold, steps, four-column classical hierarchy, bay rhythm, and shell-conflict masking",
    x: 45,
    z: 322,
    targetX: 45.3,
    targetZ: 328.8,
  },
  {
    id: "robertson-portal-close-oblique",
    note: "fixed close oblique Robertson portal inspection; verifies a constructed masonry frame/ring with jamb returns, recessed backing/glazing, head depth, threshold construction, and no coplanar white sticker read",
    x: 6.2,
    z: 319.5,
    targetX: 1.4,
    targetZ: 313.6,
  },
  {
    id: "cobb-stair-side-contact",
    note: "fixed close Cobb stair side-contact inspection; verifies mineral tread/riser hierarchy, bounded cheek edges, plinth contact, and absence of hard-edged triangular grass/shadow artifacts",
    x: 39.8,
    z: 322.2,
    targetX: 45.3,
    targetZ: 328.8,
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
const commerceCost = costs["landmark-commerce-precinct"];
const commerceCostViolation = !commerceCost || commerceCost.meshes !== 2 || commerceCost.triangles > MAX_COMMERCE_TRIANGLES;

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
  const baselineView = baseline?.views?.[index] ?? null;
  const rendererBaseline = baselineView?.renderer ?? null;
  const rendererDelta = rendererBaseline && state.renderer ? {
    calls: state.renderer.calls - rendererBaseline.calls,
    triangles: state.renderer.triangles - rendererBaseline.triangles,
  } : null;
  const rendererCostViolation = rendererDelta === null
    ? false
    : rendererDelta.calls > RENDERER_DELTA_BOUNDS.maxAdditionalCallsPerView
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
    && !commerceCostViolation
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation),
  progressionNote: "The browser proof pre-seeds the legitimate v5 save with all landmark ids only to suppress first-discovery celebration particles in evidence frames; production progression gameplay code is unchanged.",
  evidenceClassification: {
    measured: "OSM building footprints/heights, committed world terrain, and authored Commerce entrance anchors are preserved for placement.",
    qualitativeDesignEvidence: "RAMSA, Hartman Cox, UVA, and Blue Ridge Courtyard photographs guide architectural organization only; no imagery is copied, vendored, or embedded.",
    inference: "muntin spacing, casing projection, portico dentils, paver scoring, planting-bed form, and exact classical subordinate dimensions are inferred walking-scale construction; unsupported shrub/pergola props are omitted.",
  },
  browserProofLock: {
    path: LOCK_DIR,
    owner: LANE_ID,
    acquisition: "atomic directory creation; release removes only an exact owner match",
    preview: "external strictPort-compatible production preview URL",
    vulkanArgs: VULKAN_ARGS,
  },
  baselinePath: baselinePath || null,
  landmarkCosts: costs,
  commerceCostViolation,
  rendererDeltaBounds: RENDERER_DELTA_BOUNDS,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.calls ?? -Infinity)) : null,
    maxAdditionalRendererTriangles: results.some((result) => result.rendererDelta) ? Math.max(...results.map((result) => result.rendererDelta?.triangles ?? -Infinity)) : null,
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

await writeFile(path.join(outDir, `${label}-commerce-architecture-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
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
