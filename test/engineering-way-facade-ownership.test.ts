import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ensureCCW, simplifyRing } from "../src/game/world/geo";
import { resolveBuildingHeight } from "../src/game/world/massing";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import {
  facadeOpeningOwnershipRectanglesOverlap,
  planFacadeOpenings,
  type FacadeOpeningPlan,
} from "../src/game/world/architecture-details";
import {
  applyEngineeringWayFacadeOwnership,
  ENGINEERING_WAY_FACADE_OWNERSHIP,
  engineeringWayClusterOwnerSpecForPart,
  engineeringWayEntrancePlacement,
  engineeringWayOwnershipSpecFor,
  type EngineeringWayFacadeOwnershipSpec,
} from "../src/game/world/engineering-way-facade-ownership";
import {
  isMaePartUnionNestedPart,
  MAE_PARENT_MEASURED_FOOTPRINT,
  MAE_PART_UNION_CLUSTER,
  maeOuterShellWallTopAbsoluteY,
  maeParentProductionRing,
} from "../src/game/world/mae-part-union";

const world = worldJson as unknown as WorldSnapshot;
const frontage = createFrontageIndex(world);
const terrain = createTerrainSampler(world.terrain);

function building(id: string): WorldBuilding {
  const result = world.buildings.find((candidate) => candidate.id === id);
  if (!result) throw new Error(`missing ${id}`);
  return result;
}

function productionRing(building: WorldBuilding): [number, number][] {
  const ring = ensureCCW(building.footprint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    maxX = Math.max(maxX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxZ = Math.max(maxZ, point[1]);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  return simplifyRing(ring, Math.min(0.5, Math.max(0.15, halfWidth * 0.04))) as [number, number][];
}

function edgeFramesForTest(ring: readonly [number, number][]): Array<{ index: number; length: number }> {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    return { index, length: Math.hypot(b[0] - a[0], b[1] - a[1]) };
  });
}

function productionOwnershipPlan(spec: EngineeringWayFacadeOwnershipSpec): { building: WorldBuilding; ring: [number, number][]; height: number; plan: FacadeOpeningPlan } {
  const source = building(spec.buildingId);
  const ring = productionRing(source);
  const height = resolveBuildingHeight(source);
  const architectureBuilding = { ...source, height };
  const frontEdgeIndex = frontage.chooseEdgeIndex(ring);
  const entrance = frontEdgeIndex === undefined ? undefined : frontage.chooseEntranceAnchor(ring, frontEdgeIndex);
  const basePlan = planFacadeOpenings(architectureBuilding, ring, height, {
    ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
    ...(entrance === undefined ? {} : { entranceAlongMeters: entrance.centeredAlongMeters }),
  });
  const plan = applyEngineeringWayFacadeOwnership(architectureBuilding, ring, height, basePlan, terrain);
  if (!plan) throw new Error(`ownership plan did not activate for ${spec.buildingId}`);
  return { building: architectureBuilding, ring, height, plan };
}

function overlap(aAlong: number, aWidth: number, aY0: number, aY1: number, bAlong: number, bWidth: number, bY0: number, bY1: number): boolean {
  return Math.abs(aAlong - bAlong) < (aWidth + bWidth) / 2 - 1e-5
    && Math.abs((aY0 + aY1) / 2 - (bY0 + bY1) / 2) < ((aY1 - aY0) + (bY1 - bY0)) / 2 - 1e-5;
}

interface EmittedBuildingGeometry {
  triangleCount: number;
  windowTriangleCount: number;
  verticalTriangles: THREE.Triangle[];
  minimumY: number;
  maximumY: number;
  horizontalPlaneYs: number[];
}

function emittedBuildingGeometry(id: string): EmittedBuildingGeometry {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, building(id), frontage, terrain);
  const solid = chunks.snapshotSinks().find((snapshot) => snapshot.slot === "solid")?.sink;
  const windowSink = chunks.snapshotSinks().find((snapshot) => snapshot.slot === "window")?.sink;
  if (!solid) throw new Error(`${id} emitted no solid sink`);
  const verticalTriangles: THREE.Triangle[] = [];
  const horizontalPlaneYs = new Set<number>();
  let minimumY = Infinity;
  let maximumY = -Infinity;
  for (let index = 0; index < solid.triangleCount; index += 1) {
    const vertex = (corner: number) => {
      const offset = (index * 3 + corner) * 3;
      const point = new THREE.Vector3(solid.positions[offset]!, solid.positions[offset + 1]!, solid.positions[offset + 2]!);
      minimumY = Math.min(minimumY, point.y);
      maximumY = Math.max(maximumY, point.y);
      return point;
    };
    const a = vertex(0);
    const b = vertex(1);
    const c = vertex(2);
    const normalOffset = (index * 3) * 3;
    const normalY = solid.normals[normalOffset + 1] ?? 0;
    if (Math.abs(normalY) < 1e-5) verticalTriangles.push(new THREE.Triangle(a, b, c));
    if (Math.abs(normalY) > 0.9 && Math.abs(a.y - b.y) < 1e-5 && Math.abs(a.y - c.y) < 1e-5) horizontalPlaneYs.add(Number(a.y.toFixed(5)));
  }
  return {
    triangleCount: solid.triangleCount,
    windowTriangleCount: windowSink?.triangleCount ?? 0,
    verticalTriangles,
    minimumY,
    maximumY,
    horizontalPlaneYs: [...horizontalPlaneYs].sort((a, b) => a - b),
  };
}

function closestDistanceMeters(point: THREE.Vector3, triangles: readonly THREE.Triangle[]): number {
  let closest = Infinity;
  const target = new THREE.Vector3();
  for (const triangle of triangles) {
    triangle.closestPointToPoint(point, target);
    closest = Math.min(closest, target.distanceTo(point));
  }
  return closest;
}

describe("Engineering Way measured facade opening ownership", () => {
  it("uses one deterministic overlap-free ownership census for shell holes and detail placement", () => {
    for (const spec of ENGINEERING_WAY_FACADE_OWNERSHIP) {
      const first = productionOwnershipPlan(spec).plan;
      const second = productionOwnershipPlan(spec).plan;
      expect(second, spec.buildingId).toEqual(first);
      const ownedKeys = spec.entrances.map((entrance) => `${spec.buildingId}:measured-engineering-way:${entrance.osmNodeId}:entrance`);
      const found = first.edges.flatMap((edge) => edge.openings.filter((opening) => ownedKeys.includes(opening.key)));
      expect([...new Set(found.map((opening) => opening.key))].sort(), spec.buildingId).toEqual([...ownedKeys].sort());
      for (const entrance of spec.entrances) {
        const key = `${spec.buildingId}:measured-engineering-way:${entrance.osmNodeId}:entrance`;
        expect(found.filter((opening) => opening.key === key), `${entrance.osmNodeId} corner leaf count`).toHaveLength(entrance.corner ? 2 : 1);
      }
      for (const opening of found) {
        expect(opening.representation).toBe("deep-geometric");
        expect(opening.casingKind).toBe("entrance");
      }
      const allEntranceOwners = first.edges.flatMap((edge) => edge.openings.filter((opening) => opening.casingKind === "entrance"));
      expect([...new Set(allEntranceOwners.map((opening) => opening.key))].sort(), `${spec.buildingId} has no inferred parallel entry census`).toEqual([...ownedKeys].sort());
      for (const edge of first.edges) {
        expect(facadeOpeningOwnershipRectanglesOverlap(edge.openings), `${spec.buildingId} edge ${edge.edgeIndex}`).toBe(false);
      }
    }
  });

  it("makes every suppressed ordinary cell exact conflict cleanup for a detail-owned rectangle", () => {
    for (const spec of ENGINEERING_WAY_FACADE_OWNERSHIP) {
      const { ring, plan } = productionOwnershipPlan(spec);
      for (const edge of plan.edges) {
        const owners = edge.openings
          .filter((opening) => opening.key.includes(":measured-engineering-way:") && opening.representation === "deep-geometric")
          .map((opening) => ({
            along: opening.alongMeters,
            width: opening.ownershipWidthMeters,
            y0: opening.centerYMeters - opening.ownershipHeightMeters / 2,
            y1: opening.centerYMeters + opening.ownershipHeightMeters / 2,
          }));
        for (const opening of edge.openings) {
          if (opening.key.includes(":measured-engineering-way:")) continue;
          const y0 = opening.centerYMeters - opening.heightMeters / 2;
          const y1 = opening.centerYMeters + opening.heightMeters / 2;
          const conflicts = owners.filter((owner) => overlap(opening.alongMeters, opening.widthMeters, y0, y1, owner.along, owner.width, owner.y0, owner.y1));
          if (opening.representation === "omitted") {
            expect(conflicts.length, `${opening.key} omitted without exactly one measured owner`).toBe(1);
          } else if (opening.representation === "applied-geometric" || opening.representation === "deep-geometric") {
            expect(conflicts.length, `${opening.key} still geometrically conflicts with a measured owner`).toBe(0);
          }
        }
      }
      for (const opening of plan.selectiveDepth?.openings.filter((candidate) => candidate.kind === "entrance") ?? []) {
        expect(opening.key, `${spec.buildingId} selective entrance must be measured-owned`).toContain(":measured-engineering-way:");
      }
    }
  });

  it("preserves every measured OSM entrance anchor within 0.05m at the owned exterior reveal plane", () => {
    for (const spec of ENGINEERING_WAY_FACADE_OWNERSHIP) {
      const { ring } = productionOwnershipPlan(spec);
      for (const entrance of spec.entrances) {
        const { edge, along, outward } = engineeringWayEntrancePlacement(spec, entrance, ring);
        const x = edge.mx + edge.ux * along + edge.nx * outward;
        const z = edge.mz + edge.uz * along + edge.nz * outward;
        expect(Math.hypot(x - entrance.x, z - entrance.z), `${entrance.osmNodeId} ${spec.buildingId}`).toBeLessThanOrEqual(0.05);
      }
    }
  });

  it("represents the measured Chemical corner entrance as one logical owner split only across its two measured wall leaves", () => {
    const spec = engineeringWayOwnershipSpecFor("w44528542");
    expect(spec?.entrances.map((entrance) => entrance.osmNodeId)).toEqual(["n565615780"]);
    const entrance = spec?.entrances[0];
    expect(entrance?.corner).toEqual({ secondaryEdgeIndex: 8, primaryLeafWidthMeters: 0.9, secondaryLeafWidthMeters: 0.9 });
    expect(entrance?.depthMeters).toBeGreaterThanOrEqual(0.18);
    const { ring, plan } = productionOwnershipPlan(spec!);
    const key = "w44528542:measured-engineering-way:n565615780:entrance";
    const fragments = plan.edges.flatMap((edge) => edge.openings.filter((opening) => opening.key === key));
    expect(fragments.map((opening) => opening.edgeIndex).sort()).toEqual([7, 8]);
    expect(new Set(fragments.map((opening) => opening.key)).size).toBe(1);
    for (const opening of fragments) {
      expect(opening.widthMeters).toBeCloseTo(0.9, 5);
      expect(opening.representation).toBe("deep-geometric");
      const edge = edgeFramesForTest(ring).find((candidate) => candidate.index === opening.edgeIndex)!;
      const half = edge.length / 2;
      const startsAtNegativeBoundary = Math.abs((opening.alongMeters - opening.ownershipWidthMeters / 2) + half) < 0.095;
      const endsAtPositiveBoundary = Math.abs((opening.alongMeters + opening.ownershipWidthMeters / 2) - half) < 0.095;
      expect(startsAtNegativeBoundary || endsAtPositiveBoundary, `edge ${opening.edgeIndex} measured corner boundary`).toBe(true);
    }
    expect(plan.selectiveDepth?.entranceKey ?? null).toBeNull();
    expect(plan.edges.flatMap((edge) => edge.openings).filter((opening) => opening.casingKind === "entrance")).toHaveLength(2);
  });

  it("assigns the paired measured courtyard nodes to exactly one owner on their measured buildings", () => {
    const paired = ENGINEERING_WAY_FACADE_OWNERSHIP.flatMap((spec) => spec.entrances
      .filter((entrance) => entrance.osmNodeId === "n565615780" || entrance.osmNodeId === "n565615781")
      .map((entrance) => ({ buildingId: spec.buildingId, osmNodeId: entrance.osmNodeId })));
    expect(paired).toEqual([
      { buildingId: "w44528451", osmNodeId: "n565615781" },
      { buildingId: "w44528542", osmNodeId: "n565615780" },
    ]);
    const wilsdorf = productionOwnershipPlan(engineeringWayOwnershipSpecFor("w44528451")!).plan;
    expect(wilsdorf.legacyDetailPreserved).toBe(true);
    const key = "w44528451:measured-engineering-way:n565615781:entrance";
    const fragments = wilsdorf.edges.flatMap((edge) => edge.openings.filter((opening) => opening.key === key));
    expect(fragments.map((opening) => opening.edgeIndex).sort()).toEqual([11, 12]);
    expect(fragments.every((opening) => opening.representation === "deep-geometric")).toBe(true);
    expect(wilsdorf.edges.flatMap((edge) => edge.openings).filter((opening) => opening.casingKind === "entrance")).toHaveLength(2);
  });

  it("emits corridor detail into the existing ordinary solid/window chunk sinks inside documented triangle budgets", () => {
    const expectations = new Map([
      ["w44528542", { baseline: 294, after: 326, budget: 500 }],
      ["w44528451", { baseline: 508, after: 536, budget: 600 }],
      ["w44528421", { baseline: 370, after: 506, budget: 700 }],
      ["w44528393", { baseline: 312, after: 350, budget: 550 }],
    ] as const);
    let baselineTotal = 0;
    let afterTotal = 0;
    for (const [id, expectation] of expectations) {
      const chunks = new ChunkBuilder();
      pushBuilding(chunks, building(id), frontage, terrain);
      const snapshots = chunks.snapshotSinks();
      expect(snapshots.map((snapshot) => snapshot.slot).sort(), id).toEqual(["solid", "window"]);
      const triangles = snapshots.reduce((sum, snapshot) => sum + snapshot.sink.triangleCount, 0);
      expect(triangles, id).toBe(expectation.after);
      expect(triangles, `${id} documented budget`).toBeLessThanOrEqual(expectation.budget);
      baselineTotal += expectation.baseline;
      afterTotal += triangles;
    }
    expect(afterTotal - baselineTotal).toBe(234);
    expect(afterTotal - baselineTotal).toBeLessThanOrEqual(6000);
  });

  it("assigns every measured MAE entrance node to exactly one cluster owner and no nested-part census", () => {
    const spec = engineeringWayOwnershipSpecFor(MAE_PART_UNION_CLUSTER.parentId);
    expect(spec).toBeTruthy();
    expect(spec?.entrances.map((entrance) => entrance.osmNodeId).sort()).toEqual([...MAE_PART_UNION_CLUSTER.measuredEntranceNodeIds].sort());
    expect(spec?.ownedClusterPartIds?.slice().sort()).toEqual([...MAE_PART_UNION_CLUSTER.partIds].sort());
    expect(ENGINEERING_WAY_FACADE_OWNERSHIP.flatMap((candidate) => candidate.entrances.filter((entrance) => (MAE_PART_UNION_CLUSTER.measuredEntranceNodeIds as readonly string[]).includes(entrance.osmNodeId)))).toHaveLength(4);
    for (const partId of MAE_PART_UNION_CLUSTER.partIds) {
      expect(isMaePartUnionNestedPart(partId), partId).toBe(true);
      expect(engineeringWayOwnershipSpecFor(partId), `${partId} must not own an independent entrance`).toBeUndefined();
      expect(engineeringWayClusterOwnerSpecForPart(partId)?.buildingId, partId).toBe(MAE_PART_UNION_CLUSTER.parentId);
    }
  });

  it("preserves measured nested MAE massing while clipping all lower vertical part geometry at the owner shell top", () => {
    const parent = building(MAE_PART_UNION_CLUSTER.parentId);
    expect(MAE_PARENT_MEASURED_FOOTPRINT).toEqual(parent.footprint);
    expect(maeParentProductionRing()).toEqual(productionRing(parent));
    const ownerTop = maeOuterShellWallTopAbsoluteY(terrain);
    const expectations = new Map([
      ["w341569723", { height: 14.2, triangles: 110 }],
      ["w341569725", { height: 14.7, triangles: 132 }],
    ] as const);
    for (const [partId, expectation] of expectations) {
      const source = building(partId);
      expect(resolveBuildingHeight(source), `${partId} measured roofplate height`).toBe(expectation.height);
      const emitted = emittedBuildingGeometry(partId);
      expect(emitted.triangleCount, `${partId} recovers duplicate shell/detail cost`).toBe(expectation.triangles);
      expect(emitted.windowTriangleCount, `${partId} keeps only upper additive-part glazing detail`).toBe(2);
      expect(emitted.minimumY, `${partId} lower shell starts at owner wall-roof intersection`).toBeCloseTo(ownerTop, 6);
      const padBase = measureTerrainPad(terrain, productionRing(source)).base;
      expect(emitted.horizontalPlaneYs.some((y) => Math.abs(y - (padBase + expectation.height)) < 1e-4), `${partId} measured upper roofplate plane remains`).toBe(true);
      expect(emitted.maximumY, `${partId} measured upper roof volume remains`).toBeGreaterThanOrEqual(padBase + expectation.height);
      for (const triangle of emitted.verticalTriangles) {
        for (const point of [triangle.a, triangle.b, triangle.c]) {
          expect(point.y, `${partId} vertical lower-shell vertex`).toBeGreaterThanOrEqual(ownerTop - 1e-6);
        }
      }
    }
  });

  it("finds zero parent/part vertical wall triangle pairs within 20mm along sampled shared lower exterior edges", () => {
    const ownerTop = maeOuterShellWallTopAbsoluteY(terrain);
    const parentGeometry = emittedBuildingGeometry(MAE_PART_UNION_CLUSTER.parentId);
    const partGeometry = new Map(MAE_PART_UNION_CLUSTER.partIds.map((partId) => [partId, emittedBuildingGeometry(partId)] as const));
    // Derived shared-boundary evidence: exact coincident production-ring edge
    // segments on the south/east and north/service sides. Samples stop 50 mm
    // below the derived owner wall-to-roof intersection, so they cover only the
    // lower zone owned by w44528421.
    const sharedEdges = [
      { partId: "w341569723", a: [-665.5, 302], b: [-653.9000000000001, 306.90000000000003] },
      { partId: "w341569725", a: [-677.9000000000001, 366.70000000000005], b: [-686.1, 363] },
      { partId: "w341569725", a: [-686.1, 363], b: [-685.3000000000001, 361.40000000000003] },
      { partId: "w341569725", a: [-685.3000000000001, 361.40000000000003], b: [-689.3000000000001, 359.6] },
    ] as const;
    let sampleCount = 0;
    let parentNearCount = 0;
    let nestedNearCount = 0;
    let duplicatePairCount = 0;
    for (const edge of sharedEdges) {
      const nested = partGeometry.get(edge.partId)!;
      for (const t of [0.15, 0.5, 0.85]) {
        for (const drop of [0.05, 1.5, 3]) {
          const point = new THREE.Vector3(
            edge.a[0] + (edge.b[0] - edge.a[0]) * t,
            ownerTop - drop,
            edge.a[1] + (edge.b[1] - edge.a[1]) * t,
          );
          sampleCount += 1;
          const parentDistance = closestDistanceMeters(point, parentGeometry.verticalTriangles);
          const nestedDistance = closestDistanceMeters(point, nested.verticalTriangles);
          if (parentDistance <= 0.02) parentNearCount += 1;
          if (nestedDistance <= 0.02) nestedNearCount += 1;
          if (parentDistance <= 0.02 && nestedDistance <= 0.02) duplicatePairCount += 1;
        }
      }
    }
    expect(sampleCount).toBe(36);
    expect(parentNearCount, "outer shell still owns visible lower wall area").toBeGreaterThan(0);
    expect(nestedNearCount, "nested parts emit no lower wall surface near shared edges").toBe(0);
    expect(duplicatePairCount, "no visible wall triangles within 20mm in the lower owned zone").toBe(0);
  });

  it("keeps the unionized MAE cluster under its combined isolated ordinary triangle cap without added mesh slots", () => {
    const geometry = ["w44528421", "w341569723", "w341569725"].map((id) => [id, emittedBuildingGeometry(id)] as const);
    const totals = Object.fromEntries(geometry.map(([id, emitted]) => [id, emitted.triangleCount + emitted.windowTriangleCount]));
    expect(totals).toEqual({ w44528421: 506, w341569723: 112, w341569725: 134 });
    expect(Object.values(totals).reduce((sum, count) => sum + count, 0)).toBe(752);
    expect(Object.values(totals).reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(1050);
  });
});
