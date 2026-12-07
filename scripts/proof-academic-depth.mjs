import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { buildCabellLandmark } from "../src/game/world/landmarks/cabell.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";

const [url, outDir, label = "after"] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-academic-depth.mjs <url> <out-dir> [label]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "old-cabell-lawn-arrival",
    note: "walking-scale Lawn arrival toward the hexastyle portico, full-width stone threshold stairs, recessed portals, and bay-aligned facade openings",
    x: -116.0,
    z: 273.0,
    targetX: -130.3,
    targetZ: 306.5,
  },
  {
    id: "old-cabell-close-portal-reveals",
    note: "close oblique facade detail for portal jambs, deep sash reveals, stone sills, plinth, and brick-to-trim transitions",
    x: -115.6,
    z: 286.1,
    targetX: -128.7,
    targetZ: 299.0,
  },
  {
    id: "new-cabell-south-lawn-arrival",
    note: "walking-scale South Lawn arrival toward the classroom mass, columned entry porch, projecting masonry bay rhythm, floor bands, and measured eave/roof transition",
    x: -219.34427219859003,
    z: 376.3225898652374,
    targetX: -167.2,
    targetZ: 345.05,
  },
  {
    id: "new-cabell-close-bay-depth",
    note: "close oblique facade detail for recessed punched glazing, shadow liners, full-height masonry bay piers, floor bands, and upper terrace edge",
    x: -137.5,
    z: 380.0,
    targetX: -140.0,
    targetZ: 373.5,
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
  const oldGroup = new THREE.Group();
  buildCabellLandmark(oldGroup, [0, 0], world, materials);
  const oldCabell = measureObject(oldGroup.getObjectByName("landmark-old-cabell-hall"));

  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  const result = buildLandmarks(snapshot, materials);
  const newCabellObject = result.group.getObjectByName("landmark-new-cabell-hall");
  const newCabell = measureObject(newCabellObject);
  materials.dispose();
  return {
    baselineCommit: "7098d235a83de34342a27415de669e6e35831da5",
    oldCabell: {
      before: { triangles: 3112, drawCallsIsolated: 1 },
      after: oldCabell,
      deltaTriangles: oldCabell.triangles - 3112,
    },
    newCabell: {
      before: { triangles: 2866, drawCallsIsolated: 2 },
      after: newCabell,
      deltaTriangles: newCabell.triangles - 2866,
    },
    combinedDeltaTriangles: (oldCabell.triangles - 3112) + (newCabell.triangles - 2866),
  };
}

await mkdir(outDir, { recursive: true });
const consoleErrors = [];
const pageErrors = [];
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
    measured: "integration-HEAD baseline triangle counts and current generated-geometry triangle counts are measured by traversing the isolated landmark meshes",
    derived: "facade reveal depths are walking-scale construction derivations from wall/pier plane offsets, not surveyed dimensions",
    inferred: "New Cabell bay piers and regularized fenestration remain explicitly inferred rather than measured facade evidence",
  },
  landmarkCost: measureLandmarkCosts(),
  views: results,
  consoleErrors,
  pageErrors,
};
await writeFile(path.join(outDir, `${label}-academic-depth-proof.json`), `${JSON.stringify(summary, null, 2)}\n`);
await browser.close();
console.log(JSON.stringify(summary, null, 2));
process.exit(summary.ok ? 0 : 1);
