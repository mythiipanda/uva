import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync, rmdirSync, unlinkSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";


const browserLockDir = "/tmp/uva-browser-proof.lock";
const browserOwnerPath = path.join(browserLockDir, "owner");
let browserLockHeld = false;

function acquireBrowserLock() {
  try {
    mkdirSync(browserLockDir);
    writeFileSync(browserOwnerPath, "academic-landmark-fidelity-v1\n");
    browserLockHeld = true;
  } catch (error) {
    const owner = (() => {
      try { return readFileSync(browserOwnerPath, "utf8").trim(); } catch { return "unknown"; }
    })();
    throw new Error(`browser proof lock is held by ${owner}; refusing overlapping browser/GPU proof`);
  }
}

function releaseBrowserLock() {
  if (!browserLockHeld) return;
  try {
    if (readFileSync(browserOwnerPath, "utf8").trim() === "academic-landmark-fidelity-v1") {
      unlinkSync(browserOwnerPath);
      rmdirSync(browserLockDir);
    }
  } catch {
    // Do not recursive-delete or otherwise disturb a lock whose ownership changed.
  }
  browserLockHeld = false;
}
process.once("exit", releaseBrowserLock);

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-academic-landmarks.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "fralin-arrival",
    note: "canonical-style outdoor arrival for the Bayly/Fralin east front, wing round windows, pedimented entrance bay, stairs, rails, and slate roof edge",
    x: 44,
    z: -270,
    targetX: 32.35,
    targetZ: -280.5,
  },
  {
    id: "fralin-entrance-close",
    note: "walking-scale close view of the recessed arched portal, flanking sash/circular-window rhythm, masonry apron panels, threshold steps, and wrought-iron rails",
    x: 38,
    z: -276,
    targetX: 41.4,
    targetZ: -299.7,
  },
  {
    id: "memorial-gym-arrival",
    note: "canonical-style outdoor arrival for the five giant arched gymnasium bays, column order, pedimented roofline, and three-row wing sash rhythm",
    x: -267.26516018098016,
    z: -195.7331854482763,
    targetX: -316.8651601809802,
    targetZ: -195.7331854482763,
  },
  {
    id: "memorial-gym-entrance-close",
    note: "walking-scale close view of subdivided lower gym sash, central paired doors/transom, impost lines, threshold steps, and masonry panels",
    x: -286,
    z: -196,
    targetX: -315,
    targetZ: -196,
  },
  {
    id: "shannon-frontage",
    note: "canonical-style outdoor University Avenue frontage with deep arched reading-room window reveals, terrace, entries, cornice, and parapet",
    x: -96.1895950311964,
    z: -158.06458733668708,
    targetX: -143.785,
    targetZ: -148.529,
  },
  {
    id: "shannon-entrance-close",
    note: "close north entry portals, stair/tread/rail contact, lower windows, arched reading-room glass, casing, and shadow liners",
    x: -127.34333800737008,
    z: -166.07409021220505,
    targetX: -143.5538364797381,
    targetZ: -148.5392751496686,
  },
  {
    id: "shannon-south-roofline",
    note: "south entrance/plinth, hillside stairs/rails, rear upper windows, deep arch casings, roofline, and clerestory monitor",
    x: -183.11192216209307,
    z: -56.15200407216861,
    targetX: -172.87798954775246,
    targetZ: -80.0531886295318,
  },
];

function yawToward(fromX, fromZ, toX, toZ) {
  return Math.atan2(-(toX - fromX), -(toZ - fromZ));
}

function measureObject(object) {
  let triangles = 0;
  let meshes = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshes += 1;
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return { triangles: Math.round(triangles), drawCallsIsolated: meshes };
}

function measureLandmarkCosts() {
  const materials = createWorldMaterials();
  const ids = ["shannon-library", "fralin-museum", "memorial-gymnasium"];
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => ids.includes(building.landmarkId))));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => ids.includes(landmark.id))));
  const result = buildLandmarks(snapshot, materials);
  const before = {
    "shannon-library": { triangles: 9165, drawCallsIsolated: 2 },
    "fralin-museum": { triangles: 937, drawCallsIsolated: 2 },
    "memorial-gymnasium": { triangles: 1031, drawCallsIsolated: 2 },
  };
  const costs = {};
  for (const id of ids) {
    const object = result.group.getObjectByName(`landmark-${id}`);
    const after = measureObject(object);
    costs[id] = {
      before: before[id],
      after,
      deltaTriangles: after.triangles - before[id].triangles,
      deltaDrawCallsIsolated: after.drawCallsIsolated - before[id].drawCallsIsolated,
    };
  }
  materials.dispose();
  return {
    baselineCommit: "5774ac29d61259731fce6631321f9153bf398936",
    costs,
    combinedDeltaTriangles: Object.values(costs).reduce((sum, cost) => sum + cost.deltaTriangles, 0),
  };
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
acquireBrowserLock();
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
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
  await page.waitForTimeout(900);
  const filename = `${String(index + 1).padStart(2, "0")}-${label}-${view.id}.png`;
  await page.screenshot({ path: path.join(outDir, filename), timeout: 60000 });
  const state = await page.evaluate(() => ({
    player: window.__UVA_PERF__?.getPlayer() ?? null,
    renderer: window.__UVA_PERF__?.getRendererInfo() ?? null,
  }));
  const circleHits = collision.resolveCircle(view.x, view.z, 0.62, groundY).map((hit) => hit.id);
  const capsuleHits = collision.resolveCapsule(view.x, view.z, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
  const neighborHeights = [[0.45, 0], [-0.45, 0], [0, 0.45], [0, -0.45]]
    .map(([dx, dz]) => terrain.sampleHeight(view.x + dx, view.z + dz));
  const terrainSpan = Math.max(...neighborHeights, groundY) - Math.min(...neighborHeights, groundY);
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
    collisionCircleHits: circleHits,
    collisionCapsuleHits: capsuleHits,
    collisionViolation: circleHits.length > 0 || capsuleHits.length > 0,
    terrainSpanWithinHalfMeterRadius: Number(terrainSpan.toFixed(4)),
    terrainStable: terrainSpan < 0.35,
    player: state.player,
    renderer: state.renderer,
  });
}

const summary = {
  schemaVersion: 1,
  label,
  generatedAt: new Date().toISOString(),
  url,
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation && result.terrainStable),
  totals: {
    views: results.length,
    collisionViolations: results.filter((result) => result.collisionViolation).length,
    unstableTerrainViews: results.filter((result) => !result.terrainStable).length,
    consoleErrors: consoleErrors.length,
    pageErrors: pageErrors.length,
  },
  evidenceSeparation: {
    measured: "integration-HEAD baseline triangle counts and current generated-geometry triangle counts measured by traversing isolated landmark meshes; proof camera terrain/collision state measured from world data",
    derived: "portal, jamb, sash subdivision, step, rail, casing, and panel dimensions are walking-scale derivations from the cited historic elevations/photographs and the measured OSM massing",
    inferred: "exact individual sash muntin spacing, rail posts, and hidden facade registration remain inferred and are intentionally restrained rather than measured-fidelity claims",
  },
  landmarkCost: measureLandmarkCosts(),
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-academic-landmarks-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
