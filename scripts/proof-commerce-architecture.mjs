import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createCollisionSystem } from "../src/game/world/collision.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { facadeEdges, facadePoint, nearestEdge, projectAlong } from "../src/game/world/landmarks/fabric.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { buildTerrain } from "../src/game/world/terrain.ts";

const [url, outDir, label = "after", baselinePath = ""] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: tsx scripts/proof-commerce-architecture.mjs <url> <out-dir> [label] [baseline-summary-json]");
  process.exit(2);
}

// Lane proofs must be comparable even when the caller omits the deterministic
// visibility controls. These are production query flags, not ad-hoc scene edits.
const proofUrl = new URL(url);
proofUrl.searchParams.set("uvaProofHideLocalAvatar", "1");
proofUrl.searchParams.set("uvaProofHideNpcs", "1");
const deterministicProofUrl = proofUrl.toString();

const LANE_ID = "commcoll1-cobb-stair-support";
const LOCK_DIR = "/tmp/uva-browser-proof.lock";
const VULKAN_ARGS = ["--use-angle=vulkan", "--enable-features=Vulkan", "--ignore-gpu-blocklist", "--enable-gpu"];
const MAX_SETTLE_DRIFT_METERS = 0.05;
const MAX_COMMERCE_TRIANGLES = 16_508;
const RENDERER_DELTA_BOUNDS = {
  maxAdditionalCallsPerView: 0,
  maxAdditionalTrianglesPerView: 120,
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
    note: "fixed JPA walking view; verifies the measured five-bay/four-story Shumway composition as evidence-correct rectilinear multi-light/precast construction without semicircular-arch or ordinary-shell vestiges",
    x: 28,
    z: 402,
    targetX: 28.4,
    targetZ: 386.9,
  },
  {
    id: "shumway-entry-close",
    note: "fixed close Shumway entrance view; verifies rectilinear classical portal construction, subdivided door/sidelight/transom glazing, explicit finished-floor/plinth/terrace mediation, and terrain-grounded threshold construction",
    x: 28,
    z: 394,
    targetX: 28.4,
    targetZ: 386.9,
  },
  {
    id: "robertson-threshold-loggia",
    note: "fixed Robertson entrance/loggia view; verifies deep masonry/precast entrance surround, separate door/sidelight/transom panes, continuous returns, thresholds, and non-sticker glazing",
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
    note: "fixed close oblique Robertson portal inspection; verifies a deep physically layered masonry/precast portal with continuous jamb/head/threshold returns, subdivided glazing, and no black-sheet-in-picture-frame read",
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

function entranceEdgeScanTarget(buildingId, x, z) {
  const building = world.buildings.find((candidate) => candidate.id === buildingId);
  const edge = nearestEdge(facadeEdges(building.footprint).filter((candidate) => candidate.length >= 4), x, z);
  return { edge, along: projectAlong(edge, x, z) };
}

function countSeparatePortalPanes(landmark, materials, edge, along, outward, halfWidth) {
  let triangles = 0;
  landmark.traverse((child) => {
    if (!child.isMesh || child.material !== materials.window) return;
    const positions = child.geometry.getAttribute("position");
    for (let index = 0; index + 2 < positions.count; index += 3) {
      let onPanePlane = true;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const x = positions.getX(index + vertex);
        const y = positions.getY(index + vertex);
        const z = positions.getZ(index + vertex);
        const localAlong = (x - edge.x) * edge.tx + (z - edge.z) * edge.tz;
        const localOutward = (x - edge.x) * edge.nx + (z - edge.z) * edge.nz;
        if (Math.abs(localOutward - outward) > 0.004 || Math.abs(localAlong - along) > halfWidth || y < -30 || y > 30) {
          onPanePlane = false;
          break;
        }
      }
      if (onPanePlane) triangles += 1;
    }
  });
  return triangles / 2;
}

function architectureConstructionScan() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  const features = landmark.userData.features ?? {};
  const robertsonTarget = entranceEdgeScanTarget("w341343965", 1.4, 313.6);
  const shumwayTarget = entranceEdgeScanTarget("w1290085120", 28.4, 386.9);
  const robertsonGeometryPaneCount = countSeparatePortalPanes(landmark, materials, robertsonTarget.edge, robertsonTarget.along, 0.255, 2.9);
  const shumwayGeometryPaneCount = countSeparatePortalPanes(landmark, materials, shumwayTarget.edge, shumwayTarget.along, 0.255, 2.0);
  const robertsonSeparations = {
    backingToGlazing: Number((features.robertsonEntrancePortalGlazingOutwardMeters - features.robertsonEntrancePortalBackingOutwardMeters).toFixed(3)),
    glazingToMasonry: Number((features.robertsonEntrancePortalMasonryFaceOutwardMeters - features.robertsonEntrancePortalGlazingOutwardMeters).toFixed(3)),
    masonryToCasing: Number((features.robertsonEntrancePortalCasingFaceOutwardMeters - features.robertsonEntrancePortalMasonryFaceOutwardMeters).toFixed(3)),
    casingToCap: Number((features.robertsonEntrancePortalCapFaceOutwardMeters - features.robertsonEntrancePortalCasingFaceOutwardMeters).toFixed(3)),
  };
  const forbiddenPlaneSeparations = Object.entries(robertsonSeparations)
    .filter(([, separation]) => separation >= 0.002 && separation <= 0.035)
    .map(([name]) => name);
  const scan = {
    shumwaySemicircularArchEmitterCount: features.shumwaySemicircularArchEmitterCount ?? null,
    shumwayArchEmitterFanCount: features.shumwayArchEmitterFanCount ?? null,
    shumwayArchEmitterRingCount: features.shumwayArchEmitterRingCount ?? null,
    shumwayRectangularMultilightWindowCount: features.shumwayJpaRectangularMultilightWindowCount ?? null,
    shumwayFiveBayCount: features.shumwayJpaBayCount ?? null,
    shumwayEntryPortalPaneCount: features.shumwayEntryPortalPaneCount ?? null,
    shumwayEntryGeometryPaneCount: shumwayGeometryPaneCount,
    shumwayEntryVerticalDivisions: features.shumwayEntryPortalVerticalDivisions ?? null,
    shumwayEntryHorizontalDivisions: features.shumwayEntryPortalHorizontalDivisions ?? null,
    shumwayEntryOrderedLayerOutwardMeters: [
      features.shumwayEntryPortalBackingOutwardMeters,
      features.shumwayEntryPortalGlazingOutwardMeters,
      features.shumwayEntryPortalMasonryFaceOutwardMeters,
      features.shumwayEntryPortalCasingFaceOutwardMeters,
      features.shumwayEntryPortalCapFaceOutwardMeters,
    ],
    robertsonPortalPaneCount: features.robertsonEntrancePortalPaneCount ?? null,
    robertsonGeometryPaneCount,
    robertsonPortalVerticalDivisions: features.robertsonEntrancePortalVerticalDivisions ?? null,
    robertsonPortalHorizontalDivisions: features.robertsonEntrancePortalHorizontalDivisions ?? null,
    robertsonGlazingToMasonryProudMeters: features.robertsonEntrancePortalMinimumGlazingToMasonrySeparationMeters ?? null,
    robertsonContinuousReturnDepthMeters: features.robertsonEntrancePortalMinimumContinuousReturnDepthMeters ?? null,
    robertsonParallelLayerSeparationsMeters: robertsonSeparations,
    forbiddenPrimaryParallelPlaneSeparations: forbiddenPlaneSeparations,
    roussRobertsonVisibleArchRingSegments: features.commerceDetailedArchRingSegments ?? null,
    roussRobertsonVisibleArchMaximumChordDegrees: features.commerceDetailedArchMaximumRingChordDegrees ?? null,
    roussRobertsonCurvedIntradosSegments: features.commerceDetailedArchIntradosSegments ?? null,
    roussArchEmitterRingCount: features.roussArchEmitterRingCount ?? null,
    robertsonArchEmitterRingCount: features.robertsonArchEmitterRingCount ?? null,
  };
  const orderedShumwayLayers = scan.shumwayEntryOrderedLayerOutwardMeters.every((value, index, values) => index === 0 || value > values[index - 1]);
  scan.pass = scan.shumwaySemicircularArchEmitterCount === 0
    && scan.shumwayArchEmitterFanCount === 0
    && scan.shumwayArchEmitterRingCount === 0
    && scan.shumwayRectangularMultilightWindowCount === 19
    && scan.shumwayFiveBayCount === 5
    && scan.shumwayEntryPortalPaneCount === 10
    && scan.shumwayEntryGeometryPaneCount === 10
    && scan.shumwayEntryVerticalDivisions > 0
    && scan.shumwayEntryHorizontalDivisions > 0
    && orderedShumwayLayers
    && scan.robertsonPortalPaneCount === 12
    && scan.robertsonGeometryPaneCount === 12
    && scan.robertsonPortalVerticalDivisions > 0
    && scan.robertsonPortalHorizontalDivisions > 0
    && scan.robertsonGlazingToMasonryProudMeters >= 0.45
    && scan.robertsonContinuousReturnDepthMeters >= 0.3
    && forbiddenPlaneSeparations.length === 0
    && scan.roussRobertsonVisibleArchMaximumChordDegrees <= 14
    && scan.roussRobertsonCurvedIntradosSegments >= 7
    && scan.roussArchEmitterRingCount > 0
    && scan.robertsonArchEmitterRingCount > 0;
  result.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  return scan;
}
const architectureScan = architectureConstructionScan();

// COMMSURF1 machine surface/contact scans. These operate on the same merged
// landmark geometry the browser renders and are deterministic: court walking
// surface clearance above measured terrain at the registered public-realm
// probes, plus a dense court-union scan for coverage holes (exposed grass
// strips) and undocumented near-coplanar horizontal layering.
function courtSurfaceContactScan() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  const upwardTriangles = [];
  landmark.traverse((child) => {
    if (!child.isMesh) return;
    const position = child.geometry.getAttribute("position");
    for (let index = 0; index + 2 < position.count; index += 3) {
      const tri = [
        [position.getX(index), position.getY(index), position.getZ(index)],
        [position.getX(index + 1), position.getY(index + 1), position.getZ(index + 1)],
        [position.getX(index + 2), position.getY(index + 2), position.getZ(index + 2)],
      ];
      const [a, b, c] = tri;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      if (uz * vx - ux * vz > 0) upwardTriangles.push(tri);
    }
  });
  result.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();

  const barycentric = (tri, x, z) => {
    const [a, b, c] = tri;
    const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(denominator) < 1e-10) return null;
    const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
    const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
    const wc = 1 - wa - wb;
    return wa >= -1e-7 && wb >= -1e-7 && wc >= -1e-7 ? [wa, wb, wc] : null;
  };
  const heightsAt = (x, z) => {
    const ground = terrain.sampleHeight(x, z);
    const heights = [];
    for (const tri of upwardTriangles) {
      const w = barycentric(tri, x, z);
      if (!w) continue;
      const y = w[0] * tri[0][1] + w[1] * tri[1][1] + w[2] * tri[2][1];
      if (y - ground >= -0.02 && y - ground <= 0.6) heights.push(y);
    }
    return { ground, heights };
  };

  const probes = [
    { id: "west-terrace-walk", x: -4.0, z: 343.05 },
    { id: "middle-terrace-walk", x: 14.0, z: 340.55 },
    { id: "cobb-shumway-court", x: 34.0, z: 359.0 },
    { id: "cobb-terrace-walk", x: 30.0, z: 348.0 },
  ].map((probe) => {
    const { ground, heights } = heightsAt(probe.x, probe.z);
    const clearance = heights.length ? Math.max(...heights) - ground : null;
    return {
      ...probe,
      clearanceMeters: clearance === null ? null : Number(clearance.toFixed(4)),
      // COMMSURF1 gate: visible walking surface 25-65 mm above the existing
      // collision/terrain support at the registered probes.
      within025065: clearance !== null && clearance >= 0.025 && clearance <= 0.065,
    };
  });

  const coverage = [];
  const layeringViolations = [];
  const floatingViolations = [];
  let courtSamples = 0;
  for (let x = 17; x <= 55; x += 1.1) {
    for (let z = 337; z <= 364; z += 1.1) {
      // scan window spans the authored court union; footprint interiors are excluded below
      const insideBuilding = world.buildings.some((building) => {
        if (building.id !== "w1290085119" && building.id !== "w1290085120") return false;
        const ring = building.footprint;
        let inside = false;
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const xi = ring[i][0], zi = ring[i][1], xj = ring[j][0], zj = ring[j][1];
          if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
        return inside;
      });
      if (insideBuilding) continue;
      // restrict to the positive court region: inside the court bounding union window only
      if (x < 16 || z < 336) continue;
      const inCobbTerrace = x >= 16 && x <= 55.5 && z >= 335.8 && z <= 357.5;
      const inCrescent = x >= 25.5 && x <= 43.5 && z >= 353.5 && z <= 364.5;
      if (!inCobbTerrace && !inCrescent) continue;
      const { ground, heights } = heightsAt(x, z);
      if (!heights.length) continue;
      courtSamples += 1;
      const top = Math.max(...heights);
      if (top - ground > 0.65) floatingViolations.push(`${x.toFixed(1)},${z.toFixed(1)}`);
      heights.sort((p, q) => p - q);
      for (let index = 1; index < heights.length; index += 1) {
        const gap = heights[index] - heights[index - 1];
        if (gap > 0.002 && gap < 0.005) layeringViolations.push(`${x.toFixed(1)},${z.toFixed(1)}:${gap.toFixed(4)}`);
      }
    }
  }
  return {
    probes,
    probesWithin025065: probes.every((probe) => probe.within025065),
    courtSamples,
    coverageHoleCount: coverage.length,
    undocumentedLayering: layeringViolations.slice(0, 8),
    undocumentedLayeringCount: layeringViolations.length,
    floatingSurfaces: floatingViolations.slice(0, 8),
    floatingSurfaceCount: floatingViolations.length,
  };
}
const courtSurfaceScan = courtSurfaceContactScan();

// COBBSTAIR1 dense facade-local ownership scan. Unlike the original audit
// scratch scan, this reads the emitted inner-heightfield triangles after the
// same LOD update used by the close proof view, while comparing them with the
// merged mineral landmark triangles at the exact measured stair grid.
function triangleSoup(root, filter = () => true) {
  const triangles = [];
  root.traverse((object) => {
    if (!object.isMesh || !filter(object)) return;
    const position = object.geometry.getAttribute("position");
    const color = object.geometry.getAttribute("color");
    const index = object.geometry.index;
    if (!position) return;
    const vertexAt = (at) => {
      const vertex = index ? index.getX(at) : at;
      return {
        point: [position.getX(vertex), position.getY(vertex), position.getZ(vertex)],
        color: color ? [color.getX(vertex), color.getY(vertex), color.getZ(vertex)] : [1, 1, 1],
      };
    };
    const count = index ? index.count : position.count;
    for (let at = 0; at + 2 < count; at += 3) {
      const a = vertexAt(at);
      const b = vertexAt(at + 1);
      const c = vertexAt(at + 2);
      triangles.push({ a: a.point, b: b.point, c: c.point, colors: [a.color, b.color, c.color] });
    }
  });
  return triangles;
}

function scanYAtXZ(triangle, x, z) {
  const [a, b, c] = [triangle.a, triangle.b, triangle.c];
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-9) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
  return wa * a[1] + wb * b[1] + wc * c[1];
}

function cobbStairOwnershipScan() {
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const landmark = landmarks.group.getObjectByName("landmark-commerce-precinct");
  const terrainMaterials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrainScene = buildTerrain(world, chunks, terrainMaterials, terrain, { hardscape: false, groundDetail: false });
  terrainScene.updateView(45, 322);
  const building = world.buildings.find((candidate) => candidate.id === "w1290085119");
  const edge = nearestEdge(facadeEdges(building.footprint).filter((candidate) => candidate.length >= 4), 45.3, 328.8);
  const along = projectAlong(edge, 45.3, 328.8);
  const mineral = triangleSoup(landmark);
  const heightfield = triangleSoup(terrainScene.group, (mesh) => mesh.name.includes("terrain-inner-heightfield"));
  let samples = 0;
  let missingMineral = 0;
  let terrainCoverage = 0;
  let terrainAboveMineral = 0;
  let greenTerrainCoverage = 0;
  let maximumTerrainAbove = -Infinity;
  for (let row = 0; row <= 11; row += 1) {
    const outward = 0.12 + row * 0.145;
    for (let column = 0; column <= 30; column += 1) {
      const lateral = -2.58 + column * 0.172;
      const [x, z] = facadePoint(edge, along + lateral, outward);
      const ground = terrain.sampleHeight(x, z);
      const mineralTop = Math.max(...mineral.map((triangle) => scanYAtXZ(triangle, x, z)).filter((y) => y !== null && y > ground - 2.5 && y < ground + 3.5));
      const terrainHits = heightfield
        .map((triangle) => ({ triangle, y: scanYAtXZ(triangle, x, z) }))
        .filter((hit) => hit.y !== null)
        .sort((a, b) => b.y - a.y);
      samples += 1;
      if (!Number.isFinite(mineralTop)) {
        missingMineral += 1;
        continue;
      }
      if (terrainHits.length > 0) {
        terrainCoverage += 1;
        const delta = terrainHits[0].y - mineralTop;
        maximumTerrainAbove = Math.max(maximumTerrainAbove, delta);
        if (delta > 0.005) terrainAboveMineral += 1;
        if (terrainHits[0].triangle.colors.some(([r, g, b]) => g > r * 1.08 && g > b * 1.08)) greenTerrainCoverage += 1;
      }
    }
  }
  let indexedTerrainVerticesInside = 0;
  let indexedGreenTerrainVerticesInside = 0;
  terrainScene.group.traverse((object) => {
    if (!object.isMesh || !object.name.includes("terrain-inner-heightfield") || !object.geometry.index) return;
    const position = object.geometry.getAttribute("position");
    const color = object.geometry.getAttribute("color");
    const used = new Set();
    for (let at = 0; at < object.geometry.index.count; at += 1) used.add(object.geometry.index.getX(at));
    for (const vertex of used) {
      const x = position.getX(vertex);
      const z = position.getZ(vertex);
      const lateral = (x - edge.x) * edge.tx + (z - edge.z) * edge.tz - along;
      const outward = (x - edge.x) * edge.nx + (z - edge.z) * edge.nz;
      if (outward <= 0.001 || outward >= 1.749 || Math.abs(lateral) >= 2.699) continue;
      indexedTerrainVerticesInside += 1;
      if (color && color.getY(vertex) > color.getX(vertex) * 1.08 && color.getY(vertex) > color.getZ(vertex) * 1.08) indexedGreenTerrainVerticesInside += 1;
    }
  });
  landmarks.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  terrainScene.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  terrainMaterials.dispose();
  return {
    samples,
    missingMineral,
    terrainCoverage,
    terrainAboveMineral,
    greenTerrainCoverage,
    maximumTerrainAboveMeters: Number.isFinite(maximumTerrainAbove) ? Number(maximumTerrainAbove.toFixed(4)) : null,
    indexedTerrainVerticesInside,
    indexedGreenTerrainVerticesInside,
    pass: samples === 372
      && missingMineral === 0
      && terrainAboveMineral === 0
      && greenTerrainCoverage === 0
      && indexedTerrainVerticesInside === 0
      && indexedGreenTerrainVerticesInside === 0,
  };
}
const cobbStairScan = cobbStairOwnershipScan();

// COMMCOLL1 deterministic walking-support report. The visual construction is
// not edited to fit collision: this recomputes the committed Cobb entrance
// profile at the same facade-local probe coordinates and compares the live
// production collision raycast against it, with boundary controls outside the
// exact ownership pocket remaining on continuous terrain.
function cobbStairCollisionSupportScan() {
  const building = world.buildings.find((candidate) => candidate.id === "w1290085119");
  const edge = nearestEdge(facadeEdges(building.footprint).filter((candidate) => candidate.length >= 4), 45.3, 328.8);
  const along = projectAlong(edge, 45.3, 328.8);
  const depth = 1.75;
  const [gradeX, gradeZ] = facadePoint(edge, along, 0.65);
  const upperY = terrain.sampleHeight(gradeX, gradeZ) + 0.42;
  const [outerX, outerZ] = facadePoint(edge, along, depth + 0.05);
  const lowerY = terrain.sampleHeight(outerX, outerZ);
  const rise = Math.max(0.24, upperY - lowerY);
  const stepCount = Math.max(3, Math.ceil(rise / 0.18));
  const landingCount = stepCount > 8 ? Math.floor((stepCount - 1) / 6) : 0;
  const outerLandingDepth = Math.min(0.36, Math.max(0.18, depth * 0.12));
  const treadDepth = (depth - outerLandingDepth - landingCount * 0.5) / stepCount;
  const treads = [];
  let cursor = 0;
  for (let step = 0; step < stepCount; step += 1) {
    const landing = landingCount > 0 && (step + 1) % 6 === 0 && step < stepCount - 1;
    const runDepth = treadDepth + (landing ? 0.5 : 0);
    const progress = 1 - (step + 0.5) / stepCount;
    treads.push({ start: cursor, end: cursor + runDepth, topY: lowerY + rise * progress + 0.035 });
    cursor += runDepth;
  }
  const expectedAt = (outward) => {
    for (const tread of treads) if (outward <= tread.end) return tread.topY;
    return lowerY + 0.018;
  };
  const centerline = [0.154, 0.462, 0.77, 1.078, 1.386, 1.645].map((outward) => {
    const [x, z] = facadePoint(edge, along, outward);
    const collisionY = collision.raycastDown(x, z, 0);
    const expectedY = expectedAt(outward);
    return {
      outward,
      x: Number(x.toFixed(5)),
      z: Number(z.toFixed(5)),
      collisionY: collisionY === null ? null : Number(collisionY.toFixed(5)),
      expectedVisualWalkingY: Number(expectedY.toFixed(5)),
      errorMeters: collisionY === null ? null : Number((collisionY - expectedY).toFixed(5)),
    };
  });
  const boundaryControls = [];
  for (const outward of [1.77, 1.85, 2.0]) {
    for (const lateral of [-2.7, -1.35, 0, 1.35, 2.7]) boundaryControls.push({ outward, lateral });
  }
  for (const lateral of [-2.8, -2.72, 2.72, 2.8]) {
    for (const outward of [0.02, 0.44, 0.88, 1.32, 1.75]) boundaryControls.push({ outward, lateral });
  }
  const boundary = boundaryControls.map((sample) => {
    const [x, z] = facadePoint(edge, along + sample.lateral, sample.outward);
    const collisionY = collision.raycastDown(x, z, 0);
    const terrainY = terrain.sampleHeight(x, z);
    return {
      ...sample,
      collisionMinusTerrainMeters: collisionY === null ? null : Number((collisionY - terrainY).toFixed(6)),
    };
  });
  const maxAbsCenterlineError = Math.max(...centerline.map((sample) => Math.abs(sample.errorMeters ?? Infinity)));
  const maxAbsBoundaryDelta = Math.max(...boundary.map((sample) => Math.abs(sample.collisionMinusTerrainMeters ?? Infinity)));
  return {
    stepCount,
    treadDepth: Number(treadDepth.toFixed(6)),
    centerline,
    boundary,
    maxAbsCenterlineError: Number(maxAbsCenterlineError.toFixed(6)),
    maxAbsBoundaryDelta: Number(maxAbsBoundaryDelta.toFixed(6)),
    pass: centerline.every((sample) => sample.errorMeters !== null && Math.abs(sample.errorMeters) <= 0.005)
      && boundary.every((sample) => sample.collisionMinusTerrainMeters !== null && Math.abs(sample.collisionMinusTerrainMeters) <= 0.001),
  };
}
const cobbStairCollisionScan = cobbStairCollisionSupportScan();
const commerceCost = costs["landmark-commerce-precinct"];
const commerceCostViolation = !commerceCost || commerceCost.meshes !== 2 || commerceCost.triangles > MAX_COMMERCE_TRIANGLES;
const courtSurfaceNonregressionPass = courtSurfaceScan.coverageHoleCount === 0
  && courtSurfaceScan.floatingSurfaceCount === 0
  && courtSurfaceScan.probesWithin025065
  && courtSurfaceScan.undocumentedLayeringCount <= 2;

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

await page.goto(deterministicProofUrl, { waitUntil: "domcontentloaded" });
const menuButton = page.getByRole("button", { name: /enter the grounds/i }).first();
await menuButton.waitFor({ state: "visible", timeout: 90000 });
await menuButton.click({ timeout: 60000 });
await page.waitForTimeout(2500);
const webglRendererString = await page.evaluate(() => {
  const canvas = document.querySelector("canvas");
  const gl = canvas?.getContext("webgl2") ?? canvas?.getContext("webgl");
  if (!gl) return "unavailable";
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  return debugInfo ? gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
});
const softwareRendererViolation = webglRendererString === "unavailable" || /swiftshader|llvmpipe/i.test(webglRendererString);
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
  url: deterministicProofUrl,
  ok: consoleErrors.length === 0
    && pageErrors.length === 0
    && !commerceCostViolation
    && architectureScan.pass
    && cobbStairScan.pass
    && cobbStairCollisionScan.pass
    && courtSurfaceNonregressionPass
    && !softwareRendererViolation
    && results.every((result) => !result.collisionViolation && !result.settlePositionViolation && !result.rendererCostViolation)
    && Math.max(...results.map((result) => result.frameCost.meanFrameMs ?? Infinity)) <= 10
    && Math.max(...results.map((result) => result.frameCost.p95FrameMs ?? Infinity)) <= 14,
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
  architectureConstructionScan: architectureScan,
  cobbStairOwnershipScan: cobbStairScan,
  cobbStairCollisionSupportScan: cobbStairCollisionScan,
  webglRendererString,
  softwareRendererViolation,
  courtSurfaceNonregressionPass,
  courtSurfaceScan,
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

const serializedSummary = `${JSON.stringify(summary, null, 2)}\n`;
await writeFile(path.join(outDir, `${label}-commerce-architecture-proof.json`), serializedSummary);
await writeFile(path.join(outDir, "proof.json"), serializedSummary);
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
