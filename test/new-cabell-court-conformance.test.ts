import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, CURVED_BLUESTONE_METADATA_RED } from "../src/game/render/materials";
import { colorRGB } from "../src/game/render/merge";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  NEW_CABELL_COURT_CONCRETE,
  NEW_CABELL_COURT_JOINT,
  NEW_CABELL_COURT_SURFACE_LIFT,
  newCabellMeasuredCourtFootprints,
  polygonDifferenceByVerticalDecomposition,
} from "../src/game/world/landmarks/new-cabell";
import { NEW_CABELL_WALKWAY_SURFACE_LIFT } from "../src/game/world/hardscape";
import { createTerrainSampler, NEW_CABELL_CURVED_WALKWAY_PROFILE, NEW_CABELL_NORTH_CONNECTOR_PROFILE } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

type Vec2 = readonly [number, number];
interface CourtTriangle {
  readonly points: readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
  readonly xz: readonly [Vec2, Vec2, Vec2];
}

function targetWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  snapshot.buildings.push(...structuredClone(world.buildings.filter((building) => building.landmarkId === "new-cabell-hall")));
  snapshot.landmarks.push(...structuredClone(world.landmarks.filter((landmark) => landmark.id === "new-cabell-hall")));
  snapshot.names.push(...world.names);
  return snapshot;
}

function buildNewCabell() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(targetWorld(), materials, terrain);
  const landmark = result.group.getObjectByName("landmark-new-cabell-hall") as THREE.Object3D | undefined;
  expect(landmark).toBeTruthy();
  return { materials, landmark: landmark! };
}

function colorClose(r: number, g: number, b: number, hex: number, tintMin: number, tintMax: number): boolean {
  const [br, bg, bb] = colorRGB(hex);
  const tint = r / Math.max(1e-9, br);
  return tint >= tintMin && tint <= tintMax
    && Math.abs(g - bg * tint) < 0.006
    && Math.abs(b - bb * tint) < 0.006;
}

function collectCourtTriangles(landmark: THREE.Object3D): CourtTriangle[] {
  const triangles: CourtTriangle[] = [];
  landmark.updateMatrixWorld(true);
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    const normal = child.geometry.getAttribute("normal");
    const color = child.geometry.getAttribute("color");
    if (!color) return;
    for (let index = 0; index + 2 < position.count; index += 3) {
      let courtColor = true;
      let upward = true;
      const points: (readonly [number, number, number])[] = [];
      for (let offset = 0; offset < 3; offset += 1) {
        const vertexIndex = index + offset;
        const r = color.getX(vertexIndex);
        const g = color.getY(vertexIndex);
        const b = color.getZ(vertexIndex);
        const concrete = colorClose(r, g, b, NEW_CABELL_COURT_CONCRETE, 0.982, 1.004);
        const joint = colorClose(r, g, b, NEW_CABELL_COURT_JOINT, 0.978, 0.994);
        const bluestoneMetadata = Math.abs(r - CURVED_BLUESTONE_METADATA_RED) < 1;
        if (!concrete && !joint && !bluestoneMetadata) courtColor = false;
        if (normal.getY(vertexIndex) < 0.48) upward = false;
        const vector = new THREE.Vector3(position.getX(vertexIndex), position.getY(vertexIndex), position.getZ(vertexIndex)).applyMatrix4(child.matrixWorld);
        points.push([vector.x, vector.y, vector.z] as const);
      }
      if (!courtColor || !upward) continue;
      const [p0, p1, p2] = points;
      if (!p0 || !p1 || !p2) continue;
      const cx = (p0[0] + p1[0] + p2[0]) / 3;
      const cz = (p0[2] + p1[2] + p2[2]) / 3;
      const cy = (p0[1] + p1[1] + p2[1]) / 3;
      // Exclude warm masonry ledges/retaining faces. Court construction is a
      // thin mineral surface within a shallow bounded tolerance of terrain.
      if (Math.abs(cy - terrain.sampleHeight(cx, cz)) > 0.55) continue;
      triangles.push({
        points: points as unknown as CourtTriangle["points"],
        xz: points.map((point) => [point[0], point[2]] as Vec2) as unknown as CourtTriangle["xz"],
      });
    }
  });
  return triangles;
}

function interpolateTriangle(triangle: CourtTriangle, x: number, z: number): number | null {
  const [a, b, c] = triangle.points;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  if (wa < -1e-7 || wb < -1e-7 || wc < -1e-7) return null;
  return a[1] * wa + b[1] * wb + c[1] * wc;
}

function sampleCourtHeight(triangles: readonly CourtTriangle[], x: number, z: number): number | null {
  const hits: number[] = [];
  for (const triangle of triangles) {
    const hit = interpolateTriangle(triangle, x, z);
    if (hit !== null) hits.push(hit);
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => a - b);
  return hits[Math.floor(hits.length / 2)]!;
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

function profileFrame(points: readonly { x: number; z: number }[], x: number, z: number): { nx: number; nz: number } {
  let best = { distance: Infinity, nx: 0, nz: -1 };
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSquared = dx * dx + dz * dz;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSquared));
    const px = a.x + dx * t;
    const pz = a.z + dz * t;
    const distance = Math.hypot(x - px, z - pz);
    if (distance < best.distance) {
      const length = Math.sqrt(lengthSquared);
      best = { distance, nx: dz / length, nz: -dx / length };
    }
  }
  return best;
}

function seamMismatch(triangles: readonly CourtTriangle[], profile: readonly { x: number; z: number }[], chainages: readonly number[]): { maxMm: number; probes: number; missing: string[] } {
  const cumulative = [0];
  for (let index = 0; index < profile.length - 1; index += 1) {
    cumulative.push(cumulative[index]! + Math.hypot(profile[index + 1]!.x - profile[index]!.x, profile[index + 1]!.z - profile[index]!.z));
  }
  const total = cumulative[cumulative.length - 1]!;
  let maxMm = 0;
  let probes = 0;
  const missing: string[] = [];
  for (const fraction of chainages) {
    const target = cumulative.findIndex((value) => value >= fraction * total);
    const segmentIndex = Math.max(1, target === -1 ? cumulative.length - 1 : target);
    const a = profile[segmentIndex - 1]!;
    const b = profile[Math.min(segmentIndex, profile.length - 1)]!;
    const span = Math.max(1e-9, cumulative[segmentIndex]! - cumulative[segmentIndex - 1]!);
    const t = Math.max(0, Math.min(1, (fraction * total - cumulative[segmentIndex - 1]!) / span));
    const x = a.x + (b.x - a.x) * t;
    const z = a.z + (b.z - a.z) * t;
    const frame = profileFrame(profile, x, z);
    let sideHits = 0;
    for (const side of [-1, 1] as const) {
      const seamX = x + frame.nx * side * 1.018;
      const seamZ = z + frame.nz * side * 1.018;
      const courtY = sampleCourtHeight(triangles, seamX, seamZ);
      if (courtY === null) continue;
      const footwayY = terrain.sampleHeight(seamX, seamZ) + NEW_CABELL_WALKWAY_SURFACE_LIFT;
      maxMm = Math.max(maxMm, Math.abs(courtY - footwayY) * 1000);
      probes += 1;
      sideHits += 1;
    }
    // The short north connector enters through the court perimeter, so one
    // lateral side can legitimately be outside the court near its upper end.
    // A seam probe is missing only when no court-owned side exists at all.
    if (sideHits === 0) missing.push(`${x.toFixed(3)},${z.toFixed(3)}`);
  }
  return { maxMm, probes, missing };
}

describe("New Cabell conformal court ownership", () => {
  it("meets measured footways flush, follows terrain support, and leaves no coplanar overlap", () => {
    const { materials, landmark } = buildNewCabell();
    const triangles = collectCourtTriangles(landmark);
    expect(triangles.length).toBeGreaterThan(180);

    let maxSupportErrorMm = 0;
    for (const triangle of triangles) {
      const probes = [
        [1 / 3, 1 / 3, 1 / 3],
        [0.5, 0.5, 0],
        [0, 0.5, 0.5],
        [0.5, 0, 0.5],
      ] as const;
      for (const [wa, wb, wc] of probes) {
        const cx = triangle.points[0][0] * wa + triangle.points[1][0] * wb + triangle.points[2][0] * wc;
        const cz = triangle.points[0][2] * wa + triangle.points[1][2] * wb + triangle.points[2][2] * wc;
        const cy = triangle.points[0][1] * wa + triangle.points[1][1] * wb + triangle.points[2][1] * wc;
        maxSupportErrorMm = Math.max(maxSupportErrorMm, Math.abs(cy - terrain.sampleHeight(cx, cz) - NEW_CABELL_COURT_SURFACE_LIFT) * 1000);
      }
    }
    expect(maxSupportErrorMm).toBeLessThanOrEqual(65);

    const north = seamMismatch(triangles, NEW_CABELL_NORTH_CONNECTOR_PROFILE, [0.08, 0.3, 0.5]);
    const curved = seamMismatch(triangles, NEW_CABELL_CURVED_WALKWAY_PROFILE, [0.08, 0.25, 0.45, 0.65, 0.85]);
    expect(north.missing).toEqual([]);
    expect(curved.missing).toEqual([]);
    expect(north.maxMm).toBeLessThanOrEqual(65);
    expect(curved.maxMm).toBeLessThanOrEqual(65);

    const footprints = newCabellMeasuredCourtFootprints();
    let overlapArea = 0;
    for (const triangle of triangles) {
      const before = planarArea(triangle.xz);
      if (before < 1e-8) continue;
      const pieces = polygonDifferenceByVerticalDecomposition(triangle.xz, [footprints.curvedWalkway, footprints.northConnector]);
      const after = pieces.reduce((sum, piece) => sum + planarArea(piece), 0);
      overlapArea += Math.max(0, before - after);
    }
    console.log("nc12-court-conformance", JSON.stringify({ triangles: triangles.length, maxSupportErrorMm, northConnectorMaxMismatchMm: north.maxMm, curvedWalkwayMaxMismatchMm: curved.maxMm, overlapAreaSquareMeters: overlapArea }));
    expect(overlapArea).toBeLessThanOrEqual(0.0005);
    materials.dispose();
  });
});
