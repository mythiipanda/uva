import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildLandmarks } from "../src/game/world/landmarks";
import { facadeEdges, nearestEdge, longestEdge, type FacadeEdge } from "../src/game/world/landmarks/fabric";
import { ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS } from "../src/game/world/landmarks/alderman-road";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
const IDS = ALDERMAN_ROAD_NEW_DORM_BUILDING_IDS;

let cached: ReturnType<typeof buildFixture> | undefined;
function buildFixture() {
  const materials = createWorldMaterials();
  const terrain = createTerrainSampler(world.terrain);
  const result = buildLandmarks(world, materials, terrain);
  const alderman = result.group.getObjectByName("landmark-alderman-road-new-dorms")!;
  return { materials, terrain, result, alderman };
}
function fixture() {
  cached ??= buildFixture();
  return cached;
}

interface TriangleVerts {
  points: Array<[number, number, number]>;
  normal: [number, number, number];
  cx: number;
  cy: number;
  cz: number;
}

function triangles(mesh: THREE.Mesh): TriangleVerts[] {
  const geometry = mesh.geometry;
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const indices = geometry.index;
  const out: TriangleVerts[] = [];
  const triangleCount = (indices ? indices.count : positions.count) / 3;
  for (let triangle = 0; triangle < triangleCount; triangle += 1) {
    const points: Array<[number, number, number]> = [];
    const normal: [number, number, number] = [0, 0, 0];
    for (let corner = 0; corner < 3; corner += 1) {
      const vertexIndex = indices ? indices.getX(triangle * 3 + corner) : triangle * 3 + corner;
      points.push([positions.getX(vertexIndex), positions.getY(vertexIndex), positions.getZ(vertexIndex)]);
      normal[0] += normals.getX(vertexIndex) / 3;
      normal[1] += normals.getY(vertexIndex) / 3;
      normal[2] += normals.getZ(vertexIndex) / 3;
    }
    out.push({
      points,
      normal,
      cx: (points[0]![0] + points[1]![0] + points[2]![0]) / 3,
      cy: (points[0]![1] + points[1]![1] + points[2]![1]) / 3,
      cz: (points[0]![2] + points[1]![2] + points[2]![2]) / 3,
    });
  }
  return out;
}

function mergedSolidAndGlass(object: THREE.Object3D): { solidMesh: THREE.Mesh; glassMesh: THREE.Mesh } {
  const meshes = object.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh)
    .sort((a, b) => b.geometry.getAttribute("position").count - a.geometry.getAttribute("position").count);
  if (meshes.length !== 2) throw new Error(`expected exactly two merged Alderman meshes, got ${meshes.length}`);
  return { solidMesh: meshes[0]!, glassMesh: meshes[1]! };
}

function measuredEdges() {
  return IDS.flatMap((id) => {
    const building = world.buildings.find((candidate) => candidate.id === id)!;
    return facadeEdges(building.footprint).map((edge) => ({ id, edge, building }));
  });
}

function distanceAlongAndOffset(edge: FacadeEdge, x: number, z: number) {
  return {
    along: (x - edge.x) * edge.tx + (z - edge.z) * edge.tz,
    offset: (x - edge.x) * edge.nx + (z - edge.z) * edge.nz,
  };
}

describe("Alderman Road measured-footprint consumption", () => {
  it("consumes all nine measured dorm IDs exactly once through the shared landmark registration", () => {
    const { result, alderman } = fixture();
    for (const id of IDS) expect(result.consumedBuildingIds.has(id), id).toBe(true);
    expect(IDS.every((id) => result.consumedBuildingIds.has(id))).toBe(true);
    expect(alderman.userData.features.detailedBuildingIds.split(",").sort()).toEqual([...IDS].sort());
    expect(alderman.userData.features.consumesBuildingFootprint).toBe(true);
    expect(alderman.userData.features.ordinaryFallbackVisibilityMaskPanels).toBe(0);
    expect(alderman.userData.features.fallbackConsumptionRequiresSharedRegistration).toBeUndefined();
    expect(alderman.children.filter((child) => child instanceof THREE.Mesh)).toHaveLength(2);
  });

  it("places exterior wall and recessed glazing geometry on the measured non-rectangular footprint edges", () => {
    const { alderman } = fixture();
    const { solidMesh, glassMesh } = mergedSolidAndGlass(alderman);
    const solid = triangles(solidMesh);
    const glazing = triangles(glassMesh);
    const edges = measuredEdges();

    const uncovered: string[] = [];
    for (const { id, edge } of edges) {
      if (edge.length < 1.5) continue;
      const covering = solid.filter((triangle) => {
        if (Math.abs(triangle.normal[1]) > 0.2) return false;
        const alignment = triangle.normal[0] * edge.nx + triangle.normal[2] * edge.nz;
        if (alignment < 0.86) return false;
        const local = distanceAlongAndOffset(edge, triangle.cx, triangle.cz);
        return Math.abs(local.offset) < 0.012 && Math.abs(local.along) < edge.length / 2 + 0.05;
      });
      if (covering.length === 0) uncovered.push(`${id}:${edge.index}`);
    }
    expect(uncovered).toEqual([]);

    let recessedGlass = 0;
    for (const triangle of glazing) {
      if (Math.abs(triangle.normal[1]) > 0.2) continue;
      let best: { edge: FacadeEdge; along: number; offset: number; distance: number } | undefined;
      for (const { edge } of edges) {
        const local = distanceAlongAndOffset(edge, triangle.cx, triangle.cz);
        const distance = Math.abs(local.offset);
        if (Math.abs(local.along) < edge.length / 2 + 0.2 && (!best || distance < best.distance)) {
          best = { edge, along: local.along, offset: local.offset, distance };
        }
      }
      if (best && best.offset < -0.085 && best.offset > -0.2) recessedGlass += 1;
    }
    expect(recessedGlass).toBeGreaterThan(500);

    const perpendicularRevealTriangles = solid.filter((triangle) => {
      if (Math.abs(triangle.normal[1]) > 0.2) return false;
      for (const { edge } of edges) {
        const local = distanceAlongAndOffset(edge, triangle.cx, triangle.cz);
        const normalAlignment = Math.abs(triangle.normal[0] * edge.nx + triangle.normal[2] * edge.nz);
        if (Math.abs(local.along) < edge.length / 2 + 0.25 && local.offset < 0.03 && local.offset > -0.24 && normalAlignment < 0.35) return true;
      }
      return false;
    });
    expect(perpendicularRevealTriangles.length).toBeGreaterThan(220);
    expect(alderman.userData.features.measuredFootprintPrimaryMassing).toBe(true);
    expect(alderman.userData.features.measuredFootprintEdgeCount).toBe(134);
    expect(alderman.userData.features.gibbonsHeightMeters).toBe(12.9);
  });

  it("uses Woody's measured R5 scalar wallplate rather than the packed 16.5 m envelope", () => {
    const { alderman, terrain } = fixture();
    const { solidMesh } = mergedSolidAndGlass(alderman);
    const building = world.buildings.find((candidate) => candidate.id === "w44528364")!;
    const pad = measureTerrainPad(terrain, building.footprint);
    const expectedWallplateY = pad.base + 11.2;
    const positions = solidMesh.geometry.getAttribute("position");
    let wallplateVertices = 0;
    for (let index = 0; index < positions.count; index += 1) {
      const x = positions.getX(index);
      const y = positions.getY(index);
      const z = positions.getZ(index);
      if (Math.abs(y - expectedWallplateY) > 0.035) continue;
      if (facadeEdges(building.footprint).some((edge) => {
        const local = distanceAlongAndOffset(edge, x, z);
        return Math.abs(local.offset) < 0.04 && Math.abs(local.along) < edge.length / 2 + 0.04;
      })) wallplateVertices += 1;
    }
    expect(wallplateVertices).toBeGreaterThan(0);
    expect(building.height).toBeCloseTo(16.5, 5);
  });

  it("has no positive-area coplanar duplicate facade quads within 20 mm on measured footprint edges", () => {
    const { alderman } = fixture();
    const { solidMesh } = mergedSolidAndGlass(alderman);
    const tris = triangles(solidMesh);
    interface QuadInterval {
      key: string;
      offset: number;
      along0: number;
      along1: number;
      y0: number;
      y1: number;
    }
    const intervals: QuadInterval[] = [];
    for (let pair = 0; pair + 1 < tris.length; pair += 2) {
      const points = [...tris[pair]!.points, ...tris[pair + 1]!.points];
      const unique: Array<[number, number, number]> = [];
      for (const point of points) {
        if (!unique.some((candidate) => Math.hypot(candidate[0] - point[0], candidate[1] - point[1], candidate[2] - point[2]) < 1e-4)) unique.push(point);
      }
      if (unique.length !== 4) continue;
      const normal = tris[pair]!.normal;
      if (Math.abs(normal[1]) > 0.18) continue;
      const cx = unique.reduce((sum, p) => sum + p[0], 0) / unique.length;
      const cz = unique.reduce((sum, p) => sum + p[2], 0) / unique.length;
      for (const { id, edge } of measuredEdges()) {
        const alignment = normal[0] * edge.nx + normal[2] * edge.nz;
        if (alignment < 0.92) continue;
        const center = distanceAlongAndOffset(edge, cx, cz);
        if (Math.abs(center.offset) >= 0.02 || Math.abs(center.along) > edge.length / 2 + 0.03) continue;
        const locals = unique.map((p) => distanceAlongAndOffset(edge, p[0], p[2]).along);
        const ys = unique.map((p) => p[1]);
        intervals.push({
          key: `${id}:${edge.index}`,
          offset: center.offset,
          along0: Math.min(...locals),
          along1: Math.max(...locals),
          y0: Math.min(...ys),
          y1: Math.max(...ys),
        });
        break;
      }
    }
    const duplicates: string[] = [];
    for (let a = 0; a < intervals.length; a += 1) {
      for (let b = a + 1; b < intervals.length; b += 1) {
        const first = intervals[a]!;
        const second = intervals[b]!;
        if (first.key !== second.key || Math.abs(first.offset - second.offset) >= 0.02) continue;
        const alongOverlap = Math.min(first.along1, second.along1) - Math.max(first.along0, second.along0);
        const yOverlap = Math.min(first.y1, second.y1) - Math.max(first.y0, second.y0);
        if (alongOverlap > 0.02 && yOverlap > 0.02) duplicates.push(`${first.key}:${a}/${b}`);
      }
    }
    expect(duplicates).toEqual([]);
  });

  it("carries entry steps, canopies, and stair-tower bases continuously through deterministic terrain samples", () => {
    const { alderman, terrain } = fixture();
    const { solidMesh } = mergedSolidAndGlass(alderman);
    const solid = triangles(solidMesh);
    const failures: string[] = [];
    for (const id of IDS) {
      const building = world.buildings.find((candidate) => candidate.id === id)!;
      const edges = facadeEdges(building.footprint);
      const entrancePoint = world.points.find((point) => point.kind === "entrance" && edges.some((edge) => {
        const local = distanceAlongAndOffset(edge, point.position[0], point.position[1]);
        return Math.abs(local.along) < edge.length / 2 + 2 && Math.abs(local.offset) < 8;
      }));
      const eligible = edges.filter((edge) => edge.length >= 8);
      const edge = entrancePoint
        ? nearestEdge(eligible.length > 0 ? eligible : edges, entrancePoint.position[0], entrancePoint.position[1])!
        : longestEdge(edges)!;
      const along = entrancePoint
        ? (entrancePoint.position[0] - edge.x) * edge.tx + (entrancePoint.position[1] - edge.z) * edge.tz
        : 0;
      for (const outward of [0.35, 0.95]) {
        const x = edge.x + edge.tx * along + edge.nx * outward;
        const z = edge.z + edge.tz * along + edge.nz * outward;
        const grade = terrain.sampleHeight(x, z);
        const supported = solid.some((triangle) => {
          const xs = triangle.points.map((p) => p[0]);
          const ys = triangle.points.map((p) => p[1]);
          const zs = triangle.points.map((p) => p[2]);
          const inXY = x >= Math.min(...xs) - 0.08 && x <= Math.max(...xs) + 0.08 && z >= Math.min(...zs) - 0.08 && z <= Math.max(...zs) + 0.08;
          return inXY && Math.min(...ys) <= grade + 0.05 && Math.max(...ys) >= grade - 0.05;
        });
        if (!supported) failures.push(`${id}@${outward}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps all fixed residential proof player positions collision-free on unchanged collision data", () => {
    const collision = createCollisionSystem(world);
    const terrain = createTerrainSampler(world.terrain);
    const positions = [
      [-1086, 199],
      [-1094, 197],
      [-682, 62],
      [-620, 5],
      [-67.5, 582],
      [-96.5, 701],
      [-101, 700],
      [-93.5, 671],
    ] as const;
    for (const [x, z] of positions) {
      const groundY = terrain.sampleHeight(x, z);
      expect(collision.resolveCircle(x, z, 0.62, groundY), `${x},${z} circle`).toEqual([]);
      expect(collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95), `${x},${z} capsule`).toEqual([]);
      const supportY = collision.raycastDown(x, z, 80);
      expect(supportY).not.toBeNull();
      expect(Math.abs(supportY! - groundY), `${x},${z} settle drift`).toBeLessThanOrEqual(0.03);
    }
  });
});
