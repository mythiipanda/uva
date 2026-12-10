import * as THREE from "three";
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, CURVED_BLUESTONE_METADATA_RED } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { NEW_CABELL_WALKWAY_CONCRETE } from "../src/game/world/hardscape";
import { buildTerrain, hardscapeEmissionCenterline, hardscapeEmissionLines } from "../src/game/world/terrain";
import { buildLandmarks } from "../src/game/world/landmarks";
import { newCabellMeasuredCourtFootprints } from "../src/game/world/landmarks/new-cabell";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const STEP = 0.25;
const REGION = { minX: -161.5, maxX: -119.5, minZ: 315.5, maxZ: 339.5 } as const;
const COURT_RING: readonly (readonly [number, number])[] = [
  [-159.2, 315.9], [-154.5, 318.3], [-149.5, 321.7], [-144.0, 325.7],
  [-138.5, 328.0], [-131.5, 328.7], [-123.0, 327.5], [-119.5, 332.4],
  [-121.5, 335.2], [-128.5, 338.6], [-137.0, 339.4], [-143.0, 337.2],
  [-148.3, 335.2], [-154.0, 333.8], [-160.0, 331.3], [-161.5, 323.5],
];

type Vec2 = readonly [number, number];
type ClassName = "measured-footway-mineral" | "court-mineral" | "deliberate-planting" | "outside-court-terrain" | "unowned-bare-interior-transition";
type TriKind = "terrain" | "planting" | "mineral";
interface Tri {
  points: [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  minX: number; maxX: number; minZ: number; maxZ: number;
  kind: TriKind;
  walkingSurface: boolean;
  source: "terrain" | "hardscape" | "landmark";
}

function line(id: string) {
  const found = world.lines.find((candidate) => candidate.id === id);
  expect(found, id).toBeTruthy();
  return found!;
}

function segmentDistance(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = Math.max(1e-12, dx * dx + dz * dz);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dz * t));
}

function polylineDistance(point: Vec2, linePoints: readonly Vec2[]): number {
  let best = Infinity;
  for (let index = 0; index < linePoints.length - 1; index += 1) {
    best = Math.min(best, segmentDistance(point, linePoints[index]!, linePoints[index + 1]!));
  }
  return best;
}

function pointInRing(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, before = ring.length - 1; index < ring.length; before = index, index += 1) {
    const a = ring[index]!;
    const b = ring[before]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

function ringDistance(point: Vec2, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    best = Math.min(best, segmentDistance(point, ring[index]!, ring[(index + 1) % ring.length]!));
  }
  return pointInRing(point, ring) ? 0 : best;
}

function colorClose(r: number, g: number, b: number, hex: number): boolean {
  const [br, bg, bb] = colorRGB(hex);
  const tint = r / Math.max(1e-9, br);
  return tint >= 0.8 && tint <= 1.04 && Math.abs(g - bg * tint) < 0.008 && Math.abs(b - bb * tint) < 0.008;
}

function isNewCabellBluestoneMetadata(r: number): boolean {
  return Math.abs(r - CURVED_BLUESTONE_METADATA_RED) < 1;
}

function classifyColor(r: number, g: number, b: number, ny: number, nearGrade: boolean, source: Tri["source"], objectName: string): TriKind | null {
  if (source === "terrain" && objectName.includes("heightfield")) return "terrain";
  if (isNewCabellBluestoneMetadata(r) && ny > 0.35) return "mineral";
  if (!nearGrade || ny <= 0.22) return null;
  if ([0x355f32, 0x47743c, 0x587f47].some((hex) => colorClose(r, g, b, hex))) return "planting";
  // NCPLANT1 deliberate bed ownership includes exact generated mulch plus
  // restrained green/dormant low-planting color families. Restrict those ratio
  // families to landmark geometry so bare terrain cannot be relabeled as a bed;
  // unowned ground inside the court still fails the scan.
  if (source === "landmark") {
    const explicitMulch = ny > 0.75 && r < 0.17 && r > g * 1.35 && g > b * 1.25;
    const mixedGreen = g > r * 1.08 && g > b * 1.35;
    const dormantBrown = r > g * 1.08 && g > b * 1.3 && r >= 0.14;
    if (explicitMulch || mixedGreen || dormantBrown) return "planting";
  }
  const warmMineral = r > g * 1.04 && g > b * 1.04 && r > 0.28;
  const maximum = Math.max(r, g, b);
  const minimum = Math.min(r, g, b);
  const neutralCastMineral = maximum - minimum < 0.17 && minimum > 0.24 && r / Math.max(g, 1e-9) > 0.94 && r / Math.max(g, 1e-9) < 1.13;
  if (ny > 0.35 && (warmMineral || neutralCastMineral)) return "mineral";
  return null;
}

function triangleY(triangle: Tri, x: number, z: number): number | null {
  const [a, b, c] = triangle.points;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-9) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-5 || wb < -1e-5 || wc < -1e-5) return null;
  return a[1] * wa + b[1] * wb + c[1] * wc;
}

function collect(root: THREE.Object3D, source: Tri["source"], out: Tri[]): void {
  root.updateMatrixWorld(true);
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!color) return;
    const indices = child.geometry.index?.array;
    const count = indices ? indices.length : position.count;
    const vertexIndex = (index: number): number => (indices ? Number(indices[index]) : index);
    for (let index = 0; index + 2 < count; index += 3) {
      const points: [number, number, number][] = [];
      let r = 0; let g = 0; let b = 0; let ny = 0;
      for (let offset = 0; offset < 3; offset += 1) {
        const vi = vertexIndex(index + offset);
        const p = new THREE.Vector3(position.getX(vi), position.getY(vi), position.getZ(vi)).applyMatrix4(child.matrixWorld);
        points.push([p.x, p.y, p.z]);
        r += color.getX(vi) / 3; g += color.getY(vi) / 3; b += color.getZ(vi) / 3;
        ny += normal.getY(vi) / 3;
      }
      const minX = Math.min(points[0]![0], points[1]![0], points[2]![0]);
      const maxX = Math.max(points[0]![0], points[1]![0], points[2]![0]);
      const minZ = Math.min(points[0]![2], points[1]![2], points[2]![2]);
      const maxZ = Math.max(points[0]![2], points[1]![2], points[2]![2]);
      if (maxX < REGION.minX - 0.5 || minX > REGION.maxX + 0.5 || maxZ < REGION.minZ - 0.5 || minZ > REGION.maxZ + 0.5) continue;
      const cx = (points[0]![0] + points[1]![0] + points[2]![0]) / 3;
      const cz = (points[0]![2] + points[1]![2] + points[2]![2]) / 3;
      const cy = (points[0]![1] + points[1]![1] + points[2]![1]) / 3;
      const kind = classifyColor(r, g, b, ny, cy - terrain.sampleHeight(cx, cz) < 0.85, source, child.name);
      if (!kind) continue;
      out.push({ points: points as unknown as Tri["points"], minX, maxX, minZ, maxZ, kind, walkingSurface: kind === "mineral" && (colorClose(r, g, b, NEW_CABELL_WALKWAY_CONCRETE) || isNewCabellBluestoneMetadata(r)), source });
    }
  });
}

interface ExactHardscapeTriangle {
  readonly xz: [Vec2, Vec2, Vec2];
  readonly y: readonly [number, number, number];
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly walkingSurface: boolean;
}

function exactHardscapeTriangles(chunks: ChunkBuilder): ExactHardscapeTriangle[] {
  const triangles: ExactHardscapeTriangle[] = [];
  for (const snapshot of chunks.snapshotSinks()) {
    if (snapshot.slot !== "solid") continue;
    const { positions, colors } = snapshot.sink;
    for (let index = 0; index + 8 < positions.length; index += 9) {
      const xz = [
        [positions[index]!, positions[index + 2]!],
        [positions[index + 3]!, positions[index + 5]!],
        [positions[index + 6]!, positions[index + 8]!],
      ] as [Vec2, Vec2, Vec2];
      const y = [positions[index + 1]!, positions[index + 4]!, positions[index + 7]!] as const;
      let r = 0; let g = 0; let b = 0;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const colorIndex = index + vertex * 3;
        r += colors[colorIndex]! / 3;
        g += colors[colorIndex + 1]! / 3;
        b += colors[colorIndex + 2]! / 3;
      }
      triangles.push({
        xz,
        y,
        minX: Math.min(xz[0][0], xz[1][0], xz[2][0]),
        maxX: Math.max(xz[0][0], xz[1][0], xz[2][0]),
        minZ: Math.min(xz[0][1], xz[1][1], xz[2][1]),
        maxZ: Math.max(xz[0][1], xz[1][1], xz[2][1]),
        walkingSurface: colorClose(r, g, b, NEW_CABELL_WALKWAY_CONCRETE) || isNewCabellBluestoneMetadata(r),
      });
    }
  }
  return triangles;
}

function planarArea(points: readonly Vec2[]): number {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index]!;
    const b = points[(index + 1) % points.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function clipConvexPolygon(subject: readonly Vec2[], clip: readonly [Vec2, Vec2, Vec2]): Vec2[] {
  let output = [...subject];
  const orientation = Math.sign(planarArea(clip)) || 1;
  for (let edgeIndex = 0; edgeIndex < 3; edgeIndex += 1) {
    const a = clip[edgeIndex]!;
    const b = clip[(edgeIndex + 1) % 3]!;
    const inside = (point: Vec2): boolean => orientation * ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])) >= -1e-11;
    const intersect = (p: Vec2, q: Vec2): Vec2 => {
      const vp = orientation * ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
      const vq = orientation * ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]));
      const denominator = vp - vq;
      if (Math.abs(denominator) < 1e-12) return p;
      const t = vp / denominator;
      return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    };
    const input = output;
    output = [];
    for (let index = 0; index < input.length; index += 1) {
      const current = input[index]!;
      const previous = input[(index + input.length - 1) % input.length]!;
      const currentInside = inside(current);
      const previousInside = inside(previous);
      if (currentInside) {
        if (!previousInside) output.push(intersect(previous, current));
        output.push(current);
      } else if (previousInside) {
        output.push(intersect(previous, current));
      }
    }
    if (output.length === 0) break;
  }
  return output;
}

function triangleOverlap(a: ExactHardscapeTriangle, b: ExactHardscapeTriangle): { area: number; centroid: Vec2 } | null {
  if (a.maxX < b.minX || b.maxX < a.minX || a.maxZ < b.minZ || b.maxZ < a.minZ) return null;
  const clipped = clipConvexPolygon(a.xz, b.xz);
  if (clipped.length < 3) return null;
  const area = Math.abs(planarArea(clipped));
  if (area <= 0) return null;
  const cx = clipped.reduce((sum, point) => sum + point[0], 0) / clipped.length;
  const cz = clipped.reduce((sum, point) => sum + point[1], 0) / clipped.length;
  return { area, centroid: [cx, cz] };
}

function exactTriangleY(triangle: ExactHardscapeTriangle, x: number, z: number): number | null {
  const [a, b, c] = triangle.xz;
  const denominator = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
  if (Math.abs(denominator) < 1e-12) return null;
  const wa = ((b[1] - c[1]) * (x - c[0]) + (c[0] - b[0]) * (z - c[1])) / denominator;
  const wb = ((c[1] - a[1]) * (x - c[0]) + (a[0] - c[0]) * (z - c[1])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
  return triangle.y[0] * wa + triangle.y[1] * wb + triangle.y[2] * wc;
}

function targetNewCabellWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildComposite() {
  const materials = createWorldMaterials();
  const chunks = new ChunkBuilder(128);
  const terrainResult = buildTerrain(world, chunks, materials, terrain, { groundDetail: false });
  terrainResult.updateView(-145.7, 329.0);
  const hardscape = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
  const landmark = buildLandmarks(targetNewCabellWorld(), materials, terrain).group.getObjectByName("landmark-new-cabell-hall");
  expect(landmark).toBeTruthy();
  const triangles: Tri[] = [];
  collect(terrainResult.group, "terrain", triangles);
  collect(hardscape.group, "hardscape", triangles);
  collect(landmark!, "landmark", triangles);
  const meshCounts = { terrain: 0, hardscape: 0, landmark: 0 };
  terrainResult.group.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.terrain += 1; });
  hardscape.group.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.hardscape += 1; });
  landmark!.traverse((object) => { if (object instanceof THREE.Mesh) meshCounts.landmark += 1; });
  return {
    triangles,
    exactHardscapeTriangles: exactHardscapeTriangles(chunks),
    meshCounts,
    dispose: () => {
      terrainResult.group.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
      hardscape.group.traverse((object) => { if (object instanceof THREE.Mesh) object.geometry.dispose(); });
      materials.dispose();
    },
  };
}

function makeIndex(triangles: readonly Tri[]): Map<string, Tri[]> {
  const index = new Map<string, Tri[]>();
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

function hitsAt(index: Map<string, Tri[]>, x: number, z: number): Array<{ triangle: Tri; y: number }> {
  const hits: Array<{ triangle: Tri; y: number }> = [];
  for (const triangle of index.get(`${Math.floor(x)}:${Math.floor(z)}`) ?? []) {
    const y = triangleY(triangle, x, z);
    if (y !== null) hits.push({ triangle, y });
  }
  return hits.sort((a, b) => b.y - a.y);
}

function components(classes: ClassName[][], xs: readonly number[], zs: readonly number[]) {
  const rows = zs.length;
  const cols = xs.length;
  const visited = new Uint8Array(rows * cols);
  const out: Array<{ classification: ClassName; samples: number; areaSquareMeters: number; bounds: { minX: number; maxX: number; minZ: number; maxZ: number } }> = [];
  for (let start = 0; start < rows * cols; start += 1) {
    if (visited[start]) continue;
    const classification = classes[Math.floor(start / cols)]![start % cols]!;
    const queue = [start];
    visited[start] = 1;
    let samples = 0;
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const cell = queue[cursor]!;
      const row = Math.floor(cell / cols);
      const col = cell % cols;
      samples += 1;
      minX = Math.min(minX, xs[col]! - STEP / 2); maxX = Math.max(maxX, xs[col]! + STEP / 2);
      minZ = Math.min(minZ, zs[row]! - STEP / 2); maxZ = Math.max(maxZ, zs[row]! + STEP / 2);
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nr = row + dr; const nc = col + dc;
        if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
        const next = nr * cols + nc;
        if (!visited[next] && classes[nr]![nc] === classification) {
          visited[next] = 1;
          queue.push(next);
        }
      }
    }
    out.push({
      classification,
      samples,
      areaSquareMeters: Number((samples * STEP * STEP).toFixed(5)),
      bounds: { minX: Number(minX.toFixed(3)), maxX: Number(maxX.toFixed(3)), minZ: Number(minZ.toFixed(3)), maxZ: Number(maxZ.toFixed(3)) },
    });
  }
  return out.sort((a, b) => b.areaSquareMeters - a.areaSquareMeters);
}

describe("measured hardscape footprint ownership", () => {
  it("preserves New Cabell measured centerlines exactly and covers the unsimplified measured footprint with mineral", () => {
    const eastMeasured = line("w879956819");
    const westMeasured = line("w879956821");
    const emissionLines = hardscapeEmissionLines(world.lines);
    const combined = emissionLines.find((candidate) => candidate.id === "w879956819");
    expect(combined).toBeTruthy();
    expect(emissionLines.some((candidate) => candidate.id === "w879956821")).toBe(false);
    const expectedCombinedPoints = [...[...westMeasured.points].reverse(), ...eastMeasured.points.slice(1)];
    expect(combined!.points).toEqual(expectedCombinedPoints);
    const emitted = hardscapeEmissionCenterline(combined!);
    expect(emitted).toBe(combined!.points);
    for (const measured of [eastMeasured, westMeasured]) {
      let maxDeviation = 0;
      for (const point of measured.points) {
        maxDeviation = Math.max(maxDeviation, polylineDistance(point, emitted));
      }
      expect(maxDeviation, measured.id).toBeLessThanOrEqual(1e-9);
      expect(measured.width, measured.id).toBe(2);
    }

    const composite = buildComposite();
    const footprints = newCabellMeasuredCourtFootprints();
    const footwayRings = [footprints.curvedWalkway, footprints.northConnector];
    const index = makeIndex(composite.triangles);
    const xs: number[] = [];
    const zs: number[] = [];
    for (let x = REGION.minX + STEP / 2; x < REGION.maxX; x += STEP) xs.push(Number(x.toFixed(5)));
    for (let z = REGION.minZ + STEP / 2; z < REGION.maxZ; z += STEP) zs.push(Number(z.toFixed(5)));
    const classes: ClassName[][] = [];
    const counts: Record<ClassName, number> = {
      "measured-footway-mineral": 0,
      "court-mineral": 0,
      "deliberate-planting": 0,
      "outside-court-terrain": 0,
      "unowned-bare-interior-transition": 0,
    };
    const missing: Array<{ x: number; z: number; top: string; mineralY: number | null }> = [];
    let unscanned = 0;

    for (const z of zs) {
      const row: ClassName[] = [];
      for (const x of xs) {
        const hits = hitsAt(index, x, z);
        const top = hits[0] ?? null;
        if (!top) unscanned += 1;
        const inFootway = footwayRings.some((ring) => pointInRing([x, z], ring));
        const inCourt = pointInRing([x, z], COURT_RING);
        const mineralHits = hits.filter((hit) => hit.triangle.kind === "mineral");
        let classification: ClassName;
        if (top?.triangle.kind === "planting") {
          classification = "deliberate-planting";
        } else if (inFootway) {
          classification = mineralHits.length > 0 ? "measured-footway-mineral" : "unowned-bare-interior-transition";
          if (mineralHits.length === 0) {
            missing.push({ x, z, top: top ? `${top.triangle.source}:${top.triangle.kind}` : "none", mineralY: null });
          }
        } else if (inCourt) {
          classification = mineralHits.length > 0 ? "court-mineral" : "unowned-bare-interior-transition";
        } else {
          classification = "outside-court-terrain";
        }
        counts[classification] += 1;
        row.push(classification);
      }
      classes.push(row);
    }

    // Width is not widened: every emitted warm-mineral hardscape vertex near
    // the court walkway family must remain inside the exact measured footprint union.
    const measuredCenterlines = ["w879956818", "w879956819", "w879956821"].map((id) => line(id).points);
    let outsideWidthVertices = 0;
    let maxOutsideWidthMeters = 0;
    const outsideWidthSampleVertices: Array<{ x: number; z: number; distance: number; y: number }> = [];
    for (const triangle of composite.exactHardscapeTriangles) {
      if (!triangle.walkingSurface) continue;
      const cx = (triangle.xz[0][0] + triangle.xz[1][0] + triangle.xz[2][0]) / 3;
      const cz = (triangle.xz[0][1] + triangle.xz[1][1] + triangle.xz[2][1]) / 3;
      const cy = (triangle.y[0] + triangle.y[1] + triangle.y[2]) / 3;
      const lift = cy - terrain.sampleHeight(cx, cz);
      if (lift < 0.015 || lift > 0.045) continue;
      if (!measuredCenterlines.some((centerline) => polylineDistance([cx, cz], centerline) <= 2.2)) continue;
      for (const plan of triangle.xz) {
        const distance = Math.min(...footwayRings.map((ring) => ringDistance(plan, ring)));
        maxOutsideWidthMeters = Math.max(maxOutsideWidthMeters, distance);
        if (distance > 1e-9) {
          outsideWidthVertices += 1;
          if (outsideWidthSampleVertices.length < 80) outsideWidthSampleVertices.push({ x: plan[0], z: plan[1], distance, y: cy });
        }
      }
    }

    const walkingSurfaceTriangles = composite.exactHardscapeTriangles.filter((triangle) => {
      if (!triangle.walkingSurface) return false;
      const cx = (triangle.xz[0][0] + triangle.xz[1][0] + triangle.xz[2][0]) / 3;
      const cz = (triangle.xz[0][1] + triangle.xz[1][1] + triangle.xz[2][1]) / 3;
      return measuredCenterlines.some((centerline) => polylineDistance([cx, cz], centerline) <= 2.2);
    });
    const coplanarOverlapPairs: Array<{ overlapAreaSquareMeters: number; meanAbsHeightDeltaMeters: number }> = [];
    let coplanarOverlapAreaSquareMeters = 0;
    for (let aIndex = 0; aIndex < walkingSurfaceTriangles.length; aIndex += 1) {
      for (let bIndex = aIndex + 1; bIndex < walkingSurfaceTriangles.length; bIndex += 1) {
        const a = walkingSurfaceTriangles[aIndex]!;
        const b = walkingSurfaceTriangles[bIndex]!;
        const overlap = triangleOverlap(a, b);
        if (!overlap || overlap.area <= 1e-8) continue;
        // Terrain conformance tessellates a surface; adjoining triangles share
        // only zero-area edges. Any positive plan overlap of the same walking
        // finish is a genuine duplicate emission candidate. Compare the two
        // planes at the overlap centroid rather than using unrelated triangle
        // means.
        const ya = exactTriangleY(a, overlap.centroid[0], overlap.centroid[1]);
        const yb = exactTriangleY(b, overlap.centroid[0], overlap.centroid[1]);
        if (ya === null || yb === null) continue;
        const meanAbsHeightDeltaMeters = Math.abs(ya - yb);
        if (meanAbsHeightDeltaMeters <= 0.0002) {
          coplanarOverlapAreaSquareMeters += overlap.area;
          if (coplanarOverlapPairs.length < 30) coplanarOverlapPairs.push({ overlapAreaSquareMeters: overlap.area, meanAbsHeightDeltaMeters });
        }
      }
    }

    const componentList = components(classes, xs, zs);
    const unownedComponents = componentList.filter((component) => component.classification === "unowned-bare-interior-transition");
    const artifact = {
      lane: "hardscape-exact1",
      scanRegion: REGION,
      sampleStepMeters: STEP,
      innerTerrainLod: 1,
      meshCounts: composite.meshCounts,
      scanTriangles: composite.triangles.length,
      counts,
      unscanned,
      missingMeasuredFootwaySampleCount: missing.length,
      missingMeasuredFootwaySamples: missing,
      components: componentList,
      unownedComponents,
      coplanarOverlapAreaSquareMeters,
      coplanarOverlapPairs,
      widthGuard: { outsideWidthVertices, maxOutsideWidthMeters, outsideWidthSampleVertices },
    };
    mkdirSync(".artifacts", { recursive: true });
    writeFileSync(".artifacts/measured-hardscape-footprint-scan.json", `${JSON.stringify(artifact, null, 2)}\n`);
    console.log("hardscape-exact1-scan", JSON.stringify({ counts, missing: missing.length, unscanned, coplanarOverlapAreaSquareMeters, outsideWidthVertices, scanTriangles: composite.triangles.length }));

    expect(unscanned).toBe(0);
    expect(missing).toEqual([]);
    expect(unownedComponents.filter((component) => component.areaSquareMeters >= 0.05)).toEqual([]);
    expect(coplanarOverlapAreaSquareMeters).toBe(0);
    expect(outsideWidthVertices).toBe(0);
    expect(maxOutsideWidthMeters).toBeLessThanOrEqual(1e-9);
    expect(counts["measured-footway-mineral"]).toBeGreaterThan(100);
    expect(counts["court-mineral"]).toBeGreaterThan(1000);
    composite.dispose();
  }, 30000);
});
