import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import {
  BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  BOOKSTORE_PARENT_MEASURED_FOOTPRINT,
  BOOKSTORE_PART_UNION_CLUSTER,
  BOOKSTORE_PYRAMID_APEX_LOCAL_Y,
  BOOKSTORE_PYRAMIDAL_ROOF_EVIDENCE,
  BOOKSTORE_SHARED_PART_BOUNDARIES,
  bookstoreNestedPartUpperExteriorEdgeMask,
  bookstoreOuterShellPadBaseY,
  bookstoreParentProductionRing,
  bookstorePyramidalRoofEvidenceFor,
  isBookstorePartUnionNestedPart,
  isBookstorePyramidalUnionPart,
} from "../src/game/world/bookstore-part-union";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);
const frontage = createFrontageIndex(world);

function building(id: string): WorldBuilding {
  const result = world.buildings.find((candidate) => candidate.id === id);
  if (!result) throw new Error(`missing ${id}`);
  return result;
}

function emittedBuilding(id: string) {
  const chunks = new ChunkBuilder();
  pushBuilding(chunks, building(id), frontage, terrain);
  const snapshots = chunks.snapshotSinks();
  const solid = snapshots.find((snapshot) => snapshot.slot === "solid")?.sink;
  const windowSink = snapshots.find((snapshot) => snapshot.slot === "window")?.sink;
  if (!solid) throw new Error(`${id} emitted no solid sink`);
  let minimumY = Infinity;
  let maximumY = -Infinity;
  for (let index = 0; index < solid.positions.length; index += 3) {
    minimumY = Math.min(minimumY, solid.positions[index + 1]!);
    maximumY = Math.max(maximumY, solid.positions[index + 1]!);
  }
  return {
    solid,
    windowTriangleCount: windowSink?.triangleCount ?? 0,
    solidTriangleCount: solid.triangleCount,
    totalTriangleCount: solid.triangleCount + (windowSink?.triangleCount ?? 0),
    minimumY,
    maximumY,
  };
}

function pointInRing(point: Vec2, ring: readonly Vec2[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}


function distanceToSegment(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dz));
}

function distanceToRing(point: Vec2, ring: readonly Vec2[]): number {
  let distance = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    distance = Math.min(distance, distanceToSegment(point, ring[index]!, ring[(index + 1) % ring.length]!));
  }
  return distance;
}

describe("Bookstore measured nested part union", () => {
  it("scopes exactly the outer shell and four measured nested OSM building parts", () => {
    expect(BOOKSTORE_PART_UNION_CLUSTER.parentId).toBe("w44528552");
    expect([...BOOKSTORE_PART_UNION_CLUSTER.partIds].sort()).toEqual(["w342870522", "w342870525", "w342870527", "w342870529"]);
    expect([...BOOKSTORE_PART_UNION_CLUSTER.pyramidalPartIds].sort()).toEqual(["w342870522", "w342870525", "w342870529"]);
    expect(BOOKSTORE_PART_UNION_CLUSTER.flatPartIds).toEqual(["w342870527"]);
    for (const id of BOOKSTORE_PART_UNION_CLUSTER.partIds) expect(isBookstorePartUnionNestedPart(id), id).toBe(true);
    for (const id of BOOKSTORE_PART_UNION_CLUSTER.pyramidalPartIds) expect(isBookstorePyramidalUnionPart(id), id).toBe(true);
    expect(isBookstorePyramidalUnionPart("w342870527")).toBe(false);
    for (const negativeControl of [
      "w342870532",
      "w44528589",
      "w44528749",
      "w341343965",
      "w44528558",
      "w44528119",
      "w44528421",
      "w341569723",
      "w341569725",
    ]) {
      expect(isBookstorePartUnionNestedPart(negativeControl), negativeControl).toBe(false);
      expect(isBookstorePyramidalUnionPart(negativeControl), negativeControl).toBe(false);
    }
    expect(BOOKSTORE_PART_UNION_CLUSTER.evidence.measured.length).toBeGreaterThanOrEqual(8);
    expect(BOOKSTORE_PART_UNION_CLUSTER.evidence.derived.length).toBeGreaterThanOrEqual(5);
    expect(BOOKSTORE_PART_UNION_CLUSTER.evidence.inferred.length).toBeGreaterThanOrEqual(2);
    expect(BOOKSTORE_PART_UNION_CLUSTER.evidence.unknown.length).toBeGreaterThanOrEqual(4);
  });

  it("copies the measured parent footprint exactly and keeps every nested OSM footprint inside it", () => {
    const parent = building(BOOKSTORE_PART_UNION_CLUSTER.parentId);
    expect(BOOKSTORE_PARENT_MEASURED_FOOTPRINT).toEqual(parent.footprint);
    expect(bookstoreParentProductionRing()).toEqual(parent.footprint);
    for (const partId of BOOKSTORE_PART_UNION_CLUSTER.partIds) {
      for (const point of building(partId).footprint) {
        expect(pointInRing(point, parent.footprint) || distanceToRing(point, parent.footprint) < 1e-7, `${partId} vertex ${point.join(",")}`).toBe(true);
      }
    }
  });

  it("uses the parent lower-envelope datum and nDSM-derived upper height ordering", () => {
    expect(BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS).toBeCloseTo(12.4, 8);
    expect(BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y).toBeCloseTo(16.814, 8);
    expect(BOOKSTORE_PYRAMID_APEX_LOCAL_Y).toBeCloseTo(23.525833333333303, 8);
    expect(BOOKSTORE_PYRAMID_APEX_LOCAL_Y).toBeGreaterThan(BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y + 6.7);
    const spread = Math.max(...BOOKSTORE_PYRAMIDAL_ROOF_EVIDENCE.map((evidence) => evidence.meanAbsoluteSurfaceMeters))
      - Math.min(...BOOKSTORE_PYRAMIDAL_ROOF_EVIDENCE.map((evidence) => evidence.meanAbsoluteSurfaceMeters));
    expect(spread, "absolute nDSM evidence supports repeated level pyramidal pavilions").toBeLessThanOrEqual(0.11);
  });

  it("emits no duplicate lower shell, foundation, opening, or glazing ownership from nested parts", () => {
    const parentPadBase = bookstoreOuterShellPadBaseY(terrain);
    const ownerTop = parentPadBase + BOOKSTORE_OUTER_LOWER_ENVELOPE_HEIGHT_METERS;
    const upperWallTop = parentPadBase + BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    const apexY = parentPadBase + BOOKSTORE_PYRAMID_APEX_LOCAL_Y;
    const expectations = new Map([
      ["w342870525", { solidTriangles: 10, windowTriangles: 0, maximumY: apexY }],
      ["w342870522", { solidTriangles: 8, windowTriangles: 0, maximumY: apexY }],
      ["w342870529", { solidTriangles: 14, windowTriangles: 0, maximumY: apexY }],
      ["w342870527", { solidTriangles: 14, windowTriangles: 0, maximumY: upperWallTop }],
    ] as const);
    for (const [partId, expectation] of expectations) {
      const emitted = emittedBuilding(partId);
      expect(emitted.solidTriangleCount, partId).toBe(expectation.solidTriangles);
      expect(emitted.windowTriangleCount, `${partId} no independent glazing census`).toBe(expectation.windowTriangles);
      expect(emitted.minimumY, `${partId} starts exactly at outer shell wall-to-roof intersection`).toBeCloseTo(ownerTop, 6);
      expect(emitted.maximumY, `${partId} measured upper height`).toBeCloseTo(expectation.maximumY, 6);
    }
  });

  it("emits true point-apex pyramids rather than straight-skeleton ridge hips", () => {
    const parentPadBase = bookstoreOuterShellPadBaseY(terrain);
    const apexY = parentPadBase + BOOKSTORE_PYRAMID_APEX_LOCAL_Y;
    for (const partId of BOOKSTORE_PART_UNION_CLUSTER.pyramidalPartIds) {
      const emitted = emittedBuilding(partId);
      const apexPoints: Array<[number, number, number]> = [];
      for (let index = 0; index < emitted.solid.positions.length; index += 3) {
        if (Math.abs(emitted.solid.positions[index + 1]! - apexY) < 1e-5) {
          apexPoints.push([emitted.solid.positions[index]!, emitted.solid.positions[index + 1]!, emitted.solid.positions[index + 2]!]);
        }
      }
      expect(apexPoints.length, `${partId} one apex shared by every exact perimeter-edge roof triangle`).toBe(building(partId).footprint.length);
      const evidence = bookstorePyramidalRoofEvidenceFor(partId);
      expect(evidence, partId).toBeTruthy();
      for (const point of apexPoints) {
        expect(point[0], `${partId} apex x`).toBeCloseTo(evidence!.apex[0], 6);
        expect(point[2], `${partId} apex z`).toBeCloseTo(evidence!.apex[1], 6);
      }
      const uniqueApexes = new Set(apexPoints.map((point) => point.map((value) => value.toFixed(5)).join(",")));
      expect(uniqueApexes.size, `${partId} has no ridge segment`).toBe(1);
      const roofNormalYs = new Set<number>();
      for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
        const normalY = emitted.solid.normals[triangle * 9 + 1]!;
        if (normalY > 0.1 && normalY < 0.999) roofNormalYs.add(Number(normalY.toFixed(3)));
      }
      expect(roofNormalYs.size, `${partId} triangular roof planes remain distinct`).toBeGreaterThanOrEqual(3);
    }
  });

  it("keeps the eastern nested part as measured flat upper massing", () => {
    const emitted = emittedBuilding("w342870527");
    const parentPadBase = bookstoreOuterShellPadBaseY(terrain);
    const upperWallTop = parentPadBase + BOOKSTORE_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    const horizontalAtCap = { count: 0 };
    for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
      const normalY = emitted.solid.normals[triangle * 9 + 1]!;
      const offset = triangle * 9;
      const y0 = emitted.solid.positions[offset + 1]!;
      const y1 = emitted.solid.positions[offset + 4]!;
      const y2 = emitted.solid.positions[offset + 7]!;
      if (Math.abs(normalY) > 0.999 && Math.abs(y0 - upperWallTop) < 1e-5 && Math.abs(y1 - upperWallTop) < 1e-5 && Math.abs(y2 - upperWallTop) < 1e-5) horizontalAtCap.count += 1;
    }
    expect(horizontalAtCap.count).toBe(4);
    expect(emitted.maximumY).toBeCloseTo(upperWallTop, 6);
  });

  it("suppresses exact interior shared-part boundary wall ownership", () => {
    expect(BOOKSTORE_SHARED_PART_BOUNDARIES).toHaveLength(3);
    expect(bookstoreNestedPartUpperExteriorEdgeMask("w342870525", building("w342870525").footprint).filter((exterior) => !exterior)).toHaveLength(1);
    expect(bookstoreNestedPartUpperExteriorEdgeMask("w342870522", building("w342870522").footprint).filter((exterior) => !exterior)).toHaveLength(2);
    expect(bookstoreNestedPartUpperExteriorEdgeMask("w342870529", building("w342870529").footprint).filter((exterior) => !exterior)).toHaveLength(2);
    expect(bookstoreNestedPartUpperExteriorEdgeMask("w342870527", building("w342870527").footprint).filter((exterior) => !exterior)).toHaveLength(1);
    for (const boundary of BOOKSTORE_SHARED_PART_BOUNDARIES) {
      for (const partId of [boundary.a, boundary.b]) {
        const emitted = emittedBuilding(partId);
        let seamWallTriangles = 0;
        for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
          let whollyOnSeamPlane = true;
          let vertical = true;
          for (let vertex = 0; vertex < 3; vertex += 1) {
            const offset = triangle * 9 + vertex * 3;
            const point: Vec2 = [emitted.solid.positions[offset]!, emitted.solid.positions[offset + 2]!];
            if (distanceToSegment(point, boundary.endpoints[0], boundary.endpoints[1]) > 0.025) whollyOnSeamPlane = false;
            if (Math.abs(emitted.solid.normals[offset + 1]!) > 0.1) vertical = false;
          }
          if (whollyOnSeamPlane && vertical) seamWallTriangles += 1;
        }
        expect(seamWallTriangles, `${partId} emits no interior duplicate wall on ${boundary.endpoints.flat().join(",")}`).toBe(0);
      }
    }
  });

  it("reduces duplicate isolated cluster cost exactly while preserving parent and negative-control emissions", () => {
    const parent = emittedBuilding("w44528552");
    expect(parent.solidTriangleCount).toBe(240);
    expect(parent.windowTriangleCount).toBe(8);
    const clusterTotal = ["w44528552", ...BOOKSTORE_PART_UNION_CLUSTER.partIds]
      .reduce((sum, id) => sum + emittedBuilding(id).totalTriangleCount, 0);
    expect(clusterTotal, "exact candidate isolated parent+four-part renderer triangle total").toBe(294);
    expect(588 - clusterTotal, "exact recovered duplicate lower-shell/detail cost versus the preserved parent baseline").toBe(294);
    for (const [controlId, expectedTriangles] of [
      ["w342870532", 282],
      ["w44528589", 1196],
      ["w44528749", 456],
      ["w341343965", 1274],
      ["w44528421", 506],
    ] as const) {
      expect(emittedBuilding(controlId).totalTriangleCount, controlId).toBe(expectedTriangles);
    }
  });
});
