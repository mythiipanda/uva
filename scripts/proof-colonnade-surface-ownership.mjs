import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { PAVER_SURFACE } from "../src/game/world/hardscape.ts";
import { axisPoint } from "../src/game/world/lawn.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import {
  buildLawnSection,
  colonnadeStripEdgesAt,
  colonnadeTerraceStairRectangles,
  isLawnCrossPath,
} from "../src/game/world/lawn-section.ts";
import { buildTerrain } from "../src/game/world/terrain.ts";
import { createTerrainSampler } from "../src/game/world/terrain-sampler.ts";

const [outDir, label = "after", baselinePath = ""] = process.argv.slice(2);
if (!outDir) {
  console.error("usage: tsx scripts/proof-colonnade-surface-ownership.mjs <out-dir> [label] [baseline-scan-json]");
  process.exit(2);
}

const world = JSON.parse(await readFile(path.join(process.cwd(), "public/data/world.json"), "utf8"));
const terrain = createTerrainSampler(world.terrain);
const section = buildLawnSection(world, terrain);
if (!section) throw new Error("missing Lawn section");
const stairRectangles = colonnadeTerraceStairRectangles(section);
const paverColor = new THREE.Color(PAVER_SURFACE);

function meshCost(object) {
  if (!object) return null;
  let meshes = 0;
  let triangles = 0;
  const materials = new Set();
  object.traverse((child) => {
    if (!child.isMesh) return;
    meshes += 1;
    if (Array.isArray(child.material)) child.material.forEach((material) => materials.add(material.uuid));
    else if (child.material) materials.add(child.material.uuid);
    const position = child.geometry.getAttribute("position");
    triangles += (child.geometry.index ? child.geometry.index.count : position.count) / 3;
  });
  return { meshes, triangles: Math.round(triangles), materials: materials.size, expectedDrawCalls: meshes * Math.max(1, materials.size) };
}

function triangleIds(geometry, triangle) {
  const index = geometry.index;
  if (index) return [index.getX(triangle), index.getX(triangle + 1), index.getX(triangle + 2)];
  return [triangle, triangle + 1, triangle + 2];
}

function collectPaverSurfaceTriangles(group) {
  const triangles = [];
  group.traverse((object) => {
    if (!object.isMesh) return;
    const position = object.geometry.getAttribute("position");
    const normal = object.geometry.getAttribute("normal");
    const color = object.geometry.getAttribute("color");
    if (!position || !normal || !color) return;
    const triangleCount = object.geometry.index ? object.geometry.index.count : position.count;
    for (let triangle = 0; triangle < triangleCount; triangle += 3) {
      const ids = triangleIds(object.geometry, triangle);
      let r = 0;
      let g = 0;
      let b = 0;
      let ny = 0;
      for (const id of ids) {
        r += color.getX(id) / 3;
        g += color.getY(id) / 3;
        b += color.getZ(id) / 3;
        ny += normal.getY(id) / 3;
      }
      const colorDistance = Math.hypot(r - paverColor.r, g - paverColor.g, b - paverColor.b);
      // PAVER_SURFACE tint is a bounded fraction of one percent. A tight color
      // gate therefore owns only the generic red paver field, not mortar,
      // herringbone brick, lawn-transition edge bands, walls, roofs, or terrain.
      if (ny < 0.5 || colorDistance > 0.018) continue;
      const vertices = ids.map((id) => ({ x: position.getX(id), y: position.getY(id), z: position.getZ(id) }));
      triangles.push({
        a: vertices[0],
        b: vertices[1],
        c: vertices[2],
        minX: Math.min(vertices[0].x, vertices[1].x, vertices[2].x),
        maxX: Math.max(vertices[0].x, vertices[1].x, vertices[2].x),
        minZ: Math.min(vertices[0].z, vertices[1].z, vertices[2].z),
        maxZ: Math.max(vertices[0].z, vertices[1].z, vertices[2].z),
      });
    }
  });
  return triangles;
}

function barycentricXZ(triangle, x, z) {
  if (x < triangle.minX - 1e-7 || x > triangle.maxX + 1e-7 || z < triangle.minZ - 1e-7 || z > triangle.maxZ + 1e-7) return null;
  const { a, b, c } = triangle;
  const v0x = c.x - a.x;
  const v0z = c.z - a.z;
  const v1x = b.x - a.x;
  const v1z = b.z - a.z;
  const v2x = x - a.x;
  const v2z = z - a.z;
  const dot00 = v0x * v0x + v0z * v0z;
  const dot01 = v0x * v1x + v0z * v1z;
  const dot02 = v0x * v2x + v0z * v2z;
  const dot11 = v1x * v1x + v1z * v1z;
  const dot12 = v1x * v2x + v1z * v2z;
  const denominator = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denominator) < 1e-12) return null;
  const u = (dot11 * dot02 - dot01 * dot12) / denominator;
  const v = (dot00 * dot12 - dot01 * dot02) / denominator;
  const w = 1 - u - v;
  if (u < -1e-7 || v < -1e-7 || w < -1e-7) return null;
  return { u, v, w };
}

function interpolatedY(triangle, weights) {
  return weights.w * triangle.a.y + weights.v * triangle.b.y + weights.u * triangle.c.y;
}

function inStairRectangle(t, l) {
  return stairRectangles.some((rectangle) => t >= rectangle.minT && t <= rectangle.maxT && l >= rectangle.minL && l <= rectangle.maxL);
}

function distanceToPolyline(x, z, points) {
  let best = Infinity;
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length2 = dx * dx + dz * dz;
    const f = length2 < 1e-12 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2));
    best = Math.min(best, Math.hypot(x - (a[0] + dx * f), z - (a[1] + dz * f)));
  }
  return best;
}

// Measured transverse Lawn paths remain separate hardscape ownership. They are
// reported explicitly rather than silently reinterpreted as residual
// longitudinal colonnade-footway surface.
const transverseCrossingLines = world.lines.filter((line) => isLawnCrossPath(line, section.axis));
function inTransverseCrossingFootprint(x, z) {
  return transverseCrossingLines.some((line) => distanceToPolyline(x, z, line.points) <= line.width / 2 + 0.08);
}

function scanOwnership() {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  buildTerrain(world, chunks, materials, undefined, { hardscape: true, groundDetail: true });
  const builtChunks = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const candidates = collectPaverSurfaceTriangles(builtChunks.group);
  const requiredTs = [59, 65, 103, 158];
  const lateralFractions = [0.08, 0.22, 0.38, 0.55, 0.72, 0.88];
  const result = {
    candidatePaverSurfaceTriangles: candidates.length,
    terrainTriangles: builtChunks.triangles,
    samples: 0,
    excludedStairOwnedSamples: 0,
    samplesWithPaverSurface: 0,
    samplesWithPaverAtOrAboveCustomDatum: 0,
    samplesWithPaverClearlyAboveCustomDatum: 0,
    crossingAttributedSamplesWithPaverSurface: 0,
    crossingAttributedAtOrAboveCustomDatum: 0,
    unattributedSamplesWithPaverSurface: 0,
    unattributedAtOrAboveCustomDatum: 0,
    maxLiftMeters: null,
    minLiftMeters: null,
    required: {},
    worstExamples: [],
  };
  const examples = [];
  for (const side of [-1, 1]) {
    const model = section.colonnadeStrips[side];
    if (!model) continue;
    const ts = new Set(requiredTs.filter((t) => t >= model.minT && t <= model.maxT));
    for (let t = Math.max(35, model.minT + 0.2); t <= Math.min(176, model.maxT - 0.2); t += 1.25) ts.add(Number(t.toFixed(5)));
    for (const t of [...ts].sort((a, b) => a - b)) {
      const edges = colonnadeStripEdgesAt(model, t);
      if (!edges) continue;
      for (const fraction of lateralFractions) {
        const l = edges.frontL + (edges.rearL - edges.frontL) * fraction;
        if (inStairRectangle(t, l)) {
          result.excludedStairOwnedSamples += 1;
          continue;
        }
        const [x, z] = axisPoint(section.axis, t, l);
        const terrainY = terrain.sampleHeight(x, z);
        const layers = [];
        for (const candidate of candidates) {
          const weights = barycentricXZ(candidate, x, z);
          if (!weights) continue;
          const y = interpolatedY(candidate, weights);
          layers.push({ y, lift: y - terrainY });
        }
        layers.sort((a, b) => a.lift - b.lift);
        result.samples += 1;
        const key = `${side === 1 ? "east" : "west"}-t${Math.round(t)}`;
        result.required[key] ??= { samples: 0, withPaverSurface: 0, atOrAboveCustomDatum: 0, maxLiftMeters: null };
        result.required[key].samples += 1;
        const crossingAttributed = layers.length > 0 && inTransverseCrossingFootprint(x, z);
        if (layers.length > 0) {
          result.samplesWithPaverSurface += 1;
          if (crossingAttributed) result.crossingAttributedSamplesWithPaverSurface += 1;
          else result.unattributedSamplesWithPaverSurface += 1;
          result.required[key].withPaverSurface += 1;
          const maxLift = layers[layers.length - 1].lift;
          const minLift = layers[0].lift;
          result.maxLiftMeters = result.maxLiftMeters === null ? maxLift : Math.max(result.maxLiftMeters, maxLift);
          result.minLiftMeters = result.minLiftMeters === null ? minLift : Math.min(result.minLiftMeters, minLift);
          result.required[key].maxLiftMeters = result.required[key].maxLiftMeters === null ? maxLift : Math.max(result.required[key].maxLiftMeters, maxLift);
          if (maxLift >= 0.085) {
            result.samplesWithPaverAtOrAboveCustomDatum += 1;
            result.required[key].atOrAboveCustomDatum += 1;
            if (crossingAttributed) result.crossingAttributedAtOrAboveCustomDatum += 1;
            else result.unattributedAtOrAboveCustomDatum += 1;
          }
          if (maxLift >= 0.125) result.samplesWithPaverClearlyAboveCustomDatum += 1;
          examples.push({ side, t, l, x, z, crossingAttributed, layerCount: layers.length, minLift, maxLift, lifts: layers.map((layer) => Number(layer.lift.toFixed(6))) });
        }
      }
    }
  }
  examples.sort((a, b) => b.maxLift - a.maxLift);
  result.worstExamples = examples.slice(0, 24).map((example) => ({ ...example, t: Number(example.t.toFixed(4)), l: Number(example.l.toFixed(4)), x: Number(example.x.toFixed(4)), z: Number(example.z.toFixed(4)), minLift: Number(example.minLift.toFixed(6)), maxLift: Number(example.maxLift.toFixed(6)) }));
  builtChunks.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  return result;
}

function herringboneCost() {
  const materials = createWorldMaterials();
  const landmarks = buildLandmarks(world, materials, terrain);
  const mesh = landmarks.group.getObjectByName("lawn-colonnade-herringbone-floors");
  const cost = meshCost(mesh);
  landmarks.group.traverse((object) => { if (object.isMesh) object.geometry.dispose(); });
  materials.dispose();
  return cost;
}

const ownership = scanOwnership();
const herringbone = herringboneCost();
let baseline = null;
if (baselinePath) baseline = JSON.parse(await readFile(baselinePath, "utf8"));
const comparison = baseline ? {
  candidatePaverSurfaceTrianglesDelta: ownership.candidatePaverSurfaceTriangles - baseline.ownership.candidatePaverSurfaceTriangles,
  terrainTrianglesDelta: ownership.terrainTriangles - baseline.ownership.terrainTriangles,
  samplesWithPaverSurfaceDelta: ownership.samplesWithPaverSurface - baseline.ownership.samplesWithPaverSurface,
  samplesWithPaverAtOrAboveCustomDatumDelta: ownership.samplesWithPaverAtOrAboveCustomDatum - baseline.ownership.samplesWithPaverAtOrAboveCustomDatum,
  herringboneTrianglesDelta: herringbone.triangles - baseline.herringbone.triangles,
  herringboneMeshesDelta: herringbone.meshes - baseline.herringbone.meshes,
  herringboneMaterialsDelta: herringbone.materials - baseline.herringbone.materials,
} : null;

const summary = {
  schemaVersion: "centshade2-colonnade-surface-ownership-v1",
  label,
  generatedAt: new Date().toISOString(),
  ownership,
  herringbone,
  baselinePath: baselinePath || null,
  comparison,
  ok: herringbone.meshes === 1 && herringbone.materials === 1 && herringbone.triangles === 1375
    && ownership.unattributedSamplesWithPaverSurface === 0
    && ownership.unattributedAtOrAboveCustomDatum === 0
    && (!comparison || (comparison.herringboneTrianglesDelta === 0 && comparison.herringboneMeshesDelta === 0 && comparison.herringboneMaterialsDelta === 0 && comparison.terrainTrianglesDelta <= 0)),
};
await mkdir(outDir, { recursive: true });
const file = path.join(outDir, "ownership-scan.json");
await writeFile(file, JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ file, label, ok: summary.ok, ownership: { samples: ownership.samples, excludedStairOwnedSamples: ownership.excludedStairOwnedSamples, samplesWithPaverSurface: ownership.samplesWithPaverSurface, samplesWithPaverAtOrAboveCustomDatum: ownership.samplesWithPaverAtOrAboveCustomDatum, crossingAttributedSamplesWithPaverSurface: ownership.crossingAttributedSamplesWithPaverSurface, unattributedSamplesWithPaverSurface: ownership.unattributedSamplesWithPaverSurface, unattributedAtOrAboveCustomDatum: ownership.unattributedAtOrAboveCustomDatum, maxLiftMeters: ownership.maxLiftMeters, terrainTriangles: ownership.terrainTriangles, candidatePaverSurfaceTriangles: ownership.candidatePaverSurfaceTriangles }, herringbone, comparison }));
if (!summary.ok) process.exitCode = 1;
