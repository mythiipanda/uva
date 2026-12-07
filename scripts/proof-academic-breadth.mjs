import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "central-academic-breadth-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: npx tsx scripts/proof-academic-breadth.mjs <url> <out-dir> [label]");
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

function assertNoPerformanceMatrix() {
  const output = execFileSync("ps", ["-eo", "args"], { encoding: "utf8" });
  const active = output.split("\n").filter((line) =>
    (line.includes("perf-attribution-batch") || line.includes("perf-harness")) && !line.includes("proof-academic-breadth"),
  );
  if (active.length > 0) throw new Error(`parent performance matrix active; browser proof must wait: ${active[0].trim()}`);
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

function landmarkCosts(world, terrain) {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const costs = {};
  for (const name of [
    "landmark-mcintire-amphitheatre",
    "landmark-clemons-library",
    "landmark-campbell-hall",
    "landmark-gilmer-hall",
  ]) {
    costs[name.replace("landmark-", "")] = meshAndTriangleCost(result.group.getObjectByName(name));
  }
  materials.dispose();
  return costs;
}

const views = [
  {
    id: "mcintire-bowl-overlook",
    landmark: "mcintire-amphitheatre",
    note: "inner-walk walking-scale view looking outward through the amphitheatre bowl so the curved stone treads, riser faces, aisle cheeks, and terrain-retained rim form the foreground subject",
    x: -219.8,
    z: 221.5,
    targetX: -197.0,
    targetZ: 217.8,
    pitch: 0.01,
  },
  {
    id: "mcintire-approach-stage-bowl-relation",
    landmark: "mcintire-amphitheatre",
    note: "outer approach view retaining the stage/skene relationship while keeping curved bowl tiers and the inner gravel walk visible rather than framing only the back wall",
    x: -195.0,
    z: 195.0,
    targetX: -214.3,
    targetZ: 241.1,
    pitch: -0.13,
  },
  {
    id: "clemons-aviator-entrance",
    landmark: "clemons-library",
    note: "Aviator Plaza walking-scale entrance view for the high-side fourth-floor recessed portal, clerestory ribbon, brick screen relief, parapet and flat roof",
    x: -205.0,
    z: -82.0,
    targetX: -231.4,
    targetZ: -83.1,
    pitch: 0.01,
  },
  {
    id: "clemons-terrace-ground-contact",
    landmark: "clemons-library",
    note: "downhill oblique control for stepped terrace massing, retaining/base contact, exposed floor ribbons, flat roof edge, and terrain contact at a glancing angle",
    x: -258.0,
    z: -128.0,
    targetX: -238.0,
    targetZ: -113.0,
    pitch: 0.04,
  },
  {
    id: "campbell-north-terrace-entrance",
    landmark: "campbell-hall",
    note: "lower north-terrace walking view toward Campbell Hall's recessed entrance, pilotis, coffered soffit edge, glass bays, concrete ribbons, and cantilevered cornice",
    x: -35.0,
    z: -376.0,
    targetX: -48.8,
    targetZ: -360.2,
    pitch: 0.035,
  },
  {
    id: "campbell-glancing-primary-facade",
    landmark: "campbell-hall",
    note: "glancing primary-facade control testing alternating projecting glass bays, floor ribbons, pilotis, parapet depth, roofscape, and northeast ground contact",
    x: -25.0,
    z: -380.0,
    targetX: -72.0,
    targetZ: -350.0,
    pitch: 0.02,
  },
  {
    id: "gilmer-north-curtainwall-entry",
    landmark: "gilmer-hall",
    note: "close McCormick Road view of Gilmer's renovated laboratory curtain wall, solar fins, brick plinth/end masses, west-entry depth, coping, and terrain-contact base",
    x: -858.0,
    z: 83.0,
    targetX: -820.0,
    targetZ: 136.0,
    pitch: 0.0,
  },
  {
    id: "gilmer-south-promenade-commons",
    landmark: "gilmer-hall",
    note: "south pedestrian-promenade view checking public commons glazing, entrance bays, brick fins, plinth/terrain contact, flat laboratory roofscape, and layered academic masses",
    x: -890.0,
    z: 180.0,
    targetX: -866.7,
    targetZ: 165.7,
    pitch: 0.025,
  },
];

assertNoPerformanceMatrix();
await acquireBrowserProofLock();
let browser;
let collision;
try {
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
  collision = createCollisionSystem(world);
  const terrain = createTerrainSampler(world.terrain);
  await mkdir(outDir, { recursive: true });
  const cost = landmarkCosts(world, terrain);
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
    await setPitch(view.pitch);
    await page.waitForTimeout(1000);
    const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
    await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
    const state = await page.evaluate(() => ({
      player: window.__UVA_PERF__?.getPlayer() ?? null,
      renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
      quality: window.__UVA_PERF__?.getQualityStatus?.() ?? null,
    }));
    const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    const raycastY = collision.raycastDown(view.x, view.z, groundY + 3);
    results.push({
      id: view.id,
      landmark: view.landmark,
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
      collisionCircleHits: circleHits,
      collisionCapsuleHits: capsuleHits,
      collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
      player: state.player,
      renderer: state.renderer,
      quality: state.quality,
    });
  }

  const summary = {
    schemaVersion: 1,
    lane: LANE_ID,
    label,
    generatedAt: new Date().toISOString(),
    url,
    outDir: path.resolve(outDir),
    ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
    evidenceClassification: {
      measured: "OSM footprints and terrain/collision positions; building-specific measured evidence remains recorded on each landmark's userData provenance",
      derived: "fixed walking-scale view composition derived from the measured landmark positions and public facade orientation evidence",
      inference: "camera positions are proof compositions only and do not assert surveyed spectator or pedestrian stations",
    },
    landmarkCost: cost,
    totals: {
      views: results.length,
      collisionViolations: results.filter((result) => result.collisionViolation).length,
      consoleErrors: consoleErrors.length,
      pageErrors: pageErrors.length,
      rendererCalls: results.map((result) => result.renderer?.calls ?? 0),
      rendererTriangles: results.map((result) => result.renderer?.triangles ?? 0),
    },
    views: results,
    consoleErrors,
    pageErrors,
  };
  const reportPath = path.join(outDir, `${label}-academic-breadth-proof.json`);
  await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCost: cost, totals: summary.totals, consoleErrors, pageErrors }, null, 2));
  if (!summary.ok) process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (collision) collision.dispose();
  releaseBrowserProofLock();
}
