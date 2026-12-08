import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import { createWorldMaterials } from "../src/game/render/materials";
import { colorRGB, createSink } from "../src/game/render/merge";
import { ROAD } from "../src/game/materials/palette";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  isRuppelDriveCommercePedestrianPrecinct,
  isRuppelDrivePedestrianPrecinctGeometry,
  PAVER_SURFACE,
  pushRoadSurfaceConstructionTo,
  roadSurfaceColor,
  usesConstructedRoadSurface,
} from "../src/game/world/hardscape";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  COMMERCE_ACCESSIBLE_ROUTE_CHAIN,
  COMMERCE_PUBLIC_REALM_ENTRANCE_ANCHORS,
  COMMERCE_PUBLIC_REALM_SURFACE_PROBES,
  commerceAccessibleRouteLengthMeters,
} from "../src/game/world/landmarks/commerce-public-realm";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

type TestTriangle = [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

function buildCommerceLandmark(): { landmark: THREE.Object3D; dispose: () => void } {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const landmark = result.group.getObjectByName("landmark-commerce-precinct");
  if (!landmark) throw new Error("missing landmark-commerce-precinct");
  return {
    landmark,
    dispose: () => {
      result.group.traverse((object) => {
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      });
      materials.dispose();
    },
  };
}

function meshTriangles(object: THREE.Object3D): TestTriangle[] {
  const triangles: TestTriangle[] = [];
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const position = child.geometry.getAttribute("position");
    for (let index = 0; index + 2 < position.count; index += 3) {
      triangles.push([
        [position.getX(index), position.getY(index), position.getZ(index)],
        [position.getX(index + 1), position.getY(index + 1), position.getZ(index + 1)],
        [position.getX(index + 2), position.getY(index + 2), position.getZ(index + 2)],
      ]);
    }
  });
  return triangles;
}

function barycentric(triangle: TestTriangle, x: number, z: number): [number, number, number] | null {
  const [a, b, c] = triangle;
  const denominator = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(denominator) < 1e-10) return null;
  const wa = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / denominator;
  const wb = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / denominator;
  const wc = 1 - wa - wb;
  return wa >= -1e-7 && wb >= -1e-7 && wc >= -1e-7 ? [wa, wb, wc] : null;
}

function upward(triangle: TestTriangle): boolean {
  const [a, b, c] = triangle;
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  return uz * vx - ux * vz > 0;
}

function planeY(triangle: TestTriangle, weights: readonly [number, number, number]): number {
  return weights[0] * triangle[0][1] + weights[1] * triangle[1][1] + weights[2] * triangle[2][1];
}

function colorsMatch(actual: readonly [number, number, number], hex: number): boolean {
  const expected = colorRGB(hex);
  return actual.every((channel, index) => Math.abs(channel - expected[index]!) < 0.002);
}

describe("Ruppel Drive Commerce pedestrian precinct replacement", () => {
  it("retains the measured way but replaces the asphalt carriageway read with jointed unit paving", () => {
    const line = world.lines.find((candidate) => candidate.id === "w19779353");
    expect(line).toBeTruthy();
    expect(line!.width).toBe(7);
    expect(line!.circulation).toMatchObject({ feature: "road", surface: "asphalt" });
    expect(isRuppelDriveCommercePedestrianPrecinct(line!)).toBe(true);
    expect(isRuppelDrivePedestrianPrecinctGeometry(line!.points, line!.width, line!.circulation?.surface)).toBe(true);
    expect(usesConstructedRoadSurface(line!)).toBe(true);
    expect(roadSurfaceColor(line!)).toBe(PAVER_SURFACE);

    const sink = createSink();
    const count = pushRoadSurfaceConstructionTo(line!.points, line!.width, "asphalt", 0.093, roadSurfaceColor(line!), () => sink);
    expect(count).toBeGreaterThan(8);
    expect(sink.triangleCount).toBeGreaterThan(16);
    const asphalt = colorRGB(ROAD);
    for (let index = 0; index < sink.colors.length; index += 3) {
      const color = [sink.colors[index]!, sink.colors[index + 1]!, sink.colors[index + 2]!] as const;
      expect(Math.abs(color[0] - asphalt[0]) + Math.abs(color[1] - asphalt[1]) + Math.abs(color[2] - asphalt[2])).toBeGreaterThan(0.01);
    }
  });

  it("emits no asphalt-colored road ribbon for the way in the production terrain builder", () => {
    const line = world.lines.find((candidate) => candidate.id === "w19779353")!;
    const isolated = emptyWorldSnapshot();
    isolated.bounds = { ...world.bounds };
    isolated.terrain = structuredClone(world.terrain!);
    isolated.lines.push(structuredClone(line));

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const sampler = createTerrainSampler(isolated.terrain);
    buildTerrain(isolated, chunks, materials, sampler, { groundDetail: false });
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });

    let paverTriangles = 0;
    let asphaltTriangles = 0;
    built.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh) || !object.name.endsWith("-solid")) return;
      const position = object.geometry.getAttribute("position");
      const color = object.geometry.getAttribute("color");
      for (let index = 0; index + 2 < position.count; index += 3) {
        const cx = (position.getX(index) + position.getX(index + 1) + position.getX(index + 2)) / 3;
        const cz = (position.getZ(index) + position.getZ(index + 1) + position.getZ(index + 2)) / 3;
        const zOnLine = 399.3 - (8.8 / 3.3) * (cx + 24);
        if (cx < -27 || cx > -17 || Math.abs(cz - zOnLine) > 4.2) continue;
        const rgb = [color.getX(index), color.getY(index), color.getZ(index)] as const;
        if (colorsMatch(rgb, PAVER_SURFACE)) paverTriangles += 1;
        if (colorsMatch(rgb, ROAD)) asphaltTriangles += 1;
      }
    });
    expect(paverTriangles).toBeGreaterThan(0);
    expect(asphaltTriangles).toBe(0);

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    materials.dispose();
  });
});

describe("Commerce public realm terraces, court, route, and evidence", () => {
  it("keeps a collision-free step-free probe chain toward Rouss and Robertson", () => {
    const terrain = createTerrainSampler(world.terrain);
    const collision = createCollisionSystem(world);
    expect(COMMERCE_ACCESSIBLE_ROUTE_CHAIN.length).toBe(10);
    expect(commerceAccessibleRouteLengthMeters()).toBeGreaterThan(50);
    for (const [x, z] of COMMERCE_ACCESSIBLE_ROUTE_CHAIN) {
      const ground = terrain.sampleHeight(x, z);
      expect(collision.resolveCircle(x, z, 0.45, ground), `${x},${z} circle`).toEqual([]);
      expect(collision.resolveCapsule(x, z, 0.45, ground + 0.03, ground + 1.9), `${x},${z} capsule`).toEqual([]);
    }
    collision.dispose();
  });

  it("records at least two terrace levels, two planted rooms, thresholds, and honest inference metadata", () => {
    const { landmark, dispose } = buildCommerceLandmark();
    expect(landmark.userData.features).toMatchObject({
      commercePublicRealm: true,
      ruppelDrivePedestrianPrecinctWayId: "w19779353",
      accessibleRouteUsesMeasuredStairs: false,
      shumwayCourtyardTwoStoryAtriumEdges: 4,
      cobbShumwayCourtyardThresholds: 2,
    });
    expect(landmark.userData.features.commerceTerraceLevelCount).toBeGreaterThanOrEqual(2);
    expect(landmark.userData.features.commerceGardenRoomCount).toBeGreaterThanOrEqual(2);
    expect(landmark.userData.features.cobbShumwaySharedCourtyardPaverCells).toBeGreaterThanOrEqual(150);
    expect(landmark.userData.features.commerceTerraceEdgeSegments).toBeGreaterThanOrEqual(20);
    expect(landmark.userData.features.accessibleRouteElevationDropMeters).toBeGreaterThan(1.2);
    expect(landmark.userData.features.publicRealmDimensionalEvidence).toContain("inferred");
    expect(landmark.userData.features.publicRealmDimensionalEvidence).toContain("OSM");
    expect(landmark.userData.features.publicRealmDimensionalEvidence).toContain("USGS");
    expect(landmark.userData.evidenceSources.some((url: string) => url.includes("openstreetmap.org/way/19779353"))).toBe(true);
    expect(landmark.userData.evidenceSources.some((url: string) => url.includes("usgs.gov"))).toBe(true);
    dispose();
  });

  it("preserves retained Commerce entrance anchor coordinates within 0.05 m XY", () => {
    const expected = {
      rouss: [-76.9, 300.8],
      robertson: [1.4, 313.6],
      cobb: [45.3, 328.8],
      shumway: [28.4, 386.9],
    } as const;
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      const actual = COMMERCE_PUBLIC_REALM_ENTRANCE_ANCHORS[key];
      expect(Math.hypot(actual[0] - expected[key][0], actual[1] - expected[key][1]), key).toBeLessThanOrEqual(0.05);
    }
  });

  it("keeps walkway and courtyard surfaces in close terrain contact at deterministic probes", () => {
    const terrain = createTerrainSampler(world.terrain);
    const { landmark, dispose } = buildCommerceLandmark();
    const triangles = meshTriangles(landmark).filter(upward);
    for (const probe of COMMERCE_PUBLIC_REALM_SURFACE_PROBES) {
      const clearances: number[] = [];
      for (const triangle of triangles) {
        const weights = barycentric(triangle, probe.x, probe.z);
        if (!weights) continue;
        const clearance = planeY(triangle, weights) - terrain.sampleHeight(probe.x, probe.z);
        if (clearance >= -0.02 && clearance <= 0.5) clearances.push(clearance);
      }
      expect(clearances.length, probe.id).toBeGreaterThan(0);
      const surfaceClearance = Math.max(...clearances);
      expect(surfaceClearance, `${probe.id} minimum contact`).toBeGreaterThanOrEqual(0.025);
      expect(surfaceClearance, `${probe.id} maximum floating`).toBeLessThanOrEqual(probe.maximumClearance);
    }
    dispose();
  });

  it("contains no large dark coplanar fragment inside the accessible walkway surface", () => {
    const { landmark, dispose } = buildCommerceLandmark();
    const distanceToChain = (x: number, z: number): number => {
      let best = Infinity;
      for (let index = 0; index < COMMERCE_ACCESSIBLE_ROUTE_CHAIN.length - 1; index += 1) {
        const a = COMMERCE_ACCESSIBLE_ROUTE_CHAIN[index]!;
        const b = COMMERCE_ACCESSIBLE_ROUTE_CHAIN[index + 1]!;
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const lengthSq = dx * dx + dz * dz;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSq));
        best = Math.min(best, Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t)));
      }
      return best;
    };
    const largeDarkInteriorTriangles: string[] = [];
    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      const color = child.geometry.getAttribute("color");
      for (let index = 0; index + 2 < position.count; index += 3) {
        let cx = 0;
        let cz = 0;
        let red = 0;
        let green = 0;
        let blue = 0;
        const points: [number, number, number][] = [];
        for (let vertex = 0; vertex < 3; vertex += 1) {
          const pi = index + vertex;
          const x = position.getX(pi);
          const y = position.getY(pi);
          const z = position.getZ(pi);
          points.push([x, y, z]);
          cx += x / 3;
          cz += z / 3;
          red += color.getX(pi) / 3;
          green += color.getY(pi) / 3;
          blue += color.getZ(pi) / 3;
        }
        if (cx < -8 || cx > 32 || cz < 340 || cz > 360 || distanceToChain(cx, cz) > 1.05) continue;
        const [a, b, c] = points;
        const abx = b![0] - a![0];
        const aby = b![1] - a![1];
        const abz = b![2] - a![2];
        const acx = c![0] - a![0];
        const acy = c![1] - a![1];
        const acz = c![2] - a![2];
        const area = Math.hypot(aby * acz - abz * acy, abz * acx - abx * acz, abx * acy - aby * acx) / 2;
        const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
        if (area > 0.01 && luminance < 0.09) largeDarkInteriorTriangles.push(`${cx.toFixed(2)},${cz.toFixed(2)} area=${area.toFixed(3)}`);
      }
    });
    expect(largeDarkInteriorTriangles).toEqual([]);
    dispose();
  });

  it("does not emit the green triangular terrain-exposure wedges beside the measured stairs", () => {
    const { landmark, dispose } = buildCommerceLandmark();
    const greenWedgeTriangles: string[] = [];
    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      const color = child.geometry.getAttribute("color");
      for (let index = 0; index + 2 < position.count; index += 3) {
        let cx = 0;
        let cz = 0;
        let red = 0;
        let green = 0;
        let blue = 0;
        for (let vertex = 0; vertex < 3; vertex += 1) {
          const pi = index + vertex;
          cx += position.getX(pi) / 3;
          cz += position.getZ(pi) / 3;
          red += color.getX(pi) / 3;
          green += color.getY(pi) / 3;
          blue += color.getZ(pi) / 3;
        }
        if (cx > -16 && cx < -4 && cz > 346 && cz < 356 && green > red * 1.35 && green > blue * 1.2) {
          greenWedgeTriangles.push(`${cx.toFixed(2)},${cz.toFixed(2)}`);
        }
      }
    });
    expect(greenWedgeTriangles).toEqual([]);
    dispose();
  });
});
