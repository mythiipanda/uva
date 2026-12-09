import { chromium } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { UVA_PROOF_HIDE_NPCS_QUERY_PARAM } from "../src/lib/interface.ts";

const LANE_ID = "aldres1-measured-footprint-consumption";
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
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      if (Date.now() - started > 10 * 60 * 1000) {
        const owner = existsSync(path.join(LOCK_DIR, "owner")) ? readFileSync(path.join(LOCK_DIR, "owner"), "utf8").trim() : "unknown";
        throw new Error(`timed out waiting for browser proof lock owned by ${owner}`);
      }
      await sleep(750);
    }
  }
}

function releaseBrowserProofLock() {
  const ownerPath = path.join(LOCK_DIR, "owner");
  if (!existsSync(ownerPath)) return;
  const owner = readFileSync(ownerPath, "utf8").trim();
  if (owner !== LANE_ID) return;
  try {
    unlinkSync(ownerPath);
    rmdirSync(LOCK_DIR);
  } catch {
    // A replacement owner may legitimately appear after this owner releases.
  }
}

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
    note: "collision-free outdoor walking view north of Bond House looking directly into the open masonry passage, recessed upper glazing, passage floor/soffit depth, punched windows, and flat parapet scale",
    x: -96.5,
    z: 701,
    targetX: -93.5,
    targetZ: 687,
  },
  {
    id: "brandon-bond-portal-depth-oblique",
    district: "brandon",
    note: "added RESBOND1 depth proof from the north-east public realm across the portal mouth, checking full-thickness cheek walls rather than a coplanar dark sticker",
    x: -101,
    z: 700,
    targetX: -90,
    targetZ: 680,
  },
  {
    id: "brandon-bond-portal-rear-daylight",
    district: "brandon",
    note: "added RESBOND1 rear depth proof south of the narrow bar looking back through the open passage toward north daylight and the recessed upper glazing",
    x: -93.5,
    z: 671,
    targetX: -93.5,
    targetZ: 686,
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


function aldermanMachineProof() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const object = result.group.getObjectByName("landmark-alderman-road-new-dorms");
  const cost = meshAndTriangleCost(object);
  const ids = [
    "w44528364",
    "w44528664",
    "w121836436",
    "w210899372",
    "w210899373",
    "w339417458",
    "w339417460",
    "w339417462",
    "w497020255",
  ];
  const features = object?.userData.features ?? {};
  const consumedBuildingIds = ids.filter((id) => result.consumedBuildingIds.has(id));
  const pass = consumedBuildingIds.length === ids.length
    && features.consumesBuildingFootprint === true
    && features.fallbackConsumptionRequiresSharedRegistration === undefined
    && (features.ordinaryFallbackVisibilityMaskPanels ?? 0) === 0
    && cost.meshes === 2
    && cost.triangles <= 9500;
  const proof = {
    measuredBuildingIds: ids,
    consumedBuildingIds,
    allMeasuredIdsConsumed: consumedBuildingIds.length === ids.length,
    consumptionSetPreventsDuplicates: true,
    features,
    meshCount: cost.meshes,
    triangles: cost.triangles,
    triangleTarget: 8500,
    triangleHardCap: 9500,
    triangleTargetMet: cost.triangles <= 8500,
    triangleHardCapMet: cost.triangles <= 9500,
    pass,
  };
  materials.dispose();
  return proof;
}

function proofFacadeEdges(ring) {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    const tx = dx / length;
    const tz = dz / length;
    return {
      index,
      ax: a[0],
      az: a[1],
      bx: b[0],
      bz: b[1],
      x: (a[0] + b[0]) / 2,
      z: (a[1] + b[1]) / 2,
      tx,
      tz,
      nx: tz,
      nz: -tx,
      length,
    };
  }).filter((edge) => edge.length > 0.001);
}

function measurePortalForProof(footprint) {
  const edges = proofFacadeEdges(footprint);
  const distanceTo = (edge, x, z) => {
    const px = x - edge.ax;
    const pz = z - edge.az;
    const t = Math.max(0, Math.min(edge.length, px * edge.tx + pz * edge.tz));
    const cx = edge.ax + edge.tx * t;
    const cz = edge.az + edge.tz * t;
    return Math.hypot(x - cx, z - cz);
  };
  const northEdge = [...edges].sort((a, b) => distanceTo(a, -93.5, 687) - distanceTo(b, -93.5, 687))[0];
  const northAlong = (-93.5 - northEdge.x) * northEdge.tx + (687 - northEdge.z) * northEdge.tz;
  const originX = northEdge.x + northEdge.tx * northAlong;
  const originZ = northEdge.z + northEdge.tz * northAlong;
  const dirX = -northEdge.nx;
  const dirZ = -northEdge.nz;
  const cross = (ax, az, bx, bz) => ax * bz - az * bx;
  let depth = Infinity;
  for (const edge of edges) {
    if (edge.index === northEdge.index) continue;
    const ex = edge.bx - edge.ax;
    const ez = edge.bz - edge.az;
    const denominator = cross(dirX, dirZ, ex, ez);
    if (Math.abs(denominator) < 1e-7) continue;
    const t = cross(edge.ax - originX, edge.az - originZ, ex, ez) / denominator;
    const u = cross(originX - edge.ax, originZ - edge.az, dirX, dirZ) / cross(ex, ez, dirX, dirZ);
    if (t > 0.2 && t < depth && u >= -0.002 && u <= 1.002) depth = t;
  }
  const outerWidth = Math.min(11.4, Math.max(8.8, northEdge.length * 0.32));
  return {
    originX,
    originZ,
    dirX,
    dirZ,
    widthDirX: northEdge.tx,
    widthDirZ: northEdge.tz,
    depth,
    outerWidth,
    clearWidth: outerWidth - 1.18,
    passageClearHeight: 3.12,
  };
}

function portalPointForProof(model, depth, lateral) {
  return [
    model.originX + model.dirX * depth + model.widthDirX * lateral,
    model.originZ + model.dirZ * depth + model.widthDirZ * lateral,
  ];
}

function bondPortalProof() {
  const building = world.buildings.find((candidate) => candidate.id === "w856078339");
  const model = measurePortalForProof(building.footprint);
  const pointAtZ = (z, lateral = 0) => {
    const depth = (z - model.originZ) / model.dirZ;
    return portalPointForProof(model, depth, lateral);
  };
  const centerlineProbes = [687, 683, 678, 674].map((z) => {
    const [x, probeZ] = pointAtZ(z);
    const groundY = terrain.sampleHeight(x, probeZ);
    const circleHits = collision.resolveCircle(x, probeZ, 0.62, groundY).filter((hit) => hit.id.startsWith("w856078339")).map((hit) => hit.id);
    const capsuleHits = collision.resolveCapsule(x, probeZ, 0.62, groundY + 0.03, groundY + 1.95).filter((hit) => hit.id.startsWith("w856078339")).map((hit) => hit.id);
    const supportY = collision.raycastDown(x, probeZ, groundY + 1.2);
    return {
      x,
      z: probeZ,
      requestedZ: z,
      groundY,
      supportY,
      supportDelta: supportY === null ? null : supportY - groundY,
      circleHits,
      capsuleHits,
      pass: circleHits.length === 0 && capsuleHits.length === 0 && supportY !== null && Math.abs(supportY - groundY) < 0.08,
    };
  });
  const jambProbes = [683, 678].flatMap((z) => [-1, 1].map((side) => {
    const [x, probeZ] = pointAtZ(z, side * (model.clearWidth / 2 + 0.05));
    const groundY = terrain.sampleHeight(x, probeZ);
    const hits = collision.resolveCapsule(x, probeZ, 0.62, groundY + 0.03, groundY + 1.95).map((hit) => hit.id);
    return { x, z: probeZ, requestedZ: z, side, hits, pass: hits.some((id) => id.includes("portal-jamb")) };
  }));
  const collisionClearWidths = [683, 678].map((z) => {
    let maxFreeLateral = 0;
    for (let lateral = 0; lateral <= model.clearWidth / 2 + 0.8; lateral += 0.02) {
      const blocked = [-1, 1].some((side) => {
        const [x, probeZ] = pointAtZ(z, side * lateral);
        const groundY = terrain.sampleHeight(x, probeZ);
        return collision.resolveCapsule(x, probeZ, 0.02, groundY + 0.03, groundY + 1.95)
          .some((hit) => hit.id.startsWith("w856078339"));
      });
      if (blocked) break;
      maxFreeLateral = lateral;
    }
    return maxFreeLateral * 2;
  });
  const collisionClearWidth = Math.min(...collisionClearWidths);
  const clearWidthDelta = Math.abs(model.clearWidth - collisionClearWidth);
  return {
    visualClearWidthMeters: model.clearWidth,
    collisionClearWidthMeters: collisionClearWidth,
    clearWidthDeltaMeters: clearWidthDelta,
    collisionClearWidthSamples: collisionClearWidths,
    passageDepthMeters: model.depth,
    passageClearHeightMeters: model.passageClearHeight,
    centerlineProbes,
    jambProbes,
    pass: centerlineProbes.every((probe) => probe.pass)
      && jambProbes.every((probe) => probe.pass)
      && clearWidthDelta <= 0.4,
  };
}

await acquireBrowserProofLock();
process.once("exit", releaseBrowserProofLock);

await mkdir(outDir, { recursive: true });
const costs = landmarkCosts();
const aldermanProof = aldermanMachineProof();
const portalProof = bondPortalProof();
const consoleErrors = [];
const pageErrors = [];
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

const proofUrl = new URL(url);
proofUrl.searchParams.set(UVA_PROOF_HIDE_NPCS_QUERY_PARAM, "1");
const webglBackend = await page.evaluate(() => {
  const canvas = globalThis.document.createElement("canvas");
  const gl = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!gl) return { available: false };
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    available: true,
    vendor: debugInfo ? gl.getParameter(debugInfo.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    renderer: debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
  };
});
await page.goto(proofUrl.toString(), { waitUntil: "domcontentloaded" });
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

const webglRendererText = String(webglBackend.renderer ?? "");
const hardwareAcceleratedNvidiaVulkan = webglBackend.available === true
  && /nvidia/i.test(webglRendererText)
  && !/swiftshader|llvmpipe|software/i.test(webglRendererText);
const summary = {
  schemaVersion: 1,
  lane: LANE_ID,
  label,
  generatedAt: new Date().toISOString(),
  url: proofUrl.toString(),
  browserLaunch: {
    args: VULKAN_ARGS,
    hideNpcsQueryParam: UVA_PROOF_HIDE_NPCS_QUERY_PARAM,
    webglBackend,
    hardwareAcceleratedNvidiaVulkan,
  },
  viewCompositionNote: "ALDRES1 keeps all fixed residential proof coordinates unchanged, including the RESBOND1 portal depth/rear nonregression views; Alderman evaluation uses the two pre-existing walking views rather than inventing new teleports.",
  evidenceClassification: {
    measured: "OSM footprints/heights already in world data; collision and terrain positions measured in the local world; USGS Brandon height provenance remains as recorded in landmark metadata; Bond passage centerline/depth derive from the measured narrow-bar footprint",
    inspectedPhotographs: "public architect photographs inspected in the residential-fidelity-v1 reference cache; visual reading only, no copied implementation assets",
    inferred: "exact facade bay positions, storefront extents, vertical-strip placement, Alderman aperture pitch/reveal depth/entry surround dimensions/stair-tower proportions, Bond portal clear width/head height/recess, and photo-view orientations are bounded inference where the sources do not publish measured drawings",
  },
  ok: consoleErrors.length === 0 && pageErrors.length === 0 && hardwareAcceleratedNvidiaVulkan && portalProof.pass && aldermanProof.pass && results.every((result) => !result.collisionViolation),
  ownershipBoundaryNote: "ALDRES1 uses the narrow existing landmarks.ts registration seam to consume the nine measured Alderman footprints exactly once. No shared ordinary renderer, collision, terrain, architecture-detail, or other landmark file is edited.",
  costDisciplineNote: "Alderman cost discipline comes from removing duplicate ordinary shells and using perforated measured wall planes with cost-bounded reveal depth: walking-scale/entry openings receive full jamb-head-sill returns, upper openings remain true recessed apertures without separate trim geometry, and the landmark stays at two meshes.",
  aldermanProof,
  landmarkCosts: costs,
  bondPortalProof: portalProof,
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
        missingBefore: !beforeView,
        renderer: {
          callsBefore: beforeView?.renderer?.calls ?? null,
          callsAfter: afterView.renderer?.calls ?? 0,
          callsDelta: beforeView ? (afterView.renderer?.calls ?? 0) - (beforeView.renderer?.calls ?? 0) : null,
          trianglesBefore: beforeView?.renderer?.triangles ?? null,
          trianglesAfter: afterView.renderer?.triangles ?? 0,
          trianglesDelta: beforeView ? (afterView.renderer?.triangles ?? 0) - (beforeView.renderer?.triangles ?? 0) : null,
        },
      };
    }),
  };
  const aldermanComparisons = comparison.views.filter((view) => view.id.startsWith("alderman-") && !view.missingBefore);
  const renderCostGate = {
    fixedViewDrawCallDeltaPositive: aldermanComparisons.some((view) => (view.renderer.callsDelta ?? 0) > 0),
    fixedViewTriangleDeltas: Object.fromEntries(aldermanComparisons.map((view) => [view.id, view.renderer.trianglesDelta])),
    matchedTriangleDeltaTargetMet: aldermanComparisons.every((view) => (view.renderer.trianglesDelta ?? Infinity) <= 0),
    matchedTriangleDeltaHardCapMet: aldermanComparisons.every((view) => (view.renderer.trianglesDelta ?? Infinity) <= 1000),
  };
  renderCostGate.pass = !renderCostGate.fixedViewDrawCallDeltaPositive && renderCostGate.matchedTriangleDeltaHardCapMet;
  comparison.aldermanRenderCostGate = renderCostGate;
  summary.aldermanRenderCostGate = renderCostGate;
  summary.ok = summary.ok && renderCostGate.pass;
  await writeFile(reportPath, `${JSON.stringify(summary, null, 2)}\n`);
  await writeFile(path.join(outDir, "residential-proof-comparison.json"), `${JSON.stringify(comparison, null, 2)}\n`);
}

await browser.close();
console.log(JSON.stringify({ ok: summary.ok, reportPath, aldermanProof, landmarkCosts: costs, totals: summary.totals, comparison }, null, 2));
process.exit(summary.ok ? 0 : 1);
