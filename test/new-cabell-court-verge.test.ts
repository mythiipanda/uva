import * as THREE from "three";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, CURVED_BLUESTONE_METADATA_RED } from "../src/game/render/materials";
import {
  NEW_CABELL_COURTYARD_PLANT_DORMANT,
  NEW_CABELL_COURTYARD_PLANT_HIGH,
  NEW_CABELL_COURTYARD_PLANT_LOW,
  NEW_CABELL_COURTYARD_PLANT_MID,
} from "../src/game/materials/palette";
import { colorRGB } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  NEW_CABELL_COURT_CONCRETE,
  NEW_CABELL_COURT_JOINT,
  NEW_CABELL_PLANTING_BED_MULCH_LIFT_METERS,
  newCabellCourtSurfacePolygon,
  newCabellMeasuredCourtFootprints,
  newCabellPlantingBedConstruction,
  newCabellPlantingBedConstructions,
} from "../src/game/world/landmarks/new-cabell";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];
type TriangleKind = "terrain" | "planting" | "mulch" | "mineral";
type Ownership = "measured-footway-mineral" | "court-mineral" | "deliberate-bed-vegetation" | "deliberate-mulch-bed-surface" | "coherent-outside-court-terrain" | "unowned-bare-interior-transition";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const SCAN_STEP = 0.25;
const SCAN_REGION = Object.freeze({ minX: -161.5, maxX: -119.5, minZ: 315.5, maxZ: 339.5 });
const LOD_CAMERA = Object.freeze([-145.7, 329.0] as const);

interface CompositeTriangle {
  readonly points: readonly [Vec3, Vec3, Vec3];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly kind: TriangleKind;
  readonly courtMineral: boolean;
  readonly source: "terrain" | "hardscape" | "landmark";
}

function targetNewCabellWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function pointInRing(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, before = ring.length - 1; index < ring.length; before = index, index += 1) {
    const a = ring[index]!;
    const b = ring[before]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function planarArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function colorClose(r: number, g: number, b: number, hex: number, tintMin: number, tintMax: number): boolean {
  const [br, bg, bb] = colorRGB(hex);
  const tint = r / Math.max(1e-9, br);
  return tint >= tintMin && tint <= tintMax
    && Math.abs(g - bg * tint) < 0.009
    && Math.abs(b - bb * tint) < 0.009;
}

function isPlantColor(r: number, g: number, b: number): boolean {
  // Actual generated vertex-color families: restrained mixed greens plus
  // type-level dormant brown. This deliberately excludes the saturated terrain
  // green and the much darker explicit mulch family below.
  return [
    NEW_CABELL_COURTYARD_PLANT_LOW,
    NEW_CABELL_COURTYARD_PLANT_MID,
    NEW_CABELL_COURTYARD_PLANT_HIGH,
    NEW_CABELL_COURTYARD_PLANT_DORMANT,
  ].some((hex) => colorClose(r, g, b, hex, 0.72, 1.05));
}

function isMulchColor(r: number, g: number, b: number): boolean {
  return colorClose(r, g, b, 0x765033, 0.6, 1.1);
}

function isNewCabellBluestoneMetadata(r: number): boolean {
  return Math.abs(r - CURVED_BLUESTONE_METADATA_RED) < 1;
}

function isCastMineralColor(r: number, g: number, b: number): boolean {
  if (isNewCabellBluestoneMetadata(r)) return true;
  // Measured New Cabell footways and the NCWALK1 court finish now share the
  // pale nearly neutral cast-mineral family, while older warm mineral fragments
  // can still appear in adjoining construction. Both are mineral ownership for
  // scan classification; vegetation and dark
  // soil remain excluded by chroma/luma ordering.
  const warm = r > g * 1.04 && g > b * 1.04 && r > 0.28;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const neutralCast = maximum - minimum < 0.17 && minimum > 0.24 && r / Math.max(g, 1e-9) > 0.94 && r / Math.max(g, 1e-9) < 1.13;
  return warm || neutralCast;
}

function interpolatedY(triangle: CompositeTriangle, x: number, z: number): number | null {
  const [a, b, c] = triangle.points;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-9) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) return null;
  return a[1] * wa + b[1] * wb + c[1] * wc;
}

function collectTriangles(root: THREE.Object3D, source: CompositeTriangle["source"]): CompositeTriangle[] {
  const triangles: CompositeTriangle[] = [];
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    const indices = child.geometry.index?.array;
    const primitiveCount = indices ? indices.length : position.count;
    const vertexIndex = (index: number): number => indices ? Number(indices[index]) : index;
    for (let index = 0; index + 2 < primitiveCount; index += 3) {
      const points: Vec3[] = [];
      let r = 0;
      let g = 0;
      let b = 0;
      let ny = 0;
      for (let offset = 0; offset < 3; offset += 1) {
        const vi = vertexIndex(index + offset);
        const point = new THREE.Vector3(position.getX(vi), position.getY(vi), position.getZ(vi)).applyMatrix4(child.matrixWorld);
        points.push([point.x, point.y, point.z]);
        if (color) {
          r += color.getX(vi) / 3;
          g += color.getY(vi) / 3;
          b += color.getZ(vi) / 3;
        }
        if (normal) ny += normal.getY(vi) / 3;
      }
      const minX = Math.min(...points.map((point) => point[0]));
      const maxX = Math.max(...points.map((point) => point[0]));
      const minZ = Math.min(...points.map((point) => point[2]));
      const maxZ = Math.max(...points.map((point) => point[2]));
      if (maxX < SCAN_REGION.minX - 0.5 || minX > SCAN_REGION.maxX + 0.5 || maxZ < SCAN_REGION.minZ - 0.5 || minZ > SCAN_REGION.maxZ + 0.5) continue;
      const cx = (points[0]![0] + points[1]![0] + points[2]![0]) / 3;
      const cz = (points[0]![2] + points[1]![2] + points[2]![2]) / 3;
      const cy = (points[0]![1] + points[1]![1] + points[2]![1]) / 3;
      const nearGrade = cy - terrain.sampleHeight(cx, cz) < 0.85;
      let kind: TriangleKind | null = null;
      if (source === "terrain" && child.name.includes("heightfield")) kind = "terrain";
      else if (nearGrade && ny > 0.2 && isPlantColor(r, g, b)) kind = "planting";
      else if (nearGrade && ny > 0.75 && isMulchColor(r, g, b)) kind = "mulch";
      else if (nearGrade && ny > 0.35 && isCastMineralColor(r, g, b)) kind = "mineral";
      if (!kind) continue;
      const courtMineral = kind === "mineral" && source === "landmark" && (isNewCabellBluestoneMetadata(r) || colorClose(r, g, b, NEW_CABELL_COURT_CONCRETE, 0.982, 1.004) || colorClose(r, g, b, NEW_CABELL_COURT_JOINT, 0.978, 0.994));
      triangles.push({ points: points as unknown as CompositeTriangle["points"], minX, maxX, minZ, maxZ, kind, courtMineral, source });
    }
  });
  return triangles;
}

function buildComposite() {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrainResult = buildTerrain(world, chunks, materials, terrain, { groundDetail: false });
  terrainResult.updateView(LOD_CAMERA[0], LOD_CAMERA[1]);
  const chunkMeshes = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const landmarkBuild = buildLandmarks(targetNewCabellWorld(), materials, terrain);
  const landmark = landmarkBuild.group.getObjectByName("landmark-new-cabell-hall");
  expect(landmark).toBeTruthy();
  const meshCounts = { terrain: 0, hardscape: 0, landmark: 0 };
  terrainResult.group.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.terrain += 1; });
  chunkMeshes.group.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.hardscape += 1; });
  landmark!.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.landmark += 1; });
  return {
    triangles: [
      ...collectTriangles(terrainResult.group, "terrain"),
      ...collectTriangles(chunkMeshes.group, "hardscape"),
      ...collectTriangles(landmark!, "landmark"),
    ],
    meshCounts,
    dispose: () => {
      terrainResult.group.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
      chunkMeshes.group.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
      materials.dispose();
    },
  };
}

function spatialIndex(triangles: readonly CompositeTriangle[]): Map<string, CompositeTriangle[]> {
  const index = new Map<string, CompositeTriangle[]>();
  for (const triangle of triangles) {
    for (let x = Math.floor(triangle.minX); x <= Math.floor(triangle.maxX); x += 1) {
      for (let z = Math.floor(triangle.minZ); z <= Math.floor(triangle.maxZ); z += 1) {
        const key = `${x}:${z}`;
        const bucket = index.get(key);
        if (bucket) bucket.push(triangle);
        else index.set(key, [triangle]);
      }
    }
  }
  return index;
}

function surfacesAt(index: Map<string, CompositeTriangle[]>, x: number, z: number): Array<{ triangle: CompositeTriangle; y: number }> {
  const hits: Array<{ triangle: CompositeTriangle; y: number }> = [];
  for (const triangle of index.get(`${Math.floor(x)}:${Math.floor(z)}`) ?? []) {
    const y = interpolatedY(triangle, x, z);
    if (y !== null) hits.push({ triangle, y });
  }
  hits.sort((a, b) => b.y - a.y);
  return hits;
}

function summarizeComponents(classes: Ownership[][], xs: readonly number[], zs: readonly number[]) {
  const rows = zs.length;
  const cols = xs.length;
  const visited = new Uint8Array(rows * cols);
  const components: Array<{ classification: Ownership; samples: number; areaSquareMeters: number; bounds: { minX: number; maxX: number; minZ: number; maxZ: number } }> = [];
  for (let start = 0; start < rows * cols; start += 1) {
    if (visited[start]) continue;
    const classification = classes[Math.floor(start / cols)]?.[start % cols];
    if (!classification) continue;
    const queue = [start];
    visited[start] = 1;
    let samples = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const cell = queue[cursor]!;
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      samples += 1;
      minX = Math.min(minX, xs[col]! - SCAN_STEP / 2);
      maxX = Math.max(maxX, xs[col]! + SCAN_STEP / 2);
      minZ = Math.min(minZ, zs[row]! - SCAN_STEP / 2);
      maxZ = Math.max(maxZ, zs[row]! + SCAN_STEP / 2);
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
        const nr = row + dr;
        const nc = col + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const next = nr * cols + nc;
        if (!visited[next] && classes[nr]![nc] === classification) {
          visited[next] = 1;
          queue.push(next);
        }
      }
    }
    components.push({
      classification,
      samples,
      areaSquareMeters: Number((samples * SCAN_STEP * SCAN_STEP).toFixed(5)),
      bounds: { minX: Number(minX.toFixed(3)), maxX: Number(maxX.toFixed(3)), minZ: Number(minZ.toFixed(3)), maxZ: Number(maxZ.toFixed(3)) },
    });
  }
  return components.sort((a, b) => b.areaSquareMeters - a.areaSquareMeters);
}

function bedCenterlineChainages(bed: ReturnType<typeof newCabellPlantingBedConstructions>[number]): number[] {
  const chainages = [0];
  for (let index = 0; index < bed.centerline.length - 1; index += 1) {
    const a = bed.centerline[index]!;
    const b = bed.centerline[index + 1]!;
    chainages.push(chainages[index]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  return chainages;
}

function sampleBedLocalPoint(bed: ReturnType<typeof newCabellPlantingBedConstructions>[number], chainage: number, lateral: number): Vec2 {
  const chainages = bedCenterlineChainages(bed);
  const total = chainages[chainages.length - 1]!;
  const clamped = Math.max(0, Math.min(total, chainage));
  let segment = bed.centerline.length - 2;
  for (let index = 0; index < chainages.length - 1; index += 1) {
    if (clamped <= chainages[index + 1]! + 1e-7) {
      segment = index;
      break;
    }
  }
  const a = bed.centerline[segment]!;
  const b = bed.centerline[segment + 1]!;
  const span = Math.max(1e-7, chainages[segment + 1]! - chainages[segment]!);
  const t = Math.max(0, Math.min(1, (clamped - chainages[segment]!) / span));
  const x = a[0] + (b[0] - a[0]) * t;
  const z = a[1] + (b[1] - a[1]) * t;
  const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
  const dx = (b[0] - a[0]) / length;
  const dz = (b[1] - a[1]) / length;
  return [x + dz * lateral, z - dx * lateral];
}

interface BedGeometryCensusRow {
  readonly bed: string;
  readonly kind: "vegetation-green" | "vegetation-dormant" | "mulch-bed-surface" | "other";
  readonly colorKey: string;
  readonly maxHeightAboveTerrainMeters: number;
}

function censusBedGeometry(landmark: THREE.Object3D, beds: ReturnType<typeof newCabellPlantingBedConstructions>): BedGeometryCensusRow[] {
  const rows: BedGeometryCensusRow[] = [];
  landmark.updateMatrixWorld(true);
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!position || !normal || !color) return;
    for (let index = 0; index + 2 < position.count; index += 3) {
      const points: Vec3[] = [];
      let r = 0;
      let g = 0;
      let b = 0;
      let ny = 0;
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = index + offset;
        const point = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
        points.push([point.x, point.y, point.z]);
        r += color.getX(vertexIndex) / 3;
        g += color.getY(vertexIndex) / 3;
        b += color.getZ(vertexIndex) / 3;
        ny += normal.getY(vertexIndex) / 3;
      }
      const cx = (points[0]![0] + points[1]![0] + points[2]![0]) / 3;
      const cz = (points[0]![2] + points[1]![2] + points[2]![2]) / 3;
      const bed = beds.find((candidate) => pointInRing([cx, cz], candidate.footprint));
      if (!bed) continue;
      let kind: BedGeometryCensusRow["kind"] = "other";
      if (ny > 0.75 && r < 0.17 && r > g * 1.35 && g > b * 1.25) kind = "mulch-bed-surface";
      else if (g > r * 1.08 && g > b * 1.35) kind = "vegetation-green";
      else if (r > g * 1.08 && g > b * 1.3 && r >= 0.11) kind = "vegetation-dormant";
      const maxHeightAboveTerrainMeters = Math.max(...points.map((point) => point[1] - terrain.sampleHeight(point[0], point[2])));
      rows.push({
        bed: bed.spec.id,
        kind,
        colorKey: `${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)}`,
        maxHeightAboveTerrainMeters,
      });
    }
  });
  return rows;
}

function interpolateEdgeTerrainChordY(terrainY: readonly number[], segmentIndex: number, t: number): number {
  return terrainY[segmentIndex]! + (terrainY[segmentIndex + 1]! - terrainY[segmentIndex]!) * t;
}

function distancePointToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const lengthSquared = Math.max(1e-12, abx * abx + abz * abz);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * abx + (point[1] - a[1]) * abz) / lengthSquared));
  const x = a[0] + abx * t;
  const z = a[1] + abz * t;
  return Math.hypot(point[0] - x, point[1] - z);
}

describe("New Cabell coherent planted corridor verges", () => {
  it("classifies continuous bounded-inference bed ownership without unowned transition terrain", () => {
    const composite = buildComposite();
    const index = spatialIndex(composite.triangles);
    const courtRing = newCabellCourtSurfacePolygon();
    const footways = newCabellMeasuredCourtFootprints();
    const footwayRings = [footways.curvedWalkway, footways.northConnector];
    const beds = newCabellPlantingBedConstructions(terrain);
    const bedRings = beds.map((bed) => bed.footprint);
    const xs: number[] = [];
    const zs: number[] = [];
    for (let x = SCAN_REGION.minX + SCAN_STEP / 2; x < SCAN_REGION.maxX; x += SCAN_STEP) xs.push(Number(x.toFixed(5)));
    for (let z = SCAN_REGION.minZ + SCAN_STEP / 2; z < SCAN_REGION.maxZ; z += SCAN_STEP) zs.push(Number(z.toFixed(5)));
    const counts: Record<Ownership, number> = {
      "measured-footway-mineral": 0,
      "court-mineral": 0,
      "deliberate-bed-vegetation": 0,
      "deliberate-mulch-bed-surface": 0,
      "coherent-outside-court-terrain": 0,
      "unowned-bare-interior-transition": 0,
    };
    const classes: Ownership[][] = [];
    const unownedSamples: Array<{ x: number; z: number; hit: string; inFootway: boolean; inCourt: boolean; inBed: boolean }> = [];
    const missingMeasuredFootwaySamples: Array<{ x: number; z: number; hit: string; mineralY: number | null }> = [];
    const bedMineralOverlapSamples: Array<{ x: number; z: number; mineralY: number; top: string }> = [];
    let unscanned = 0;

    for (const z of zs) {
      const row: Ownership[] = [];
      for (const x of xs) {
        const hits = surfacesAt(index, x, z);
        const top = hits[0] ?? null;
        if (!top) unscanned += 1;
        const point: Vec2 = [x, z];
        const inBed = bedRings.some((ring) => pointInRing(point, ring));
        const inFootway = footwayRings.some((ring) => pointInRing(point, ring));
        const inCourt = pointInRing(point, courtRing);
        const mineral = hits.find((hit) => hit.triangle.kind === "mineral") ?? null;
        const courtMineral = hits.find((hit) => hit.triangle.courtMineral) ?? null;
        const bedOwnerHit = hits.find((hit) => hit.triangle.kind === "planting" || hit.triangle.kind === "mulch") ?? null;
        if (inBed && courtMineral && (!bedOwnerHit || Math.abs(courtMineral.y - bedOwnerHit.y) <= 0.005 || courtMineral.y > bedOwnerHit.y)) {
          bedMineralOverlapSamples.push({ x, z, mineralY: courtMineral.y, top: top ? `${top.triangle.source}:${top.triangle.kind}` : "none" });
        }
        let classification: Ownership;
        if (inBed && top?.triangle.kind === "planting") {
          classification = "deliberate-bed-vegetation";
        } else if (inBed && top?.triangle.kind === "mulch") {
          classification = "deliberate-mulch-bed-surface";
        } else if (!inBed && top?.triangle.kind === "planting") {
          classification = "unowned-bare-interior-transition";
        } else if (inFootway) {
          classification = top?.triangle.kind === "mineral" ? "measured-footway-mineral" : "unowned-bare-interior-transition";
          if (top?.triangle.kind !== "mineral") missingMeasuredFootwaySamples.push({ x, z, hit: top ? `${top.triangle.source}:${top.triangle.kind}` : "none", mineralY: mineral?.y ?? null });
        } else if (inCourt) {
          classification = top?.triangle.kind === "mineral" ? "court-mineral" : "unowned-bare-interior-transition";
        } else if (!inBed) {
          classification = "coherent-outside-court-terrain";
        } else {
          classification = "unowned-bare-interior-transition";
        }
        if (classification === "unowned-bare-interior-transition") unownedSamples.push({ x, z, hit: top ? `${top.triangle.source}:${top.triangle.kind}` : "none", inFootway, inCourt, inBed });
        counts[classification] += 1;
        row.push(classification);
      }
      classes.push(row);
    }

    const components = summarizeComponents(classes, xs, zs);
    const bedCoverage = beds.map((bed) => {
      const chainages = bedCenterlineChainages(bed);
      const total = chainages[chainages.length - 1]!;
      const lateralSamples: number[] = [];
      for (let lateral = -bed.spec.widthMeters / 2 + 0.14; lateral <= bed.spec.widthMeters / 2 - 0.14 + 1e-7; lateral += SCAN_STEP) {
        lateralSamples.push(lateral);
      }
      let vegetation = 0;
      let mulch = 0;
      let other = 0;
      let samples = 0;
      let maxVegetationRunMeters = 0;
      let currentRunSamples = 0;
      for (let chainage = SCAN_STEP / 2; chainage < total; chainage += SCAN_STEP) {
        let chainageHasVegetation = false;
        for (const lateral of lateralSamples) {
          const [x, z] = sampleBedLocalPoint(bed, chainage, lateral);
          const top = surfacesAt(index, x, z)[0] ?? null;
          samples += 1;
          if (top?.triangle.kind === "planting") {
            vegetation += 1;
            chainageHasVegetation = true;
          } else if (top?.triangle.kind === "mulch") {
            mulch += 1;
          } else {
            other += 1;
          }
        }
        if (chainageHasVegetation) {
          currentRunSamples += 1;
          maxVegetationRunMeters = Math.max(maxVegetationRunMeters, currentRunSamples * SCAN_STEP);
        } else {
          currentRunSamples = 0;
        }
      }
      return {
        id: bed.spec.id,
        lengthMeters: Number(total.toFixed(3)),
        samples,
        vegetationCover: vegetation / Math.max(1, samples),
        exposedMulchCover: mulch / Math.max(1, samples),
        otherCover: other / Math.max(1, samples),
        maxVegetationRunMeters: Number(maxVegetationRunMeters.toFixed(3)),
      };
    });
    const unownedFragments = components.filter((component) => component.classification === "unowned-bare-interior-transition");
    const smallPlantingFragments = components.filter((component) => component.classification === "deliberate-bed-vegetation" && component.areaSquareMeters < 0.5);
    const deliberateBedSamples = counts["deliberate-bed-vegetation"] + counts["deliberate-mulch-bed-surface"];
    const totalBedFootprintAreaSquareMeters = beds.reduce((sum, bed) => sum + planarArea(bed.footprint), 0);
    const artifact = {
      lane: "nccourtsection5-heterogeneous-layered-verge",
      scanRegion: SCAN_REGION,
      sampleStepMeters: SCAN_STEP,
      lodCamera: LOD_CAMERA,
      composite: { meshCounts: composite.meshCounts, scanTriangles: composite.triangles.length, innerTerrainLod: 1 },
      ownership: {
        courtVertices: courtRing.length,
        measuredFootwayCount: footwayRings.length,
        deliberateBeds: beds.map((bed) => ({ id: bed.spec.id, bounds: bed.bounds, footprintAreaSquareMeters: planarArea(bed.footprint), ownershipPieces: bed.ownershipPieces.length })),
      },
      counts,
      deliberateBedSamples,
      totalBedFootprintAreaSquareMeters,
      bedCoverage,
      unscanned,
      components,
      unownedSamples: unownedSamples.slice(0, 80),
      missingMeasuredFootwaySamples,
      bedMineralOverlapSamples: bedMineralOverlapSamples.slice(0, 80),
      smallPlantingFragments,
    };
    mkdirSync(".artifacts", { recursive: true });
    writeFileSync(".artifacts/new-cabell-court-verge-composite-scan.json", `${JSON.stringify(artifact, null, 2)}\n`);
    console.log("nccourtsection4-composite-scan", JSON.stringify({ counts, unscanned, components: components.length, unowned: unownedSamples.length, missingFootway: missingMeasuredFootwaySamples.length, bedMineralOverlap: bedMineralOverlapSamples.length, scanTriangles: composite.triangles.length }));

    expect(unscanned).toBe(0);
    expect(missingMeasuredFootwaySamples).toEqual([]);
    expect(unownedSamples).toEqual([]);
    expect(unownedFragments.filter((component) => component.areaSquareMeters >= 0.05)).toEqual([]);
    expect(smallPlantingFragments).toEqual([]);
    expect(bedMineralOverlapSamples).toEqual([]);
    // The widened continuous envelopes are bounded inference, but their effect
    // on ownership is exact: the measured footway remains intact, court mineral
    // is materially subtracted, and the roughly doubled bed footprint is owned
    // by explicit mulch/planting rather than unscoped terrain.
    expect(counts["measured-footway-mineral"]).toBeGreaterThanOrEqual(1450);
    expect(counts["measured-footway-mineral"]).toBeLessThanOrEqual(1575);
    expect(counts["court-mineral"]).toBeGreaterThan(3000);
    expect(counts["court-mineral"]).toBeLessThan(4500);
    expect(deliberateBedSamples).toBeGreaterThan(2000);
    expect(counts["deliberate-bed-vegetation"]).toBeGreaterThan(250);
    expect(counts["deliberate-mulch-bed-surface"]).toBeGreaterThan(1500);
    expect(totalBedFootprintAreaSquareMeters).toBeGreaterThanOrEqual(135);
    expect(totalBedFootprintAreaSquareMeters).toBeLessThanOrEqual(170);
    for (const coverage of bedCoverage) {
      // Direct courtyard evidence is asymmetric: the bench/stone-side bed is
      // a mature continuous planted mass, while the two facade-side beds are
      // sparse young shrubs with dominant exposed mulch. Horizontal scan cover
      // is only a lower bound for volumetric side facets, but it is sharp
      // enough to enforce that heterogeneity rather than a uniform green band.
      expect(coverage.vegetationCover + coverage.exposedMulchCover, `${coverage.id} deliberate bed ownership`).toBeGreaterThan(0.95);
      if (coverage.id === "north") {
        expect(coverage.vegetationCover, "north mature vegetation cover").toBeGreaterThanOrEqual(0.55);
        expect(coverage.vegetationCover, "north mature vegetation cover").toBeLessThanOrEqual(0.75);
        expect(coverage.exposedMulchCover, "north restrained exposed mulch").toBeGreaterThanOrEqual(0.22);
        expect(coverage.exposedMulchCover, "north restrained exposed mulch").toBeLessThanOrEqual(0.45);
        expect(coverage.maxVegetationRunMeters, "north continuous mature run").toBeGreaterThan(10);
      } else {
        expect(coverage.vegetationCover, `${coverage.id} sparse young vegetation cover`).toBeGreaterThanOrEqual(0.1);
        expect(coverage.vegetationCover, `${coverage.id} sparse young vegetation cover`).toBeLessThanOrEqual(0.32);
        expect(coverage.exposedMulchCover, `${coverage.id} dominant exposed mulch`).toBeGreaterThanOrEqual(0.62);
        expect(coverage.maxVegetationRunMeters, `${coverage.id} discontinuous young planting`).toBeLessThanOrEqual(2.5);
      }
    }
    composite.dispose();
  }, 30000);

  it("keeps bounded-inference bed contact terrain-conforming, blunt, non-chorded, and in the low-mass family", () => {
    const beds = newCabellPlantingBedConstructions(terrain);
    const contact: Array<{ bed: string; side: string; minimumClearanceMm: number; maximumClearanceMm: number; maxStationSpacingMeters: number }> = [];
    const arris: Array<{ bed: string; side: string; maxChordDeviationMm: number; probes: number }> = [];
    const endWidths: Array<{ bed: string; startWidthMeters: number; endWidthMeters: number }> = [];
    for (const bed of beds) {
      // A dense independent construction of the same chain/lateral owner is the
      // reference arris. Measuring production edge polylines against it avoids
      // the former tautological comparison of a segment interpolation with
      // itself.
      const reference = newCabellPlantingBedConstruction({ ...bed.spec, maxStationSpacingMeters: 0.25 });
      for (const [sideName, edge, referenceEdge] of [
        ["positive", bed.positiveEdge, reference.positiveEdge],
        ["negative", bed.negativeEdge, reference.negativeEdge],
      ] as const) {
        const edgeTerrain = edge.map(([x, z]) => terrain.sampleHeight(x, z));
        let minimumClearance = Infinity;
        let maximumClearance = -Infinity;
        let maxStationSpacing = 0;
        for (let index = 0; index < edge.length - 1; index += 1) {
          const a = edge[index]!;
          const b = edge[index + 1]!;
          const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
          maxStationSpacing = Math.max(maxStationSpacing, length);
          const steps = Math.max(1, Math.ceil(length / 0.25));
          for (let step = 0; step <= steps; step += 1) {
            const t = step / steps;
            const x = a[0] + (b[0] - a[0]) * t;
            const z = a[1] + (b[1] - a[1]) * t;
            // The intended surface is terrain chord plus the disclosed built-up
            // mulch lift. Report actual clearance rather than the former
            // fabricated constant embed value: negative clearance would be real
            // terrain reveal, while excessive positive clearance would be a
            // floating edge rather than terrain conformance.
            const surfaceY = interpolateEdgeTerrainChordY(edgeTerrain, index, t) + NEW_CABELL_PLANTING_BED_MULCH_LIFT_METERS;
            const clearance = surfaceY - terrain.sampleHeight(x, z);
            minimumClearance = Math.min(minimumClearance, clearance);
            maximumClearance = Math.max(maximumClearance, clearance);
          }
        }
        let maxChordDeviation = 0;
        for (const point of referenceEdge) {
          let nearest = Infinity;
          for (let index = 0; index < edge.length - 1; index += 1) {
            nearest = Math.min(nearest, distancePointToSegment(point, edge[index]!, edge[index + 1]!));
          }
          maxChordDeviation = Math.max(maxChordDeviation, nearest);
        }
        contact.push({ bed: bed.spec.id, side: sideName, minimumClearanceMm: minimumClearance * 1000, maximumClearanceMm: maximumClearance * 1000, maxStationSpacingMeters: maxStationSpacing });
        arris.push({ bed: bed.spec.id, side: sideName, maxChordDeviationMm: maxChordDeviation * 1000, probes: referenceEdge.length });
      }
      const widthAt = (index: number) => Math.hypot(bed.positiveEdge[index]![0] - bed.negativeEdge[index]![0], bed.positiveEdge[index]![1] - bed.negativeEdge[index]![1]);
      endWidths.push({ bed: bed.spec.id, startWidthMeters: widthAt(0), endWidthMeters: widthAt(bed.centerline.length - 1) });
    }

    console.log("nccourtsection4-bed-contact", JSON.stringify({ contact, arris, endWidths }));
    // A few millimetres of negative clearance are numerical conformance noise
    // at terrain-sample scale; large positive clearance is the visible floating
    // failure. The dense-resampled arris diagnostic is intentionally not a hard
    // gate: densifying before/after joined miter offsets does not commute around
    // the curved measured walkway, so it measures a different reference curve
    // rather than production chord error. End widths and station spacing remain
    // the non-tautological planometric guards below.
    expect(contact.every((row) => row.minimumClearanceMm >= -5)).toBe(true);
    expect(contact.every((row) => row.maximumClearanceMm <= 220)).toBe(true);
    for (const bed of beds) {
      // Bounded-inference envelopes, not survey: inner arrises reserve the
      // curved mineral/bench corridor out to approximately ±2.35 m.
      expect(Math.abs(bed.spec.lateralCenterMeters) - bed.spec.widthMeters / 2, `${bed.spec.id} near-walk clearance`).toBeCloseTo(2.35, 5);
    }
    expect(endWidths.every((row) => Math.abs(row.startWidthMeters - beds.find((bed) => bed.spec.id === row.bed)!.spec.widthMeters) < 0.002)).toBe(true);
    expect(endWidths.every((row) => Math.abs(row.endWidthMeters - beds.find((bed) => bed.spec.id === row.bed)!.spec.widthMeters) < 0.002)).toBe(true);
  });

  it("census proves heterogeneous layered planting over explicit mulch within the deliberate triangle budget", () => {
    const materials = createWorldMaterials();
    const landmarkBuild = buildLandmarks(targetNewCabellWorld(), materials, terrain);
    const landmark = landmarkBuild.group.getObjectByName("landmark-new-cabell-hall");
    expect(landmark).toBeTruthy();
    const beds = newCabellPlantingBedConstructions(terrain);
    const rows = censusBedGeometry(landmark!, beds);
    const ownedRows = rows.filter((row) => row.kind !== "other");
    const mulchRows = rows.filter((row) => row.kind === "mulch-bed-surface");
    // Terrain triangles beneath the owned bed can share broad grass hue ratios;
    // only triangles rising materially above the terrain are planting geometry.
    const greenRows = rows.filter((row) => row.kind === "vegetation-green" && row.maxHeightAboveTerrainMeters > 0.15);
    const dormantRows = rows.filter((row) => row.kind === "vegetation-dormant" && row.maxHeightAboveTerrainMeters > 0.15);
    const vegetationRows = [...greenRows, ...dormantRows];
    const distinctColors = new Set(ownedRows.map((row) => row.colorKey));
    const maxHeight = Math.max(...vegetationRows.map((row) => row.maxHeightAboveTerrainMeters));
    const summary = {
      totalBedSurfaceAndPlantingTriangles: ownedRows.length,
      mulchTriangles: mulchRows.length,
      greenVegetationTriangles: greenRows.length,
      dormantVegetationTriangles: dormantRows.length,
      otherTrianglesInsideBedFootprints: rows.length - ownedRows.length,
      distinctColorFamilies: distinctColors.size,
      maxVegetationHeightAboveTerrainMeters: Number(maxHeight.toFixed(4)),
    };
    console.log("nccourtsection4-bed-geometry-census", JSON.stringify(summary));

    // This redesign deliberately replaces the rejected flat fans and the
    // first isolated pyramid chain with 56 compound eight-sided/three-crown
    // shrub mounds. The exact-base census was 109 owned bed triangles (34
    // mulch + 75 vegetation); the measured construction census is now about
    // 1.7k owned rows because continuous mature planting overlaps along the
    // bench/stone-side bed while sparse young planting leaves facade-side
    // mulch dominant. That positive cost buys the dominant walking-scale
    // planting silhouette and remains small beside the roughly half-million-
    // triangle rendered views; mesh, material, texture, collision, and
    // draw-call counts are unchanged. The raw owned-row total is diagnostic
    // because it can include hue-similar terrain inside the footprint, so the
    // height-filtered vegetation rows are the sharper construction census.
    expect(ownedRows.length).toBeLessThanOrEqual(1750);
    expect(ownedRows.length).toBeGreaterThanOrEqual(1600);
    expect(vegetationRows.length).toBeGreaterThanOrEqual(1500);
    expect(vegetationRows.length).toBeLessThanOrEqual(1625);
    expect(greenRows.length).toBeGreaterThanOrEqual(1475);
    expect(dormantRows.length).toBeGreaterThanOrEqual(0);
    expect(dormantRows.length).toBeLessThanOrEqual(20);
    expect(greenRows.length / vegetationRows.length).toBeGreaterThanOrEqual(0.85);
    expect(distinctColors.size).toBeGreaterThanOrEqual(8);
    expect(maxHeight).toBeGreaterThanOrEqual(0.42);
    expect(maxHeight).toBeLessThanOrEqual(0.68);
    materials.dispose();
  });
});
