import * as crypto from "node:crypto";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { buildCommercePublicRealm } from "../src/game/world/landmarks/commerce-public-realm";
import { createSink } from "../src/game/render/merge";
import { collectMeasuredStairRuns } from "../src/game/world/steps";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const EXACT_BASE_TOTAL_TRIANGLES = 14_179;
const EXACT_BASE_SOLID_TRIANGLES = 13_285;
const EXACT_BASE_SOLID_VERTICES = EXACT_BASE_SOLID_TRIANGLES * 3;
const EXACT_BASE_SOLID_POSITION_SHA256 = "c1427eba9778169c1533fc3956936adfba41d77683685f94b851032498fd953d";
const EXACT_BASE_SOLID_COLOR_SHA256 = "c361aa64bb3c357fbc47c866e713826915848956f70d172ebebfb0dcc687a26d";
const EXACT_BASE_GLAZING_POSITION_SHA256 = "5ea7e216219a98e677ead49c89b35ad06b523d76d794ee6b93fe9d0fcbb1d1f2";
const EXACT_BASE_GLAZING_COLOR_SHA256 = "809aa0b97da25d228cee4c60c0454e17d8eb1aeb757adfcc7f8c80dfaec8e6af";
const RAIL_IDS = ["w341343968", "w341343974", "w339366938"] as const;

function buildCommerceScan() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  if (!landmark) throw new Error("missing landmark-commerce-precinct");
  return {
    landmark,
    materials,
    dispose: () => {
      result.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
}

function meshCost(object: THREE.Object3D): { meshes: number; triangles: number } {
  let meshes = 0;
  let triangles = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshes += 1;
    triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
  });
  return { meshes, triangles: Math.round(triangles) };
}

function hashAttributePrefix(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, vertices: number): string {
  const array = attribute.array as ArrayLike<number> & { buffer: ArrayBuffer; byteOffset: number };
  return crypto.createHash("sha256")
    .update(Buffer.from(array.buffer, array.byteOffset, vertices * 3 * 4))
    .digest("hex");
}

function hashWholeAttribute(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): string {
  const array = attribute.array as ArrayLike<number> & { buffer: ArrayBuffer; byteOffset: number; byteLength: number };
  return crypto.createHash("sha256")
    .update(Buffer.from(array.buffer, array.byteOffset, array.byteLength))
    .digest("hex");
}

interface RailTriangleScan {
  centroid: [number, number, number];
  red: number;
  green: number;
  blue: number;
}

function scanSolidRailTriangles(landmark: THREE.Object3D, materials: ReturnType<typeof createWorldMaterials>): RailTriangleScan[] {
  const scans: RailTriangleScan[] = [];
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.material === materials.window) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let index = 0; index + 2 < positions.count; index += 3) {
      const red = (colors.getX(index) + colors.getX(index + 1) + colors.getX(index + 2)) / 3;
      const green = (colors.getY(index) + colors.getY(index + 1) + colors.getY(index + 2)) / 3;
      const blue = (colors.getZ(index) + colors.getZ(index + 1) + colors.getZ(index + 2)) / 3;
      if (red < 0.007 && green < 0.009 && blue < 0.011 && blue > red) {
        scans.push({
          centroid: [
            (positions.getX(index) + positions.getX(index + 1) + positions.getX(index + 2)) / 3,
            (positions.getY(index) + positions.getY(index + 1) + positions.getY(index + 2)) / 3,
            (positions.getZ(index) + positions.getZ(index + 1) + positions.getZ(index + 2)) / 3,
          ],
          red,
          green,
          blue,
        });
      }
    }
  });
  return scans;
}

interface SolidTrianglePlaneScan {
  rail: boolean;
  nx: number;
  ny: number;
  nz: number;
  planeOffset: number;
  px: number;
  py: number;
  pz: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function scanSolidTrianglePlanes(landmark: THREE.Object3D, materials: ReturnType<typeof createWorldMaterials>): SolidTrianglePlaneScan[] {
  const scans: SolidTrianglePlaneScan[] = [];
  landmark.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.material === materials.window) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let index = 0; index + 2 < positions.count; index += 3) {
      const ax = positions.getX(index);
      const ay = positions.getY(index);
      const az = positions.getZ(index);
      const bx = positions.getX(index + 1);
      const by = positions.getY(index + 1);
      const bz = positions.getZ(index + 1);
      const cx = positions.getX(index + 2);
      const cy = positions.getY(index + 2);
      const cz = positions.getZ(index + 2);
      const ux = bx - ax;
      const uy = by - ay;
      const uz = bz - az;
      const vx = cx - ax;
      const vy = cy - ay;
      const vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const normalLength = Math.hypot(nx, ny, nz);
      if (normalLength < 1e-9) continue;
      nx /= normalLength;
      ny /= normalLength;
      nz /= normalLength;
      const red = (colors.getX(index) + colors.getX(index + 1) + colors.getX(index + 2)) / 3;
      const green = (colors.getY(index) + colors.getY(index + 1) + colors.getY(index + 2)) / 3;
      const blue = (colors.getZ(index) + colors.getZ(index + 1) + colors.getZ(index + 2)) / 3;
      scans.push({
        rail: red < 0.007 && green < 0.009 && blue < 0.011 && blue > red,
        nx,
        ny,
        nz,
        planeOffset: nx * ax + ny * ay + nz * az,
        px: ax,
        py: ay,
        pz: az,
        minX: Math.min(ax, bx, cx),
        maxX: Math.max(ax, bx, cx),
        minZ: Math.min(az, bz, cz),
        maxZ: Math.max(az, bz, cz),
      });
    }
  });
  return scans;
}

function nearestCenterlineLateral(points: readonly Vec2[], x: number, z: number): { lateral: number; distance: number } | null {
  let best: { lateral: number; distance: number } | null = null;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length2 = dx * dx + dz * dz;
    if (length2 < 1e-9) continue;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2));
    const px = a[0] + dx * t;
    const pz = a[1] + dz * t;
    const length = Math.sqrt(length2);
    const tx = dx / length;
    const tz = dz / length;
    const lateral = (x - px) * tz + (z - pz) * -tx;
    const distance = Math.hypot(x - px, z - pz);
    if (!best || distance < best.distance) best = { lateral, distance };
  }
  return best;
}

describe("Commerce measured stair black metal rails", () => {
  it("keys rail pieces to all three measured stair profiles with exact per-run cost and no omissions", () => {
    const terrain = createTerrainSampler(world.terrain);
    const cobb = world.buildings.find((building) => building.id === "w1290085119");
    const shumway = world.buildings.find((building) => building.id === "w1290085120");
    const stats = buildCommercePublicRealm(world, createSink(), createSink(), terrain, cobb, shumway);
    const scans = stats.measuredStairRails;
    console.log("commerce-rail-scan", JSON.stringify({
      totalRailTriangles: stats.measuredStairRailTriangles,
      rails: scans,
    }));

    expect(scans.map((scan) => scan.lineId)).toEqual([...RAIL_IDS]);
    expect(stats.measuredStairRailTriangles).toBe(1_196);
    expect(scans.every((scan) => scan.omissionReason === null)).toBe(true);
    expect(scans.every((scan) => scan.sideCount === 2)).toBe(true);
    expect(scans.map((scan) => scan.triangles)).toEqual([360, 624, 212]);
    expect(scans.map((scan) => scan.verticalCueCount)).toEqual([66, 114, 38]);
    for (const scan of scans) {
      expect(scan.stairLengthMeters).toBeGreaterThan(8);
      expect(scan.railLengthMeters).toBeCloseTo(scan.stairLengthMeters * 2, 2);
      expect(scan.railSegments).toBeGreaterThanOrEqual(10);
      expect(scan.postCueCount).toBeGreaterThan(0);
      expect(scan.balusterCueCount).toBeGreaterThan(scan.postCueCount);
      expect(scan.maximumCapProfileDeviationMeters).toBeLessThanOrEqual(0.005);
      expect(scan.minimumCapMountClearanceMeters).toBeGreaterThanOrEqual(0.008);
      expect(scan.minimumMasonryFaceSeparationMeters).toBeGreaterThanOrEqual(0.07);
    }
  }, 120000);

  it("keeps the two-mesh renderer shape, exact lane cost delta, and byte-identical non-target Commerce geometry", () => {
    const { landmark, materials, dispose } = buildCommerceScan();
    try {
      const cost = meshCost(landmark);
      const railTriangles = scanSolidRailTriangles(landmark, materials).length;
      console.log("commerce-rail-cost-scan", JSON.stringify({
        baselineTriangles: EXACT_BASE_TOTAL_TRIANGLES,
        triangles: cost.triangles,
        delta: cost.triangles - EXACT_BASE_TOTAL_TRIANGLES,
        meshes: cost.meshes,
        railTriangles,
      }));
      expect(cost.meshes).toBe(2);
      expect(cost.triangles).toBe(15_375);
      expect(cost.triangles - EXACT_BASE_TOTAL_TRIANGLES).toBe(1_196);
      expect(cost.triangles - EXACT_BASE_TOTAL_TRIANGLES).toBeLessThanOrEqual(1_200);
      expect(cost.triangles).toBeLessThanOrEqual(16_050);
      expect(railTriangles).toBe(1_196);

      let solid: THREE.Mesh | null = null;
      let glazing: THREE.Mesh | null = null;
      landmark.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        if (child.material === materials.window) glazing = child;
        else solid = child;
      });
      expect(solid).toBeTruthy();
      expect(glazing).toBeTruthy();
      const solidMesh = solid as unknown as THREE.Mesh;
      const glazingMesh = glazing as unknown as THREE.Mesh;
      expect(hashAttributePrefix(solidMesh.geometry.getAttribute("position") as THREE.BufferAttribute, EXACT_BASE_SOLID_VERTICES)).toBe(EXACT_BASE_SOLID_POSITION_SHA256);
      expect(hashAttributePrefix(solidMesh.geometry.getAttribute("color") as THREE.BufferAttribute, EXACT_BASE_SOLID_VERTICES)).toBe(EXACT_BASE_SOLID_COLOR_SHA256);
      expect(hashWholeAttribute(glazingMesh.geometry.getAttribute("position") as THREE.BufferAttribute)).toBe(EXACT_BASE_GLAZING_POSITION_SHA256);
      expect(hashWholeAttribute(glazingMesh.geometry.getAttribute("color") as THREE.BufferAttribute)).toBe(EXACT_BASE_GLAZING_COLOR_SHA256);
    } finally {
      dispose();
    }
  }, 120000);

  it("has zero coplanar overlapping rail/non-rail triangle planes for z-fighting control", () => {
    const { landmark, materials, dispose } = buildCommerceScan();
    try {
      const triangles = scanSolidTrianglePlanes(landmark, materials);
      const rails = triangles.filter((triangle) => triangle.rail);
      const nonRails = triangles.filter((triangle) => !triangle.rail);
      const overlaps: string[] = [];
      for (const rail of rails) {
        for (const nonRail of nonRails) {
          const normalAlignment = Math.abs(rail.nx * nonRail.nx + rail.ny * nonRail.ny + rail.nz * nonRail.nz);
          if (normalAlignment < 0.999) continue;
          const planeDistance = Math.abs(nonRail.nx * rail.px + nonRail.ny * rail.py + nonRail.nz * rail.pz - nonRail.planeOffset);
          if (planeDistance > 0.0005) continue;
          const overlapX = Math.min(rail.maxX, nonRail.maxX) - Math.max(rail.minX, nonRail.minX);
          const overlapZ = Math.min(rail.maxZ, nonRail.maxZ) - Math.max(rail.minZ, nonRail.minZ);
          if (Math.max(overlapX, overlapZ) > 0.01 && Math.min(overlapX, overlapZ) > -0.002) {
            overlaps.push(`distance=${planeDistance.toFixed(5)} overlap=${overlapX.toFixed(3)}x${overlapZ.toFixed(3)}`);
          }
        }
      }
      console.log("commerce-rail-coplanar-scan", JSON.stringify({
        railTriangles: rails.length,
        nonRailTriangles: nonRails.length,
        coplanarOverlaps: overlaps.length,
      }));
      expect(overlaps, overlaps.slice(0, 8).join(";")).toHaveLength(0);
    } finally {
      dispose();
    }
  }, 120000);

  it("keeps rail vertical construction outside tread ownership and preserves baseline collision/support centerlines", () => {
    const { landmark, materials, dispose } = buildCommerceScan();
    const terrain = createTerrainSampler(world.terrain);
    const measured = collectMeasuredStairRuns(world, terrain).byLineId;
    try {
      const railTriangles = scanSolidRailTriangles(landmark, materials);
      const clearanceFailures: string[] = [];
      for (const scan of railTriangles) {
        let best: { lateral: number; distance: number } | null = null;
        for (const id of RAIL_IDS) {
          const run = measured.get(id)!;
          const candidate = nearestCenterlineLateral(run.centerline, scan.centroid[0], scan.centroid[2]);
          if (candidate && (!best || candidate.distance < best.distance)) best = candidate;
        }
        if (!best || Math.abs(best.lateral) < 1.29) {
          clearanceFailures.push(`${scan.centroid[0].toFixed(2)},${scan.centroid[2].toFixed(2)} lateral=${best?.lateral.toFixed(3) ?? "none"}`);
        }
      }
      expect(clearanceFailures, clearanceFailures.slice(0, 8).join(";")).toHaveLength(0);

      const collision = createCollisionSystem(world);
      const expectedTreadHeights: Record<string, Array<[number, number, number]>> = {
        w341343968: [
          [-32.60178571428572, 368.74642857142857, -16.945232142857137],
          [-30.637500000000003, 363.675, -16.462553571428536],
          [-28.673214285714288, 358.60357142857146, -15.979874999999936],
          [-27.298214285714288, 355.05357142857144, -15.641999999999914],
        ],
        w341343974: [
          [-14.304039512369396, 346.07701772533375, -15.429512195121951],
          [-23.42092512116539, 342.3772144135897, -12.872195121951222],
          [-32.46743975577399, 338.50826475853694, -10.314878048780493],
          [-38.49844951217972, 335.9289649885018, -8.610000000000005],
        ],
        w339366938: [
          [-35.911764705882355, 386.25, -19.17029411764706],
          [-36.14705882352941, 381.25, -17.543235294117647],
          [-36.28823529411765, 378.25, -16.567],
        ],
      };
      for (const [id, probes] of Object.entries(expectedTreadHeights)) {
        for (const [x, z, expected] of probes) {
          const hit = collision.raycastDown(x, z, 80);
          expect(hit, `${id} support missing at ${x},${z}`).not.toBeNull();
          expect(hit!, `${id} support regression at ${x},${z}`).toBeCloseTo(expected, 9);
        }
      }
      for (const [x, z, expected] of [
        [-8, 342, -15.450000000000001],
        [2, 343, -13.934999999999999],
        [14, 340.5, -13.955635905266874],
        [25, 344, -13.898],
        [31, 357, -13.898],
        [34, 359, -13.898],
      ] as const) {
        const hit = collision.raycastDown(x, z, 80);
        expect(hit).not.toBeNull();
        expect(hit!).toBeCloseTo(expected, 9);
        expect(collision.resolveCapsule(x, z, 0.32, hit! + 0.03, hit! + 1.75)).toHaveLength(0);
      }
      collision.dispose();
    } finally {
      dispose();
    }
  }, 120000);
});
