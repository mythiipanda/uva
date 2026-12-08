import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-commerce-engineering-fidelity.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const LANE_ID = "commerce-engineering-fidelity-v1";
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
];

// Same-view production baseline captured from an independently built archive
// of canonical pre-lane commit 745152d. These are renderer-wide view costs,
// not isolated landmark triangles; the after proof must report the delta
// explicitly and stay inside the bounded envelope.
const BASELINE_RENDERER = [
  { calls: 213, triangles: 434604 },
  { calls: 222, triangles: 453983 },
  { calls: 203, triangles: 309182 },
  { calls: 242, triangles: 463791 },
  { calls: 182, triangles: 271203 },
  { calls: 210, triangles: 464667 },
];
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsPerView: 10,
  maxAdditionalTrianglesPerView: 24000,
};
const MAX_SETTLE_DRIFT_METERS = 0.05;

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

await mkdir(outDir, { recursive: true });
const costs = landmarkCosts();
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

const results = [];
for (const [index, view] of views.entries()) {
  const groundY = terrain.sampleHeight(view.x, view.z);
  const yaw = yawToward(view.x, view.z, view.targetX, view.targetZ);
  await page.evaluate(({ x, z, yaw: nextYaw, groundY: nextGroundY }) => {
    window.__UVA_PERF__?.teleport(x, z, nextYaw, nextGroundY);
  }, { x: view.x, z: view.z, yaw, groundY });
  await page.waitForTimeout(1000);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    world: window.__UVA_PERF__?.getWorldInfo() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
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
  rendererDeltaBounds: RENDERER_DELTA_BOUNDS,
  maxSettleDriftMetersAllowed: MAX_SETTLE_DRIFT_METERS,
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    settlePositionViolations: results.filter((result) => result.settlePositionViolation).length,
    rendererCostViolations: results.filter((result) => result.rendererCostViolation).length,
    maxSettleDriftMeters: Math.max(...results.map((result) => result.settleDrift ?? Infinity)),
    maxAdditionalRendererCalls: Math.max(...results.map((result) => result.rendererDelta.calls)),
    maxAdditionalRendererTriangles: Math.max(...results.map((result) => result.rendererDelta.triangles)),
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
    rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
    rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
  },
  views: results,
  consoleErrors,
  pageErrors,
};
const reportPath = path.join(outDir, `${label}-commerce-engineering-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
collision.dispose();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCosts: costs, rendererCalls: summary.totals.rendererCalls, rendererTriangles: summary.totals.rendererTriangles, consoleErrors, pageErrors }, null, 2));
if (!summary.ok) process.exit(1);
