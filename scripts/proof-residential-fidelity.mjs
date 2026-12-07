import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [url, outDir, label = "after", beforeReportPath] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-residential-fidelity.mjs <url> <out-dir> [label] [before-report-json]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const collision = createCollisionSystem(world);
const terrain = createTerrainSampler(world.terrain);

const views = [
  {
    id: "mccormick-kent-dabney-walk",
    district: "mccormick",
    note: "walking-scale McCormick edge view of red-brick Georgian dormitory massing, white sash rhythm, entrances, water tables, and pitched slate roofs",
    x: -682,
    z: 62,
    targetX: -657,
    targetZ: 65,
  },
  {
    id: "mccormick-connected-cohort-oblique",
    district: "mccormick",
    note: "oblique McCormick cohort street-wall view checking connected but distinct measured footprints and roofscape continuity",
    x: -620,
    z: 5,
    targetX: -665,
    targetZ: 40,
  },
  {
    id: "alderman-courtyard-stair-tower",
    district: "alderman",
    note: "Alderman courtyard walking view toward a new-dorm glazed corner stair tower, white upper floor band, broad eave, brick base, and entrance canopy",
    x: -1086,
    z: 199,
    targetX: -1117,
    targetZ: 240,
  },
  {
    id: "alderman-commons-entry-walk",
    district: "alderman",
    note: "Alderman pedestrian-path view toward the commons/entry frontage testing ground-floor storefronts, brick piers, pale upper band, and roof edge",
    x: -1094,
    z: 197,
    targetX: -1035,
    targetZ: 221,
  },
  {
    id: "brandon-green-street-gaston",
    district: "brandon",
    note: "Brandon Avenue Green Street walking view toward Gaston/Ramazani red-brick massing, continuous ground-floor glass, punched windows, and vertical recessed strips",
    x: -67.5,
    z: 582,
    targetX: -95,
    targetZ: 610,
  },
  {
    id: "brandon-bond-portal-terminus",
    district: "brandon",
    note: "collision-free outdoor walking view north of Bond House looking directly into the recessed masonry portal, upper glazing, passage floor/soffit depth, punched windows, and flat parapet scale",
    x: -96.5,
    z: 701,
    targetX: -93.5,
    targetZ: 687,
  },
];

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
  return {
    meshes,
    triangles: Math.round(triangles),
    triangleBudget: object.userData.triangleBudget ?? null,
  };
}

function landmarkCosts() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const names = [
    "landmark-mccormick-georgian-dorm-cohort",
    "landmark-alderman-road-new-dorms",
    "landmark-brandon-residential",
  ];
  const costs = Object.fromEntries(names.map((name) => [name, meshAndTriangleCost(result.group.getObjectByName(name))]));
  materials.dispose();
  return costs;
}

await mkdir(outDir, { recursive: true });
const costs = landmarkCosts();
const consoleErrors = [];
const pageErrors = [];
const browser = await chromium.launch({ headless: true });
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
  results.push({
    id: view.id,
    district: view.district,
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
  lane: "residential-integration-fidelity-v2",
  label,
  generatedAt: new Date().toISOString(),
  url,
  viewCompositionNote: "v2 keeps the v1 Alderman and Brandon Green Street walking views fixed for comparison and replaces only the mistaken Bond outer-edge camera with a close collision-free portal-front camera at [-96.5,701]; all positions are outdoor and terrain/raycast checked.",
  evidenceClassification: {
    measured: "OSM footprints/heights already in world data; collision and terrain positions measured in the local world; USGS Brandon height provenance remains as recorded in landmark metadata",
    inspectedPhotographs: "public architect photographs inspected in the residential-fidelity-v1 reference cache; visual reading only, no copied implementation assets",
    inferred: "exact facade bay positions, storefront extents, vertical-strip placement, Alderman perimeter thinning/mask depth, entry surround dimensions, Bond portal cavity depth, and photo-view orientations are bounded inference where the sources do not publish measured drawings",
  },
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && results.every((result) => !result.collisionViolation),
  ownershipBoundaryNote: "Alderman true fallback consumption still requires the shared landmarks.ts consumption registry outside this lane. v2 therefore proves a measured-depth opaque masonry masking tier and records the boundary explicitly instead of mutating shared registration or world data.",
  costDisciplineNote: "Alderman upper/mid-facade punched windows use distance-banded trim omission: near-ground and walking-scale windows retain trim geometry, while small upper openings rely on the glass reflection/muntin material. This pays for perimeter rhythm expansion and fallback masking with only a small net triangle increase; draw-call mesh count remains unchanged.",
  landmarkCosts: costs,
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
const reportPath = path.join(outDir, `${label}-residential-proof.json`);
await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);

let comparison = null;
if (beforeReportPath) {
  const before = JSON.parse(await readFile(beforeReportPath, "utf8"));
  comparison = {
    beforeReport: beforeReportPath,
    afterReport: reportPath,
    landmarkCostDelta: Object.fromEntries(Object.entries(costs).map(([name, afterCost]) => [name, {
      meshes: afterCost.meshes - (before.landmarkCosts?.[name]?.meshes ?? 0),
      triangles: afterCost.triangles - (before.landmarkCosts?.[name]?.triangles ?? 0),
      trianglesBefore: before.landmarkCosts?.[name]?.triangles ?? 0,
      trianglesAfter: afterCost.triangles,
    }])),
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
  await writeFile(path.join(outDir, "residential-proof-comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`);
}

await browser.close();
console.log(JSON.stringify({ ok: summary.ok, reportPath, landmarkCosts: costs, totals: summary.totals, comparison }, null, 2));
process.exit(summary.ok ? 0 : 1);
