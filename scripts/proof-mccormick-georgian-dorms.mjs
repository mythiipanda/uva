import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM } from "../src/lib/interface.ts";


const LANE_ID = "mccormick-residential-v1";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquireBrowserProofLock() {
  const started = Date.now();
  for (;;) {
    try {
      mkdirSync(LOCK_DIR);
      writeFileSync(path.join(LOCK_DIR, "owner"), `${LANE_ID}\n`, "utf8");
      process.once("exit", releaseBrowserProofLock);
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
  if (owner !== LANE_ID) return;
  unlinkSync(ownerPath);
  rmdirSync(LOCK_DIR);
}

const [url, outDir, label = "after", beforeReportPath] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-mccormick-georgian-dorms.mjs <url> <out-dir> [label] [before-report-json]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "mccormick-road-approach",
    note: "McCormick Road approach checking connected red-brick dormitory massing, repetitive punched windows, ground contact, white eaves, and dark pitched roofscape at outdoor walking scale",
    x: -676.8,
    z: 172.6,
    targetX: -655,
    targetZ: 68,
  },
  {
    id: "courtyard-interior-kent-dabney",
    note: "courtyard interior view checking path-facing edges, repetitive bays, raised-basement contact, restrained entries, and eave/roof articulation rather than blank party walls",
    x: -665,
    z: 55,
    targetX: -655,
    targetZ: 72,
  },
  {
    id: "central-lawn-side-context",
    note: "central Lawn-side context view from the east checking cohort scale, roofscape continuity, courtyard-edge depth, and restrained UVA brick/white-trim character",
    x: -590,
    z: 40,
    targetX: -655,
    targetZ: 58,
  },
  {
    id: "close-entry-window-bay-kent",
    note: "close walking-scale Kent entry and window bay checking recessed sash depth, trim hierarchy, masonry contact, stoop scale, and absence of floating flat appliques",
    x: -670.4,
    z: 64.7,
    targetX: -659.3,
    targetZ: 70.7,
  },
  {
    id: "glancing-hancock-facade-control",
    note: "glancing Hancock facade control checking repetitive bay rhythm, edge trim stability, entrance emphasis, roof planes, and z-fighting resistance at a shallow facade angle",
    x: -688,
    z: -2,
    targetX: -725,
    targetZ: -40,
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
  const object = result.group.getObjectByName("landmark-mccormick-georgian-dorm-cohort");
  const cost = meshAndTriangleCost(object);
  const consumedBuildingIds = [...result.consumedBuildingIds].filter((id) => ["w338429403", "w44528132", "w44528094"].includes(id));
  materials.dispose();
  return { ...(cost ?? { meshes: 0, triangles: 0, triangleBudget: null }), consumedBuildingIds };
}

await mkdir(outDir, { recursive: true });
const cost = landmarkCost();
const consoleErrors = [];
const pageErrors = [];
await acquireBrowserProofLock();
const browser = await chromium.launch({ headless: true, args: VULKAN_ARGS });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

await page.addInitScript(() => {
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
await page.waitForTimeout(2500);
const webglInfo = await page.evaluate(() => {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!gl) return { available: false, renderer: null, vendor: null };
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    available: true,
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: debug ? gl.getParameter(debug.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
  };
});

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
    player: state.player,
    world: state.world,
    renderer: state.renderer,
  });
}

const summary = {
  schemaVersion: 1,
  lane: LANE_ID,
  chromiumArgs: VULKAN_ARGS,
  webglInfo,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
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
const reportPath = path.join(outDir, `${label}-mccormick-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);

let comparison = null;
if (beforeReportPath) {
  const before = JSON.parse(await readFile(beforeReportPath, "utf8"));
  comparison = {
    beforeReport: beforeReportPath,
    afterReport: reportPath,
    landmarkCostDelta: {
      meshes: cost.meshes - (before.landmarkCost?.meshes ?? 0),
      triangles: cost.triangles - (before.landmarkCost?.triangles ?? 0),
    },
    views: results.map((afterView) => {
      const beforeView = before.views?.find((candidate) => candidate.id === afterView.id) ?? null;
      return {
        id: afterView.id,
        beforeFile: beforeView?.file ?? null,
        afterFile: afterView.file,
        renderer: {
          callsBefore: beforeView?.renderer?.calls ?? 0,
          callsAfter: afterView.renderer?.calls ?? 0,
          callsDelta: (afterView.renderer?.calls ?? 0) - (beforeView?.renderer?.calls ?? 0),
          trianglesBefore: beforeView?.renderer?.triangles ?? 0,
          trianglesAfter: afterView.renderer?.triangles ?? 0,
          trianglesDelta: (afterView.renderer?.triangles ?? 0) - (beforeView?.renderer?.triangles ?? 0),
        },
      };
    }),
  };
  await writeFile(path.join(outDir, "mccormick-proof-comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`);
}

await browser.close();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCost: cost, totals: summary.totals, comparison }, null, 2));
process.exit(summary.ok ? 0 : 1);
