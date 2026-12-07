import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials, type WorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import { createTerrainSampler, type TerrainSampler } from "../src/game/world/terrain-sampler";
import type { Vec2, WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const shannonBuilding = world.buildings.find((building) => building.landmarkId === "shannon-library")!;

function triangleCount(object: THREE.Object3D): number {
  let triangles = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      triangles += (child.geometry.index ? child.geometry.index.count : child.geometry.getAttribute("position").count) / 3;
    }
  });
  return Math.round(triangles);
}

function meshCount(object: THREE.Object3D): number {
  let count = 0;
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) count += 1;
  });
  return count;
}

function materialAreas(object: THREE.Object3D, materials: WorldMaterials): { brick: number; white: number; dark: number; glass: number } {
  const areas = { brick: 0, white: 0, dark: 0, glass: 0 };
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      a.fromBufferAttribute(positions, i);
      b.fromBufferAttribute(positions, i + 1);
      c.fromBufferAttribute(positions, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const area = ab.cross(ac).length() / 2;
      const r = (colors.getX(i) + colors.getX(i + 1) + colors.getX(i + 2)) / 3;
      const g = (colors.getY(i) + colors.getY(i + 1) + colors.getY(i + 2)) / 3;
      const bl = (colors.getZ(i) + colors.getZ(i + 1) + colors.getZ(i + 2)) / 3;
      if (child.material === materials.window) areas.glass += area;
      else if (r > g * 2.2 && g > bl * 1.2) areas.brick += area;
      else if (Math.min(r, g, bl) > 0.6 && Math.max(r, g, bl) - Math.min(r, g, bl) < 0.22) areas.white += area;
      else if (r + g + bl < 0.45) areas.dark += area;
    }
  });
  return areas;
}

function shannonFrame(): { ux: number; uz: number; vx: number; vz: number } {
  const ring = shannonBuilding.footprint;
  let bestLength = -1;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length <= bestLength) continue;
    bestLength = length;
    ux = dx / length;
    uz = dz / length;
  }
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  return { ux, uz, vx: uz, vz: -ux };
}

interface ShannonTriangleInfo {
  u: number;
  v: number;
  y: number;
  minY: number;
  maxY: number;
  nu: number;
  nv: number;
  ny: number;
  area: number;
  glass: boolean;
  brick: boolean;
  white: boolean;
  dark: boolean;
}

function triangleInfos(object: THREE.Object3D, materials: WorldMaterials): ShannonTriangleInfo[] {
  const frame = shannonFrame();
  const infos: ShannonTriangleInfo[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const normals = child.geometry.getAttribute("normal");
    const colors = child.geometry.getAttribute("color");
    for (let i = 0; i < positions.count; i += 3) {
      const ax = positions.getX(i);
      const ay = positions.getY(i);
      const az = positions.getZ(i);
      const bx = positions.getX(i + 1);
      const by = positions.getY(i + 1);
      const bz = positions.getZ(i + 1);
      const cx = positions.getX(i + 2);
      const cy = positions.getY(i + 2);
      const cz = positions.getZ(i + 2);
      const abx = bx - ax;
      const aby = by - ay;
      const abz = bz - az;
      const acx = cx - ax;
      const acy = cy - ay;
      const acz = cz - az;
      const crossX = aby * acz - abz * acy;
      const crossY = abz * acx - abx * acz;
      const crossZ = abx * acy - aby * acx;
      const x = (ax + bx + cx) / 3;
      const y = (ay + by + cy) / 3;
      const z = (az + bz + cz) / 3;
      const nx = (normals.getX(i) + normals.getX(i + 1) + normals.getX(i + 2)) / 3;
      const ny = (normals.getY(i) + normals.getY(i + 1) + normals.getY(i + 2)) / 3;
      const nz = (normals.getZ(i) + normals.getZ(i + 1) + normals.getZ(i + 2)) / 3;
      const r = (colors.getX(i) + colors.getX(i + 1) + colors.getX(i + 2)) / 3;
      const g = (colors.getY(i) + colors.getY(i + 1) + colors.getY(i + 2)) / 3;
      const bl = (colors.getZ(i) + colors.getZ(i + 1) + colors.getZ(i + 2)) / 3;
      infos.push({
        u: x * frame.ux + z * frame.uz,
        v: x * frame.vx + z * frame.vz,
        y,
        minY: Math.min(ay, by, cy),
        maxY: Math.max(ay, by, cy),
        nu: nx * frame.ux + nz * frame.uz,
        nv: nx * frame.vx + nz * frame.vz,
        ny,
        area: Math.hypot(crossX, crossY, crossZ) / 2,
        glass: child.material === materials.window,
        brick: r > g * 2.2 && g > bl * 1.2,
        white: Math.min(r, g, bl) > 0.6 && Math.max(r, g, bl) - Math.min(r, g, bl) < 0.22,
        dark: r + g + bl < 0.45,
      });
    }
  });
  return infos;
}

function footprintCenter(): Vec2 {
  let x = 0;
  let z = 0;
  for (const point of shannonBuilding.footprint) {
    x += point[0] / shannonBuilding.footprint.length;
    z += point[1] / shannonBuilding.footprint.length;
  }
  return [x, z];
}

function worldPointToLocalUv(point: Vec2): [number, number] {
  const frame = shannonFrame();
  const [cx, cz] = footprintCenter();
  const x = point[0] - cx;
  const z = point[1] - cz;
  return [x * frame.ux + z * frame.uz, x * frame.vx + z * frame.vz];
}

function uvBounds(points: readonly Vec2[]): { minU: number; maxU: number; minV: number; maxV: number } {
  const uvs = points.map(worldPointToLocalUv);
  return {
    minU: Math.min(...uvs.map(([u]) => u)),
    maxU: Math.max(...uvs.map(([u]) => u)),
    minV: Math.min(...uvs.map(([, v]) => v)),
    maxV: Math.max(...uvs.map(([, v]) => v)),
  };
}

function northSpec(): { centerU: number; u0: number; u1: number; v: number; width: number } {
  const points = shannonBuilding.footprint.map(worldPointToLocalUv);
  let bestLength = -1;
  let u0 = 0;
  let u1 = 0;
  let v = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (length <= bestLength) continue;
    bestLength = length;
    u0 = Math.min(a[0], b[0]);
    u1 = Math.max(a[0], b[0]);
    v = (a[1] + b[1]) / 2;
  }
  return { centerU: (u0 + u1) / 2, u0, u1, v, width: u1 - u0 };
}

function buildShannonOnly(materials: WorldMaterials): THREE.Object3D {
  const result = buildLandmarks(shannonOnlyWorld(), materials);
  const shannon = result.group.getObjectByName("landmark-shannon-library");
  expect(shannon).toBeTruthy();
  return shannon!;
}

function buildShannonOnlyOnMeasuredTerrain(materials: WorldMaterials): THREE.Object3D {
  const result = buildLandmarks(shannonOnlyWorld(), materials, createTerrainSampler(world.terrain));
  const shannon = result.group.getObjectByName("landmark-shannon-library");
  expect(shannon).toBeTruthy();
  return shannon!;
}

function clusterCount(values: readonly number[], tolerance: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  let count = 1;
  let previous = sorted[0]!;
  for (const value of sorted.slice(1)) {
    if (value - previous <= tolerance) continue;
    count += 1;
    previous = value;
  }
  return count;
}

function shannonOnlyWorld(): WorldSnapshot {
  const snapshot = emptyWorldSnapshot();
  const building = structuredClone(shannonBuilding);
  const landmark = world.landmarks.find((candidate) => candidate.id === "shannon-library")!;
  snapshot.buildings.push(building);
  snapshot.landmarks.push(structuredClone(landmark));
  return snapshot;
}

describe("Shannon Library landmark reconstruction", () => {
  it("uses brick courtyard massing with cream detail, pale glass, dark roofs, and a bounded triangle cost", () => {
    const materials = createWorldMaterials();
    const result = buildLandmarks(shannonOnlyWorld(), materials);
    const shannon = result.group.getObjectByName("landmark-shannon-library");
    expect(shannon).toBeTruthy();
    expect(result.consumedBuildingIds.has(shannonBuilding.id)).toBe(true);
    expect(meshCount(shannon!)).toBeLessThanOrEqual(2);

    const triangles = triangleCount(shannon!);
    expect(triangles).toBeGreaterThan(4500);
    expect(triangles).toBeLessThan(9200);

    const areas = materialAreas(shannon!, materials);
    expect(areas.brick).toBeGreaterThan(areas.white * 2);
    expect(areas.white).toBeGreaterThan(500);
    expect(areas.dark).toBeGreaterThan(1000);
    expect(areas.glass).toBeGreaterThan(350);

    expect(shannon!.userData.features).toMatchObject({
      courtyardHoles: 2,
      northArchedBays: 5,
      northEngagedPilasters: 6,
      northEntranceDoorPairs: 2,
      northEntrancePortals: 2,
      northStairRails: 3,
      northFlaredStairCheekRuns: 4,
      southDoorPairs: 3,
      southTerrainRegistered: true,
      southRetainingPlinths: 3,
      southEntranceStairSteps: 6,
      southEntablatureShadowGaps: 3,
      facadeReliefDepthMeters: 0.18,
      deepArchedWindowRevealBays: 11,
      sideProjectingPavilions: 4,
      sideEngagedOrders: 16,
      sideSevenBayColonnades: 2,
      sideLowerWindowRows: 3,
      sideParapetBalustrades: 4,
      roofMonitor: true,
      dome: false,
      pediment: false,
    });
    materials.dispose();
  });

  it("records public evidence for the side elevations and hillside plinth treatment", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const evidence = shannon.userData.evidence as {
      historicSideElevations: { url: string; note: string };
      hillsidePlinth: { url: string; note: string };
      northFrontage: { url: string; note: string };
    };

    expect(evidence.historicSideElevations.url).toBe("https://officearchitect.virginia.edu/sites/officearchitect/files/2020-12/AldermanHSF.pdf");
    expect(evidence.historicSideElevations.note).toContain("seven bays of engaged two-story columns");
    expect(evidence.historicSideElevations.note).toContain("brick jack arches");
    expect(evidence.historicSideElevations.note).toContain("parapet balustrades");
    expect(evidence.hillsidePlinth.url).toBe("https://www.traditionalbuilding.com/the-edgar-shannon-library-at-the-university-of-virginia-hbra-architects-inc");
    expect(evidence.hillsidePlinth.note).toContain("plinth levels emerging from the hillside");
    expect(evidence.northFrontage.url).toBe("https://library.virginia.edu/news/2024/depth-look-new-library");
    materials.dispose();
  });

  it("renders the surveyed seven-bay engaged order and two projecting pavilions on each side", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const bounds = uvBounds(shannonBuilding.footprint);
    const start = bounds.minV + 2.1;
    const end = 22.8;
    const projectionWidth = 4.7;
    const projectionCenters = [start + 4.4, end - 4.4];
    const inner0 = projectionCenters[0]! + projectionWidth / 2 + 0.45;
    const inner1 = projectionCenters[1]! - projectionWidth / 2 - 0.45;
    const bayStep = (inner1 - inner0) / 7;
    const columnAlongs = Array.from({ length: 8 }, (_, index) => inner0 + index * bayStep);

    for (const side of [-1, 1]) {
      const sideU = side < 0 ? bounds.minU : bounds.maxU;
      const sideFacing = triangles.filter((triangle) => (
        triangle.nu * side > 0.45
        && Math.abs(triangle.nu) > Math.abs(triangle.nv)
        && Math.abs(triangle.u - sideU) < 0.8
      ));

      for (const [centerY, height] of [[5.28, 1.72], [8.12, 1.34]] as const) {
        const rowGlass = sideFacing.filter((triangle) => (
          triangle.glass
          && triangle.v > start - 0.4
          && triangle.v < end + 0.4
          && Math.abs(triangle.y - centerY) < height * 0.48
        ));
        expect(clusterCount(rowGlass.map((triangle) => triangle.v), 0.7)).toBe(9);
      }

      for (const columnAlong of columnAlongs) {
        const shaft = sideFacing.filter((triangle) => (
          !triangle.glass
          && triangle.white
          && Math.abs(triangle.v - columnAlong) < 0.34
          && triangle.y > 3.9
          && triangle.y < 9.58
        ));
        expect(shaft.length).toBeGreaterThanOrEqual(2);
        expect(shaft.reduce((sum, triangle) => sum + triangle.area, 0)).toBeGreaterThan(1.2);
      }

      const dentils = sideFacing.filter((triangle) => (
        !triangle.glass
        && triangle.white
        && triangle.y > 10.22
        && triangle.y < 10.56
        && triangle.area < 0.12
      ));
      expect(dentils.length).toBeGreaterThanOrEqual(70);

      for (const projectionAlong of projectionCenters) {
        const proudBrick = triangles.filter((triangle) => (
          !triangle.glass
          && triangle.brick
          && triangle.nu * side > 0.45
          && Math.abs(triangle.nu) > Math.abs(triangle.nv)
          && Math.abs(triangle.v - projectionAlong) < projectionWidth / 2 + 0.2
          && triangle.y > 0.45
          && triangle.y < 9.55
        ));
        const maximumProjection = Math.max(...proudBrick.map((triangle) => (triangle.u - sideU) * side));
        expect(maximumProjection).toBeGreaterThan(0.2);

        const parapetBalustrade = sideFacing.filter((triangle) => (
          !triangle.glass
          && triangle.white
          && Math.abs(triangle.v - projectionAlong) < projectionWidth / 2 + 0.15
          && triangle.y > 11.55
          && triangle.y < 12.32
        ));
        expect(parapetBalustrade.length).toBeGreaterThanOrEqual(8);

        const panelBelow = sideFacing.filter((triangle) => (
          !triangle.glass
          && triangle.white
          && Math.abs(triangle.v - projectionAlong) < 0.82
          && Math.abs(triangle.y - 4.08) < 0.22
        ));
        expect(panelBelow.length).toBeGreaterThanOrEqual(4);

        const crossettes = sideFacing.filter((triangle) => (
          !triangle.glass
          && triangle.white
          && Math.abs(triangle.v - projectionAlong) < 0.82
          && (Math.abs(triangle.y - 7.664) < 0.06 || Math.abs(triangle.y - 8.576) < 0.06)
        ));
        expect(crossettes.length).toBeGreaterThanOrEqual(4);
      }
    }
    materials.dispose();
  });

  it("layers shadow liners inside the north monumental arched window jambs", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const north = northSpec();
    const liners = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.dark
      && triangle.nv > 0.72
      && triangle.y > 10.0
      && triangle.y < 15.35
      && triangle.v > north.v + 0.12
      && triangle.v < north.v + 0.155
      && triangle.area < 0.35
    ));
    expect(liners.length).toBeGreaterThanOrEqual(16);
    expect(clusterCount(liners.map((triangle) => triangle.u), 0.45)).toBeGreaterThanOrEqual(10);
    materials.dispose();
  });

  it("steps three punched lower-window rows into the measured hillside plinth with jack arches", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnlyOnMeasuredTerrain(materials);
    const triangles = triangleInfos(shannon, materials);
    const bounds = uvBounds(shannonBuilding.footprint);
    const start = bounds.minV + 2.1;
    const end = 22.8;
    const projectionWidth = 4.7;
    const projectionCenters = [start + 4.4, end - 4.4];
    const inner0 = projectionCenters[0]! + projectionWidth / 2 + 0.45;
    const inner1 = projectionCenters[1]! - projectionWidth / 2 - 0.45;
    const bayStep = (inner1 - inner0) / 7;
    const bayCenters = Array.from({ length: 7 }, (_, index) => inner0 + bayStep * (index + 0.5));

    for (const side of [-1, 1]) {
      const sideU = side < 0 ? bounds.minU : bounds.maxU;
      const sideFacing = triangles.filter((triangle) => (
        triangle.nu * side > 0.45
        && Math.abs(triangle.nu) > Math.abs(triangle.nv)
        && Math.abs(triangle.u - sideU) < 0.8
      ));

      for (const centerY of [-6.85, -3.9, -0.95]) {
        const rowGlass = sideFacing.filter((triangle) => (
          triangle.glass
          && triangle.v > start - 0.4
          && triangle.v < end + 0.4
          && Math.abs(triangle.y - centerY) < 0.52
        ));
        expect(clusterCount(rowGlass.map((triangle) => triangle.v), 0.68)).toBe(13);

        for (const bayCenter of bayCenters) {
          const jackArch = sideFacing.filter((triangle) => (
            !triangle.glass
            && triangle.brick
            && Math.abs(triangle.v - bayCenter) < 0.72
            && Math.abs(triangle.y - (centerY + 0.72)) < 0.13
          ));
          expect(jackArch.length).toBeGreaterThanOrEqual(2);
        }
      }

      for (const projectionAlong of projectionCenters) {
        const proudProjectionBrick = triangles.filter((triangle) => (
          !triangle.glass
          && triangle.brick
          && triangle.nu * side > 0.45
          && Math.abs(triangle.nu) > Math.abs(triangle.nv)
          && (triangle.u - sideU) * side > 0.12
          && triangle.maxY - triangle.minY > 4
          && Math.abs(triangle.v - projectionAlong) < projectionWidth / 2 + 0.2
        ));
        expect(Math.min(...proudProjectionBrick.map((triangle) => triangle.minY))).toBeLessThan(-6.5);
      }
    }
    materials.dispose();
  });

  // North frontage evidence: https://library.virginia.edu/news/2024/depth-look-new-library
  // (official photo/caption: second-floor north entrance, opposing doors, terrace, west portico) and
  // https://www.traditionalbuilding.com/the-edgar-shannon-library-at-the-university-of-virginia-hbra-architects-inc
  // (HBRA account: multistory arched windows, entry porticos flanking the central lobby, stepped terraces).
  it("compresses the north reading-room arcade and flanks it with two entry porticos", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const north = northSpec();
    const half = north.width / 2;
    const margin = Math.min(half * 0.42, Math.max(6.8, north.width * 0.2));
    const colonnadeStart = -half + margin;
    const colonnadeStep = (half * 2 - margin * 2) / 5;
    const centralHalf = half - margin;

    const archGlass = triangles.filter((triangle) => (
      triangle.glass
      && triangle.nv > 0.45
      && Math.abs(triangle.u - north.centerU) < centralHalf
      && triangle.v > north.v - 0.1
      && triangle.v < north.v + 0.7
      && triangle.y > 9.7
      && triangle.y < 16.5
    ));
    const archMinU = Math.min(...archGlass.map((triangle) => triangle.u));
    const archMaxU = Math.max(...archGlass.map((triangle) => triangle.u));
    expect(archMaxU - archMinU).toBeGreaterThan(north.width * 0.45);
    expect(archMaxU - archMinU).toBeLessThan(north.width * 0.65);
    const sideFieldGlassArea = triangles
      .filter((triangle) => (
        triangle.glass
        && triangle.nv > 0.45
        && Math.abs(triangle.u - north.centerU) > centralHalf + 1.2
        && triangle.v > north.v - 0.1
        && triangle.v < north.v + 0.7
        && triangle.y > 9.7
        && triangle.y < 16.5
      ))
      .reduce((sum, triangle) => sum + triangle.area, 0);
    expect(sideFieldGlassArea).toBeLessThan(8);

    for (const centerY of [2.42, 5.62]) {
      const rowGlass = triangles.filter((triangle) => (
        triangle.glass
        && triangle.nv > 0.45
        && triangle.v > north.v - 0.05
        && triangle.v < north.v + 0.35
        && Math.abs(triangle.u - north.centerU) < centralHalf
        && Math.abs(triangle.y - centerY) < 0.8
      ));
      expect(rowGlass.length).toBeGreaterThanOrEqual(10);
    }

    const portalOffset = Math.min(half - 3.05, centralHalf + 1.75);
    for (const side of [-1, 1]) {
      const portalU = north.centerU + side * portalOffset;
      const near = triangles.filter((triangle) => (
        Math.abs(triangle.u - portalU) < 1.55
        && triangle.v > north.v - 0.05
        && triangle.v < north.v + 0.82
        && triangle.y > 0.6
        && triangle.y < 4.2
      ));
      expect(near.filter((triangle) => triangle.glass && triangle.nv > 0.45).length).toBeGreaterThanOrEqual(6);
      expect(near.filter((triangle) => !triangle.glass && triangle.white).length).toBeGreaterThanOrEqual(18);
      expect(near.filter((triangle) => !triangle.glass && triangle.dark).length).toBeGreaterThanOrEqual(4);
      expect(near.filter((triangle) => !triangle.glass && triangle.white && triangle.v > north.v + 0.25).length).toBeGreaterThanOrEqual(8);
    }

    const centerBronze = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.dark
      && Math.abs(triangle.u - north.centerU) < 1.5
      && triangle.v > north.v - 0.05
      && triangle.v < north.v + 0.82
      && triangle.y > 0.6
      && triangle.y < 4.2
    ));
    expect(centerBronze).toHaveLength(0);

    const signU = north.centerU - portalOffset;
    const signTriangles = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.dark
      && Math.abs(triangle.u - signU) < 1.25
      && triangle.v > north.v + 0.45
      && triangle.y > 3.5
      && triangle.y < 3.9
    ));
    expect(signTriangles.length).toBeGreaterThan(80);

    for (let columnIndex = 0; columnIndex < 6; columnIndex += 1) {
      const columnU = north.centerU + colonnadeStart + columnIndex * colonnadeStep;
      const nearbyWhite = triangles.filter((triangle) => (
        !triangle.glass
        && triangle.white
        && Math.abs(triangle.u - columnU) < 0.55
        && triangle.v > north.v - 0.2
        && triangle.v < north.v + 1.2
      ));
      const upperPilasterTriangles = nearbyWhite.filter((triangle) => triangle.y > 9.6 && triangle.y < 16.6);
      const lowPilasterTriangles = nearbyWhite.filter((triangle) => triangle.y > 0.9 && triangle.y < 8.8);
      expect(upperPilasterTriangles.length).toBeGreaterThanOrEqual(20);
      expect(lowPilasterTriangles.length).toBeLessThan(upperPilasterTriangles.length * 0.55);
    }

    const sideWindowAlong = half - 3.05;
    for (const side of [-1, 1]) {
      const stripU = north.centerU + side * (sideWindowAlong + 0.35);
      const stripGlass = triangles.filter((triangle) => (
        triangle.glass
        && triangle.nv > 0.45
        && Math.abs(triangle.u - stripU) < 0.55
        && triangle.y > 10
        && triangle.y < 15.9
      ));
      expect(stripGlass.length).toBeGreaterThanOrEqual(2);
    }
    materials.dispose();
  });

  it("uses a narrow central north stair with walking-scale rails and tread lines", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const north = northSpec();
    const stairWidth = Math.min(9.4, north.width * 0.24);

    const treadSurface = triangles.filter((triangle) => (
      triangle.ny > 0.65
      && triangle.v > north.v + 3.2
      && triangle.v < north.v + 9.3
      && triangle.y < 1.3
    ));
    const minU = Math.min(...treadSurface.map((triangle) => triangle.u));
    const maxU = Math.max(...treadSurface.map((triangle) => triangle.u));
    expect(maxU - minU).toBeGreaterThan(north.width * 0.18);
    expect(maxU - minU).toBeLessThan(north.width * 0.34);
    expect(treadSurface.length).toBeGreaterThan(16);

    const treadLines = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.white
      && triangle.nv > 0.45
      && triangle.v > north.v + 3.1
      && triangle.v < north.v + 9.0
      && triangle.y < 1.05
    ));
    expect(treadLines.length).toBeGreaterThanOrEqual(12);
    expect(new Set(treadLines.map((triangle) => Math.round((triangle.v - north.v) * 10))).size).toBeGreaterThanOrEqual(7);

    const railOffsets = [
      -stairWidth / 2 + 0.32,
      0,
      stairWidth / 2 - 0.32,
    ];
    for (const railOffset of railOffsets) {
      const railU = north.centerU + railOffset;
      const railTriangles = triangles.filter((triangle) => (
        !triangle.glass
        && triangle.dark
        && Math.abs(triangle.u - railU) < 0.65
        && triangle.v > north.v + 2.5
        && triangle.v < north.v + 9
        && triangle.y > -0.2
        && triangle.y < 2.4
      ));
      expect(railTriangles.length).toBeGreaterThanOrEqual(20);
    }

    // The documented University Avenue cheek walls flare as they descend:
    // their pale copings must remain outside the stair treads and reach a wider
    // lateral stance near the sidewalk instead of forming two parallel blocks.
    const cheekCopings = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.white
      && triangle.ny > 0.65
      && Math.abs(triangle.u - north.centerU) > stairWidth / 2
      && triangle.v > north.v + 2.2
      && triangle.v < north.v + 9.0
      && triangle.y < 1.4
    ));
    expect(cheekCopings.length).toBeGreaterThanOrEqual(4);
    const outerCopings = cheekCopings.filter((triangle) => triangle.v > north.v + 7.2);
    expect(outerCopings.length).toBeGreaterThanOrEqual(2);
    expect(Math.max(...outerCopings.map((triangle) => Math.abs(triangle.u - north.centerU))))
      .toBeGreaterThan(stairWidth / 2 + 0.85);
    materials.dispose();
  });

  it("articulates the upper addition on both side elevations and its south roofline face", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const upperSide = (sign: number) => triangles.filter((triangle) => (
      triangle.glass
      && triangle.y > 11.8
      && triangle.v > 24
      && triangle.nu * sign > 0.55
      && Math.abs(triangle.nu) > Math.abs(triangle.nv)
    ));
    const lowerSide = (sign: number) => triangles.filter((triangle) => (
      triangle.glass
      && triangle.y > 1
      && triangle.y < 10
      && triangle.v > 28
      && triangle.nu * sign > 0.55
      && Math.abs(triangle.nu) > Math.abs(triangle.nv)
    ));
    const rearUpper = triangles.filter((triangle) => (
      triangle.glass
      && triangle.y > 12
      && triangle.v > 20
      && triangle.nv < -0.55
      && Math.abs(triangle.nv) > Math.abs(triangle.nu)
    ));
    const upperTrimArea = triangles
      .filter((triangle) => !triangle.glass && triangle.white && triangle.y > 11.8 && triangle.v > 24)
      .reduce((sum, triangle) => sum + triangle.area, 0);
    const northWingEndGlass = (sign: number) => triangles.filter((triangle) => (
      triangle.glass
      && triangle.y > 1
      && triangle.y < 10
      && triangle.v > 23.5
      && triangle.v < 29.5
      && triangle.u * sign > 18
      && triangle.nv > 0.55
      && Math.abs(triangle.nv) > Math.abs(triangle.nu)
    ));

    expect(northWingEndGlass(1).length).toBeGreaterThan(8);
    expect(northWingEndGlass(-1).length).toBeGreaterThan(8);
    expect(upperSide(1).length).toBeGreaterThan(30);
    expect(upperSide(-1).length).toBeGreaterThan(30);
    expect(lowerSide(1).length).toBeGreaterThan(16);
    expect(lowerSide(-1).length).toBeGreaterThan(16);
    expect(rearUpper.length).toBeGreaterThan(10);
    expect(upperTrimArea).toBeGreaterThan(40);
    materials.dispose();
  });

  it("turns both courtyard lightwells into punched brick interiors with ground-floor doors", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const holes = shannonBuilding.holes ?? [];
    expect(holes).toHaveLength(2);

    for (const hole of holes) {
      const bounds = uvBounds(hole);
      const inside = triangles.filter((triangle) => (
        triangle.u > bounds.minU - 0.45
        && triangle.u < bounds.maxU + 0.45
        && triangle.v > bounds.minV - 0.45
        && triangle.v < bounds.maxV + 0.45
        && triangle.y > 0.2
        && triangle.y < 11.5
      ));
      const glassTriangles = inside.filter((triangle) => triangle.glass);
      const lowGlassTriangles = glassTriangles.filter((triangle) => triangle.y < 3.1);
      const whiteTrimArea = inside
        .filter((triangle) => !triangle.glass && triangle.white)
        .reduce((sum, triangle) => sum + triangle.area, 0);

      expect(glassTriangles.length).toBeGreaterThan(30);
      expect(lowGlassTriangles.length).toBeGreaterThanOrEqual(4);
      expect(whiteTrimArea).toBeGreaterThan(20);
    }
    materials.dispose();
  });

  it("keeps measurable glass articulation on all four walking-scale elevations", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const glassArea = (orientation: "north" | "south" | "east" | "west") => triangles
      .filter((triangle) => {
        if (!triangle.glass) return false;
        if (orientation === "north") return triangle.nv > 0.45 && Math.abs(triangle.nv) > Math.abs(triangle.nu);
        if (orientation === "south") return triangle.nv < -0.45 && Math.abs(triangle.nv) > Math.abs(triangle.nu);
        if (orientation === "east") return triangle.nu > 0.45 && Math.abs(triangle.nu) > Math.abs(triangle.nv);
        return triangle.nu < -0.45 && Math.abs(triangle.nu) > Math.abs(triangle.nv);
      })
      .reduce((sum, triangle) => sum + triangle.area, 0);

    expect(glassArea("north")).toBeGreaterThan(200);
    expect(glassArea("south")).toBeGreaterThan(150);
    expect(glassArea("east")).toBeGreaterThan(125);
    expect(glassArea("west")).toBeGreaterThan(125);
    materials.dispose();
  });

  it("registers the south entrance, sills, stairs, and retaining plinth against the measured uphill grade", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnlyOnMeasuredTerrain(materials);
    const triangles = triangleInfos(shannon, materials);
    const bounds = uvBounds(shannonBuilding.footprint);
    const south = (shannon.userData.terrainFit as {
      northStepBottom: number;
      south: {
        centerGradeY: number;
        centerToeGradeY: number;
        leftEndGradeY: number;
        rightEndGradeY: number;
        centerFloorY: number;
        leftEndSillY: number;
        rightEndSillY: number;
        stepOuterY: number;
        plinthBottomY: number;
        sampleCount: number;
      };
    }).south;
    const northStepBottom = (shannon.userData.terrainFit as { northStepBottom: number }).northStepBottom;

    expect(south.sampleCount).toBe(20);
    expect(south.centerGradeY).toBeGreaterThan(4);
    expect(south.centerToeGradeY).toBeGreaterThan(south.centerGradeY + 1);
    expect(south.leftEndGradeY).toBeGreaterThan(south.centerGradeY);
    expect(south.rightEndGradeY).toBeGreaterThan(south.centerGradeY);
    expect(south.centerFloorY).toBeGreaterThanOrEqual(south.centerToeGradeY);
    expect(south.centerFloorY).toBeLessThan(south.centerToeGradeY + 0.35);
    expect(south.centerFloorY).toBeGreaterThan(south.centerGradeY + 1.5);
    expect(south.stepOuterY).toBeLessThanOrEqual(south.centerFloorY);
    expect(south.leftEndSillY).toBeGreaterThanOrEqual(south.leftEndGradeY + 0.15);
    expect(south.leftEndSillY).toBeLessThan(south.leftEndGradeY + 0.5);
    expect(south.rightEndSillY).toBeGreaterThanOrEqual(south.rightEndGradeY + 0.15);
    expect(south.rightEndSillY).toBeLessThan(south.rightEndGradeY + 0.5);
    expect(northStepBottom).toBeGreaterThan(-0.8);
    expect(northStepBottom).toBeLessThan(0.2);

    const centerV = bounds.minV + 3.05;
    const doorGlass = triangles.filter((triangle) => (
      triangle.glass
      && triangle.nv < -0.45
      && Math.abs(triangle.nv) > Math.abs(triangle.nu)
      && triangle.v > centerV - 0.65
      && triangle.v < centerV + 0.15
      && Math.abs(triangle.u - 1.2) < 7.2
      && triangle.y > south.centerFloorY + 0.1
      && triangle.y < south.centerFloorY + 2.45
    ));
    expect(doorGlass.length).toBeGreaterThanOrEqual(12);
    expect(Math.min(...doorGlass.map((triangle) => triangle.minY))).toBeGreaterThan(south.centerFloorY - 0.02);

    const stepTreads = triangles.filter((triangle) => (
      triangle.ny > 0.65
      && Math.abs(triangle.u - 1.2) < 11.6
      && triangle.v > centerV - 4.35
      && triangle.v < centerV - 0.25
      && triangle.y > south.centerFloorY - 0.25
      && triangle.y < south.stepOuterY + 0.25
    ));
    expect(stepTreads.length).toBeGreaterThanOrEqual(12);
    expect(Math.max(...stepTreads.map((triangle) => triangle.maxY))).toBeGreaterThan(south.stepOuterY - 0.12);
    expect(Math.min(...stepTreads.map((triangle) => triangle.maxY))).toBeLessThan(south.centerFloorY + 0.05);

    const plinthFrontV = centerV - 0.465;
    const centerPlinth = triangles.filter((triangle) => (
      !triangle.glass
      && triangle.brick
      && triangle.nv < -0.45
      && Math.abs(triangle.nv) > Math.abs(triangle.nu)
      && Math.abs(triangle.v - plinthFrontV) < 0.08
      && Math.abs(triangle.u - 1.2) < 15.6
    ));
    expect(Math.min(...centerPlinth.map((triangle) => triangle.minY))).toBeLessThan(south.plinthBottomY + 0.2);
    expect(Math.max(...centerPlinth.map((triangle) => triangle.maxY))).toBeGreaterThan(south.centerFloorY - 0.12);

    const endWidth = 12.2;
    for (const side of [-1, 1]) {
      const endU = side < 0 ? bounds.minU + endWidth / 2 + 0.25 : bounds.maxU - endWidth / 2 - 0.25;
      const sillY = side < 0 ? south.leftEndSillY : south.rightEndSillY;
      const endGlass = triangles.filter((triangle) => (
        triangle.glass
        && triangle.nv < -0.45
        && Math.abs(triangle.nv) > Math.abs(triangle.nu)
        && Math.abs(triangle.u - endU) < 5.6
        && triangle.v > bounds.minV - 0.25
        && triangle.v < bounds.minV + 0.35
        && triangle.y > sillY - 0.2
        && triangle.y < 9.25
      ));
      expect(endGlass.length).toBeGreaterThanOrEqual(6);
      expect(Math.min(...endGlass.map((triangle) => triangle.minY))).toBeGreaterThan(sillY - 0.02);
    }
    materials.dispose();
  });

  it("projects deep south arch jambs and dark entablature shadow gaps beyond the glass plane", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnlyOnMeasuredTerrain(materials);
    const triangles = triangleInfos(shannon, materials);
    const bounds = uvBounds(shannonBuilding.footprint);
    const south = (shannon.userData.terrainFit as { south: { centerFloorY: number } }).south;
    const centerV = bounds.minV + 3.05;

    for (const archAlong of [-11, -6.6, -2.2, 2.2, 6.6, 11]) {
      const archU = 1.2 + archAlong;
      const glassVs = triangles
        .filter((triangle) => (
          triangle.glass
          && triangle.nv < -0.45
          && Math.abs(triangle.nv) > Math.abs(triangle.nu)
          && Math.abs(triangle.u - archU) < 1.05
          && triangle.y > south.centerFloorY
          && triangle.y < 9.3
        ))
        .map((triangle) => triangle.v);
      expect(glassVs.length).toBeGreaterThan(0);
      const glassOutermostV = Math.min(...glassVs);
      for (const side of [-1, 1]) {
        const jambU = archU + side * 1.385;
        const jambFronts = triangles.filter((triangle) => (
          !triangle.glass
          && triangle.white
          && triangle.nv < -0.45
          && Math.abs(triangle.nv) > Math.abs(triangle.nu)
          && Math.abs(triangle.u - jambU) < 0.2
          && triangle.y > south.centerFloorY - 0.2
          && triangle.y < 9.2
        ));
        expect(jambFronts.length).toBeGreaterThanOrEqual(2);
        expect(Math.min(...jambFronts.map((triangle) => triangle.v))).toBeLessThan(glassOutermostV - 0.12);
      }
    }

    for (const section of [
      { u: 1.2, v: centerV },
      { u: bounds.minU + 6.35, v: bounds.minV },
      { u: bounds.maxU - 6.35, v: bounds.minV },
    ]) {
      const shadowGap = triangles.filter((triangle) => (
        !triangle.glass
        && triangle.dark
        && triangle.nv < -0.45
        && Math.abs(triangle.nv) > Math.abs(triangle.nu)
        && Math.abs(triangle.u - section.u) < 5.8
        && triangle.v > section.v - 0.35
        && triangle.v < section.v + 0.15
        && triangle.y > 9.39
        && triangle.y < 9.61
      ));
      expect(shadowGap.length).toBeGreaterThanOrEqual(2);
    }
    materials.dispose();
  });

  it("keeps brick dominant and cream bounded on each walking-scale elevation", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const triangles = triangleInfos(shannon, materials);
    const facing = (triangle: ShannonTriangleInfo, orientation: "north" | "south" | "east" | "west") => {
      if (orientation === "north") return triangle.nv > 0.45 && Math.abs(triangle.nv) > Math.abs(triangle.nu);
      if (orientation === "south") return triangle.nv < -0.45 && Math.abs(triangle.nv) > Math.abs(triangle.nu);
      if (orientation === "east") return triangle.nu > 0.45 && Math.abs(triangle.nu) > Math.abs(triangle.nv);
      return triangle.nu < -0.45 && Math.abs(triangle.nu) > Math.abs(triangle.nv);
    };

    for (const orientation of ["north", "south", "east", "west"] as const) {
      const areas = { brick: 0, white: 0, dark: 0, glass: 0 };
      for (const triangle of triangles.filter((candidate) => facing(candidate, orientation))) {
        if (triangle.glass) areas.glass += triangle.area;
        else if (triangle.brick) areas.brick += triangle.area;
        else if (triangle.white) areas.white += triangle.area;
        else if (triangle.dark) areas.dark += triangle.area;
      }
      expect(areas.brick).toBeGreaterThan(areas.white);
      expect(areas.brick).toBeGreaterThan(areas.dark);
      expect(areas.brick).toBeGreaterThan(areas.glass);
      expect(areas.white / Math.max(1, areas.brick + areas.white + areas.dark + areas.glass)).toBeLessThan(0.42);
    }
    materials.dispose();
  });

  it("keeps the University Avenue mass taller than the lower Grounds facade", () => {
    const materials = createWorldMaterials();
    const shannon = buildShannonOnly(materials);
    const frame = shannonFrame();
    let northMax = -Infinity;
    let southMax = -Infinity;
    let northUpperGlassVertices = 0;
    let southEntranceGlassVertices = 0;
    shannon.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const positions = child.geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i += 1) {
        const x = positions.getX(i);
        const y = positions.getY(i);
        const z = positions.getZ(i);
        const v = x * frame.vx + z * frame.vz;
        if (v > 30) northMax = Math.max(northMax, y);
        if (v < -20) southMax = Math.max(southMax, y);
        if (child.material === materials.window && v > 30 && y > 8) northUpperGlassVertices += 1;
        if (child.material === materials.window && v < -24 && y < 3.2) southEntranceGlassVertices += 1;
      }
    });
    expect(northMax).toBeGreaterThan(19);
    expect(southMax).toBeLessThan(14.2);
    expect(northMax - southMax).toBeGreaterThan(4);
    expect(northUpperGlassVertices).toBeGreaterThan(50);
    expect(southEntranceGlassVertices).toBeGreaterThan(18);
    materials.dispose();
  });

  it("sits on the measured terrain pad while foundations extend below it", () => {
    const sampler: TerrainSampler = {
      terrain: undefined,
      hasTerrain: true,
      sampleHeight: () => 7,
      cellSizeAt: () => 10,
    };
    const materials = createWorldMaterials();
    const result = buildLandmarks(shannonOnlyWorld(), materials, sampler);
    const shannon = result.group.getObjectByName("landmark-shannon-library")!;
    const [centerX, centerZ] = footprintCenter();
    expect(shannon.position.x).toBeCloseTo(centerX, 5);
    expect(shannon.position.z).toBeCloseTo(centerZ, 5);
    expect(shannon.position.y).toBeCloseTo(7, 5);

    const bounds = new THREE.Box3();
    shannon.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.geometry.computeBoundingBox();
      bounds.union(child.geometry.boundingBox!);
    });
    expect(bounds.min.y).toBeLessThanOrEqual(-1.55);
    expect(bounds.max.y).toBeGreaterThan(20);
    materials.dispose();
  });
});
