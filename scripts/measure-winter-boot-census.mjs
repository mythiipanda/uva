import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

const [rootDir = process.cwd(), outFile] = process.argv.slice(2);
if (!outFile) {
  console.error("usage: tsx scripts/measure-winter-boot-census.mjs <source-root> <out-json>");
  process.exit(2);
}

const root = path.resolve(rootDir);
const vegetationModule = await import(pathToFileURL(path.join(root, "src/game/world/vegetation.ts")).href);
const treeEvidenceModule = await import(pathToFileURL(path.join(root, "src/game/world/tree-evidence.ts")).href);
const { buildVegetation, buildWinterWoodGeometry, WINTER_LOD_NEAR_DISTANCE_METERS } = vegetationModule;
const { treePlacement } = treeEvidenceModule;
const world = JSON.parse(await readFile(path.join(root, "public/data/world.json"), "utf8"));

const spawn = { x: -61.56, z: 144.46, yaw: -0.35009, boomMeters: 5.4 };
const forwardX = -Math.sin(spawn.yaw);
const forwardZ = -Math.cos(spawn.yaw);
const camera = {
  x: spawn.x - forwardX * spawn.boomMeters,
  z: spawn.z - forwardZ * spawn.boomMeters,
  forwardX,
  forwardZ,
};

function ownership(group) {
  const entries = [];
  const meshes = { near: 0, mid: 0, far: 0 };
  group.traverse((object) => {
    if (!object.isInstancedMesh) return;
    const tier = object.name.startsWith("tree-winter-near-structural-scaffolds-") ? "near"
      : object.name.startsWith("tree-winter-mid-structural-scaffolds-") ? "mid"
        : object.name.startsWith("tree-branch-scaffolds-") ? "far"
          : null;
    if (!tier) return;
    meshes[tier] += 1;
    for (let index = 0; index < object.count; index += 1) {
      const offset = index * 16;
      entries.push({
        tier,
        x: object.instanceMatrix.array[offset + 12],
        z: object.instanceMatrix.array[offset + 14],
      });
    }
  });
  entries.sort((a, b) => a.x - b.x || a.z - b.z || a.tier.localeCompare(b.tier));
  const counts = {
    near: entries.filter((entry) => entry.tier === "near").length,
    mid: entries.filter((entry) => entry.tier === "mid").length,
    far: entries.filter((entry) => entry.tier === "far").length,
  };
  return { entries, counts, meshes };
}

function coneCensus(entries) {
  const census = { near: 0, mid: 0, far: 0 };
  for (const entry of entries) {
    const dx = entry.x - camera.x;
    const dz = entry.z - camera.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 220 || distance === 0) continue;
    const dot = (dx / distance) * camera.forwardX + (dz / distance) * camera.forwardZ;
    const cross = (dx / distance) * camera.forwardZ - (dz / distance) * camera.forwardX;
    if (Math.abs(Math.atan2(cross, dot) * 180 / Math.PI) <= 40) census[entry.tier] += 1;
  }
  return census;
}

function ownerAt(entries, x, z) {
  return entries.find((entry) => Math.hypot(entry.x - x, entry.z - z) < 0.001)?.tier ?? null;
}

function measureOrder(order) {
  const vegetation = buildVegetation(world);
  if (order === "activation-before-view") {
    vegetation.setSeason("winter");
    vegetation.updateView(camera.x, camera.z);
  } else {
    vegetation.updateView(camera.x, camera.z);
    vegetation.setSeason("winter");
  }
  const result = ownership(vegetation.group);
  vegetation.dispose();
  return result;
}


function hashBytes(input) {
  return createHash("sha256").update(input).digest("hex");
}

function geometryDigest(geometry) {
  const hash = createHash("sha256");
  for (const [name, attribute] of Object.entries(geometry.attributes).sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(name);
    hash.update(Buffer.from(attribute.array.buffer, attribute.array.byteOffset ?? 0, attribute.array.byteLength));
  }
  if (geometry.index) hash.update(Buffer.from(geometry.index.array.buffer, geometry.index.array.byteOffset ?? 0, geometry.index.array.byteLength));
  return hash.digest("hex");
}

function activeInstanceDigest(mesh, attribute) {
  if (!attribute) return null;
  const itemSize = attribute.itemSize;
  return hashBytes(Buffer.from(attribute.array.buffer, attribute.array.byteOffset ?? 0, mesh.count * itemSize * attribute.array.BYTES_PER_ELEMENT));
}

function nonwinterCensus() {
  const vegetation = buildVegetation(world);
  vegetation.setSeason("summer");
  vegetation.updateView(camera.x, camera.z);
  const rows = [];
  const geometries = new Map();
  let activeInstances = 0;
  let visibleMeshes = 0;
  vegetation.group.traverse((object) => {
    if (!object.isInstancedMesh || !object.name.startsWith("tree-")) return;
    if (object.name.startsWith("tree-winter-")) return;
    const matrixHash = activeInstanceDigest(object, object.instanceMatrix);
    const colorHash = activeInstanceDigest(object, object.instanceColor);
    rows.push([object.name, object.count, object.visible ? 1 : 0, matrixHash, colorHash].join("|"));
    activeInstances += object.count;
    if (object.visible) visibleMeshes += 1;
    geometries.set(object.geometry.uuid, {
      triangles: Math.floor((object.geometry.index ? object.geometry.index.count : object.geometry.getAttribute("position").count) / 3),
      digest: geometryDigest(object.geometry),
    });
  });
  rows.sort();
  const geometryRows = [...geometries.values()].sort((a, b) => a.digest.localeCompare(b.digest)).map((entry) => `${entry.triangles}:${entry.digest}`);
  vegetation.dispose();
  return {
    season: "summer",
    activeInstances,
    visibleMeshes,
    rowCount: rows.length,
    instanceRowsSha256: hashBytes(rows.join("\n")),
    uniqueGeometryCount: geometryRows.length,
    geometryRowsSha256: hashBytes(geometryRows.join("\n")),
  };
}

const activationFirst = measureOrder("activation-before-view");
const viewFirst = measureOrder("view-before-activation");
const nearStructural = buildWinterWoodGeometry("near", "structural");
const nearTwig = buildWinterWoodGeometry("near", "twig");
const midStructural = buildWinterWoodGeometry("mid", "structural");
const triangles = {
  nearStructural: Math.floor((nearStructural.index ? nearStructural.index.count : nearStructural.getAttribute("position").count) / 3),
  nearTwig: Math.floor((nearTwig.index ? nearTwig.index.count : nearTwig.getAttribute("position").count) / 3),
  midStructural: Math.floor((midStructural.index ? midStructural.index.count : midStructural.getAttribute("position").count) / 3),
  farLegacyScaffold: 18,
};
for (const geometry of [nearStructural, nearTwig, midStructural]) geometry.dispose();

function tierTriangleEstimate(counts) {
  return counts.near * (triangles.nearStructural + triangles.nearTwig)
    + counts.mid * triangles.midStructural
    + counts.far * triangles.farLegacyScaffold;
}

const targetTrees = {};
for (const treeId of ["n3465746670", "n3465656984"]) {
  const tree = world.points.find((point) => point.id === treeId);
  if (!tree) throw new Error(`missing audit tree ${treeId}`);
  const placement = treePlacement(tree);
  targetTrees[treeId] = {
    position: [placement.x, placement.z],
    distanceToProductionFirstscreenCameraMeters: Math.hypot(placement.x - camera.x, placement.z - camera.z),
    activationBeforeViewTier: ownerAt(activationFirst.entries, placement.x, placement.z),
    viewBeforeActivationTier: ownerAt(viewFirst.entries, placement.x, placement.z),
  };
}

const summary = {
  schemaVersion: 1,
  artifact: "r1winterboot1-deterministic-winter-boot-census",
  rootDir: root,
  productionFirstscreen: {
    spawn,
    camera: { x: camera.x, z: camera.z },
    horizontalHalfAngleDegrees: 40,
    maximumDistanceMeters: 220,
  },
  thresholds: { nearMeters: WINTER_LOD_NEAR_DISTANCE_METERS },
  canonicalTierTriangles: triangles,
  activationBeforeView: {
    counts: activationFirst.counts,
    coneCensus: coneCensus(activationFirst.entries),
    activeInstancedMeshCountByTier: activationFirst.meshes,
    ownedWinterTriangleEstimate: tierTriangleEstimate(activationFirst.counts),
  },
  viewBeforeActivation: {
    counts: viewFirst.counts,
    coneCensus: coneCensus(viewFirst.entries),
    activeInstancedMeshCountByTier: viewFirst.meshes,
    ownedWinterTriangleEstimate: tierTriangleEstimate(viewFirst.counts),
  },
  bootOrderInvariant: JSON.stringify(activationFirst.entries) === JSON.stringify(viewFirst.entries),
  nonwinter: nonwinterCensus(),
  targetTrees,
};
await mkdir(path.dirname(outFile), { recursive: true });
await writeFile(outFile, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ outFile, bootOrderInvariant: summary.bootOrderInvariant, activationBeforeView: summary.activationBeforeView, targetTrees }, null, 2));
