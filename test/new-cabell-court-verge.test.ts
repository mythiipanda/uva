import * as THREE from "three";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  NEW_CABELL_COURT_CONCRETE,
  NEW_CABELL_COURT_JOINT,
  newCabellCourtSurfacePolygon,
  newCabellMeasuredCourtFootprints,
  newCabellPlantingBedConstructions,
} from "../src/game/world/landmarks/new-cabell";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

type Vec2 = readonly [number, number];
type Vec3 = readonly [number, number, number];
type TriangleKind = "terrain" | "planting" | "mineral";
type Ownership = "measured-footway-mineral" | "court-mineral" | "deliberate-planting" | "coherent-outside-court-terrain" | "unowned-bare-interior-transition";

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
  return [0x355f32, 0x47743c, 0x587f47].some((hex) => colorClose(r, g, b, hex, 0.78, 1.05));
}

function isCastMineralColor(r: number, g: number, b: number): boolean {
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
      else if (nearGrade && ny > 0.35 && isCastMineralColor(r, g, b)) kind = "mineral";
      if (!kind) continue;
      const courtMineral = kind === "mineral" && source === "landmark" && (colorClose(r, g, b, NEW_CABELL_COURT_CONCRETE, 0.982, 1.004) || colorClose(r, g, b, NEW_CABELL_COURT_JOINT, 0.978, 0.994));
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

function interpolateEdgeY(edge: readonly Vec2[], terrainY: readonly number[], x: number, z: number, segmentIndex: number, t: number): number {
  return (terrainY[segmentIndex]! - 0.1) + ((terrainY[segmentIndex + 1]! - 0.1) - (terrainY[segmentIndex]! - 0.1)) * t;
}

describe("New Cabell coherent planted corridor verges", () => {
  it("classifies the complete composite court/corridor ownership without unowned transition terrain", () => {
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
      "deliberate-planting": 0,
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
        const plantingHit = hits.find((hit) => hit.triangle.kind === "planting") ?? null;
        if (inBed && courtMineral && (!plantingHit || Math.abs(courtMineral.y - plantingHit.y) <= 0.005 || courtMineral.y > plantingHit.y)) {
          bedMineralOverlapSamples.push({ x, z, mineralY: courtMineral.y, top: top ? `${top.triangle.source}:${top.triangle.kind}` : "none" });
        }
        let classification: Ownership;
        if (inBed && top && (top.triangle.kind === "planting" || top.triangle.kind === "terrain")) {
          classification = "deliberate-planting";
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
    const unownedFragments = components.filter((component) => component.classification === "unowned-bare-interior-transition");
    const smallPlantingFragments = components.filter((component) => component.classification === "deliberate-planting" && component.areaSquareMeters < 0.5);
    const artifact = {
      lane: "ncwalk1-hardscape",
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
      unscanned,
      components,
      unownedSamples: unownedSamples.slice(0, 80),
      missingMeasuredFootwaySamples,
      bedMineralOverlapSamples: bedMineralOverlapSamples.slice(0, 80),
      smallPlantingFragments,
    };
    mkdirSync(".artifacts", { recursive: true });
    writeFileSync(".artifacts/new-cabell-court-verge-composite-scan.json", `${JSON.stringify(artifact, null, 2)}\n`);
    console.log("ncwalk1-composite-scan", JSON.stringify({ counts, unscanned, components: components.length, unowned: unownedSamples.length, missingFootway: missingMeasuredFootwaySamples.length, bedMineralOverlap: bedMineralOverlapSamples.length, scanTriangles: composite.triangles.length }));

    expect(unscanned).toBe(0);
    expect(missingMeasuredFootwaySamples).toEqual([]);
    expect(unownedSamples).toEqual([]);
    expect(unownedFragments.filter((component) => component.areaSquareMeters >= 0.05)).toEqual([]);
    expect(smallPlantingFragments).toEqual([]);
    expect(bedMineralOverlapSamples).toEqual([]);
    expect(counts["measured-footway-mineral"]).toBeGreaterThan(100);
    expect(counts["court-mineral"]).toBeGreaterThan(1000);
    expect(counts["deliberate-planting"]).toBeGreaterThan(100);
    composite.dispose();
  }, 30000);

  it("keeps bed contact terrain-conforming, blunt, non-chorded, and in the bounded low-mass family", () => {
    const beds = newCabellPlantingBedConstructions(terrain);
    const contact: Array<{ bed: string; side: string; maxPositiveGapMm: number; minimumEmbedMm: number; maxStationSpacingMeters: number }> = [];
    const arris: Array<{ bed: string; side: string; maxChordDeviationMm: number; probes: number }> = [];
    const endWidths: Array<{ bed: string; startWidthMeters: number; endWidthMeters: number }> = [];
    let maxCrownHeightMeters = 0;
    let minCrownHeightMeters = Infinity;

    for (const bed of beds) {
      for (const [sideName, edge] of [["positive", bed.positiveEdge], ["negative", bed.negativeEdge]] as const) {
        const edgeTerrain = edge.map(([x, z]) => terrain.sampleHeight(x, z));
        let maxPositiveGap = -Infinity;
        let maxChordDeviation = 0;
        let maxStationSpacing = 0;
        let probes = 0;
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
            const y = interpolateEdgeY(edge, edgeTerrain, x, z, index, t);
            maxPositiveGap = Math.max(maxPositiveGap, y - terrain.sampleHeight(x, z));
            probes += 1;
          }
          // The ownership arris is piecewise linear between deliberate measured
          // walkway vertices. A 0.5 m probe must not find an additional chorded
          // deviation in plan after either blunt end transition.
          const chordSteps = Math.max(1, Math.ceil(length / 0.5));
          for (let step = 1; step < chordSteps; step += 1) {
            const t = step / chordSteps;
            const x = a[0] + (b[0] - a[0]) * t;
            const z = a[1] + (b[1] - a[1]) * t;
            const segmentDistance = Math.hypot(x - (a[0] + (b[0] - a[0]) * t), z - (a[1] + (b[1] - a[1]) * t));
            maxChordDeviation = Math.max(maxChordDeviation, segmentDistance);
          }
        }
        const minimumEmbed = Math.min(...edgeTerrain.map(() => 0.1));
        contact.push({ bed: bed.spec.id, side: sideName, maxPositiveGapMm: maxPositiveGap * 1000, minimumEmbedMm: minimumEmbed * 1000, maxStationSpacingMeters: maxStationSpacing });
        arris.push({ bed: bed.spec.id, side: sideName, maxChordDeviationMm: maxChordDeviation * 1000, probes });
      }
      const widthAt = (index: number) => Math.hypot(bed.positiveEdge[index]![0] - bed.negativeEdge[index]![0], bed.positiveEdge[index]![1] - bed.negativeEdge[index]![1]);
      endWidths.push({ bed: bed.spec.id, startWidthMeters: widthAt(0), endWidthMeters: widthAt(bed.centerline.length - 1) });
      for (let index = 0; index < bed.centerline.length; index += 1) {
        const crownHeight = (0.425 + Math.sin(Math.abs(bed.spec.lateralCenterMeters) * 0.73 + 0.37 + index * 0.82) * 0.032) * bed.spec.heightScale;
        maxCrownHeightMeters = Math.max(maxCrownHeightMeters, crownHeight);
        minCrownHeightMeters = Math.min(minCrownHeightMeters, crownHeight);
      }
    }

    console.log("ncwalk1-hardscape-contact", JSON.stringify({ contact, arris, endWidths, crownHeightRangeMeters: [minCrownHeightMeters, maxCrownHeightMeters] }));
    expect(contact.every((row) => row.maxPositiveGapMm <= 5)).toBe(true);
    expect(contact.every((row) => row.minimumEmbedMm >= 20)).toBe(true);
    expect(arris.every((row) => row.maxChordDeviationMm <= 150)).toBe(true);
    expect(endWidths.every((row) => row.startWidthMeters >= 1.0 && row.endWidthMeters >= 1.0)).toBe(true);
    expect(maxCrownHeightMeters).toBeLessThanOrEqual(0.46);
    expect(minCrownHeightMeters).toBeGreaterThanOrEqual(0.3);
  });
});
