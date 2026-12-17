import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ChunkBuilder } from "../src/game/world/chunks";
import { OrderedChunkBuilder, serializeChunks } from "../src/game/world/construction/chunk-recording";
import { decodeWorldPack } from "../src/game/world/pack";
import { pushBuilding } from "../src/game/world/buildings";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import {
  THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  THORNTON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  THORNTON_PARENT_MEASURED_COURTYARD,
  THORNTON_PARENT_MEASURED_FOOTPRINT,
  THORNTON_PART_UNION_CLUSTER,
  THORNTON_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS,
  THORNTON_ROOF_FACE_TRIANGLE_EVIDENCE_COUNT,
  THORNTON_ROOF_FACES,
  THORNTON_ROOF_PLANES,
  isThorntonMeasuredRoofParent,
  isThorntonPartUnionNestedPart,
  pushThorntonMeasuredRoofscape,
  thorntonOuterOriginElevationMeters,
  thorntonOuterShellPadBaseY,
  thorntonParentProductionRing,
} from "../src/game/world/thornton-part-union";
import { createSink } from "../src/game/render/merge";
import { ensureCCW, simplifyRing } from "../src/game/world/geo";
import {
  THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y,
  THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y,
  THORNTON_WALLTOP_TERMINATION_KNOTS,
  createThorntonNestedUpperWallTopProfile,
  createThorntonTerminationProfile,
} from "../src/game/world/thornton-walltop-termination";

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

function pointInRing(point: Vec2, ring: readonly (readonly number[])[]): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]!;
    const b = ring[previous]!;
    if ((a[1]! > point[1]) !== (b[1]! > point[1]) && point[0] < ((b[0]! - a[0]!) * (point[1] - a[1]!)) / (b[1]! - a[1]!) + a[0]!) inside = !inside;
  }
  return inside;
}

function ringArea(ring: readonly (readonly number[])[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    sum += a[0]! * b[1]! - b[0]! * a[1]!;
  }
  return Math.abs(sum / 2);
}

function faceContains(point: Vec2, face: (typeof THORNTON_ROOF_FACES)[number]): boolean {
  return pointInRing(point, face.shell) && face.holes.every((hole) => !pointInRing(point, hole));
}

function faceArea(face: (typeof THORNTON_ROOF_FACES)[number]): number {
  return ringArea(face.shell) - face.holes.reduce((sum, hole) => sum + ringArea(hole), 0);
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
  for (let index = 0; index < ring.length; index += 1) distance = Math.min(distance, distanceToSegment(point, ring[index]!, ring[(index + 1) % ring.length]!));
  return distance;
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) throw new Error("empty quantile input");
  const position = (sorted.length - 1) * q;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  const fraction = position - lower;
  return sorted[lower]! * (1 - fraction) + sorted[upper]! * fraction;
}

const PRIMARY_SEAMS = [
  { seamId: 1, pair: [5, 38], a: [-555.925692, 328.322899], b: [-580.714197, 317.737413], lengthM: 26.976987 },
  { seamId: 2, pair: [5, 38], a: [-583.736831, 316.446658], b: [-601.5305, 308.848263], lengthM: 19.364552 },
  { seamId: 3, pair: [0, 8], a: [-629.851222, 356.169955], b: [-611.903646, 314.410266], lengthM: 45.359714 },
  { seamId: 5, pair: [5, 36], a: [-568.903122, 322.813112], b: [-588.411704, 314.273059], lengthM: 21.313442 },
  { seamId: 7, pair: [0, 26], a: [-610.652402, 312.573046], b: [-594.690376, 275.326778], lengthM: 40.439034 },
  { seamId: 9, pair: [18, 42], a: [-533.860272, 295.292953], b: [-549.53021, 332.466224], lengthM: 40.257268 },
  { seamId: 14, pair: [1, 17], a: [-569.268415, 256.316969], b: [-539.509228, 268.963258], lengthM: 32.362228 },
  { seamId: 17, pair: [9, 11], a: [-595.789942, 371.872726], b: [-568.531112, 383.523157], lengthM: 29.669492 },
  { seamId: 19, pair: [3, 13], a: [-540.863482, 343.791768], b: [-567.116896, 332.619601], lengthM: 28.556122 },
  { seamId: 20, pair: [24, 30], a: [-573.466867, 373.70061], b: [-565.066243, 353.760865], lengthM: 21.59217 },
] as const;

describe("Thornton measured nested part union evidence", () => {
  it("is scoped to exactly the Thornton parent and one nested OSM part with explicit evidence labels", () => {
    expect(THORNTON_PART_UNION_CLUSTER.parentId).toBe("r330904");
    expect(THORNTON_PART_UNION_CLUSTER.partIds).toEqual(["w341563346"]);
    expect(isThorntonMeasuredRoofParent("r330904")).toBe(true);
    expect(isThorntonPartUnionNestedPart("w341563346")).toBe(true);
    for (const negativeControl of ["w44528393", "w44528325", "w339366931", "w341345585", "w342870522", "w264230381"]) {
      expect(isThorntonMeasuredRoofParent(negativeControl), negativeControl).toBe(false);
      expect(isThorntonPartUnionNestedPart(negativeControl), negativeControl).toBe(false);
    }
    expect(THORNTON_PART_UNION_CLUSTER.evidence.measured.length).toBeGreaterThanOrEqual(5);
    expect(THORNTON_PART_UNION_CLUSTER.evidence.derived.length).toBeGreaterThanOrEqual(4);
    expect(THORNTON_PART_UNION_CLUSTER.evidence.inferred.length).toBeGreaterThanOrEqual(3);
    expect(THORNTON_PART_UNION_CLUSTER.evidence.unknown.length).toBeGreaterThanOrEqual(3);
  });

  it("copies the measured parent footprint exactly and keeps every nested vertex inside or on it", () => {
    const parent = building("r330904");
    expect(THORNTON_PARENT_MEASURED_FOOTPRINT.length).toBe(parent.footprint.length);
    for (let index = 0; index < parent.footprint.length; index += 1) {
      expect(THORNTON_PARENT_MEASURED_FOOTPRINT[index]![0]).toBeCloseTo(parent.footprint[index]![0]!, 9);
      expect(THORNTON_PARENT_MEASURED_FOOTPRINT[index]![1]).toBeCloseTo(parent.footprint[index]![1]!, 9);
      expect(thorntonParentProductionRing()[index]![0]).toBeCloseTo(parent.footprint[index]![0]!, 9);
      expect(thorntonParentProductionRing()[index]![1]).toBeCloseTo(parent.footprint[index]![1]!, 9);
    }
    for (const point of building("w341563346").footprint) {
      expect(pointInRing(point, parent.footprint) || distanceToRing(point, parent.footprint) < 1e-7, `nested vertex ${point.join(",")}`).toBe(true);
    }
  });

  it("represents every measured LAZ plane component exactly once as mutually exclusive ownership", () => {
    expect(THORNTON_ROOF_PLANES.map((plane) => plane.planeId)).toEqual(Array.from({ length: 44 }, (_, index) => index));
    const represented = [...new Set(THORNTON_ROOF_FACES.map((face) => face.planeId))].sort((a, b) => a - b);
    expect(represented).toEqual(Array.from({ length: 44 }, (_, index) => index));
    expect(THORNTON_ROOF_FACES.length).toBe(61);
    const vertexCount = THORNTON_ROOF_FACES.reduce((sum, face) => sum + face.shell.length + face.holes.reduce((holeSum, hole) => holeSum + hole.length, 0), 0);
    expect(vertexCount).toBe(949);
    expect(THORNTON_ROOF_FACE_TRIANGLE_EVIDENCE_COUNT).toBe(817);
    const sink = createSink();
    expect(pushThorntonMeasuredRoofscape(sink, thorntonOuterShellPadBaseY(terrain), thorntonOuterOriginElevationMeters(terrain), 0x777777)).toBe(817);
  });

  it("covers the shell-minus-courtyard roof domain with no meaningful XY overlap", () => {
    const parent = building("r330904");
    const domainArea = ringArea(parent.footprint) - ringArea(parent.holes![0]!);
    const faceAreaSum = THORNTON_ROOF_FACES.reduce((sum, face) => sum + faceArea(face), 0);
    expect(faceAreaSum).toBeCloseTo(5755.152859164962, 9);
    expect(faceAreaSum / domainArea).toBeGreaterThan(0.98);

    const xs = parent.footprint.map((point) => point[0]!);
    const zs = parent.footprint.map((point) => point[1]!);
    const step = 0.5;
    let domainSamples = 0;
    let coveredSamples = 0;
    let overlappedSamples = 0;
    for (let x = Math.floor(Math.min(...xs) / step) * step + step / 2; x < Math.max(...xs); x += step) {
      for (let z = Math.floor(Math.min(...zs) / step) * step + step / 2; z < Math.max(...zs); z += step) {
        const point: Vec2 = [x, z];
        if (!pointInRing(point, parent.footprint) || pointInRing(point, parent.holes![0]!)) continue;
        domainSamples += 1;
        const hits = THORNTON_ROOF_FACES.filter((face) => faceContains(point, face)).length;
        if (hits > 0) coveredSamples += 1;
        if (hits > 1) overlappedSamples += 1;
      }
    }
    expect(coveredSamples / domainSamples).toBeGreaterThan(0.98);
    expect(overlappedSamples * step * step, "raster diagnostic overlap area").toBeLessThanOrEqual(0.05);
  });

  it("reproduces all ten primary measured ridge seam lines within position and orientation gates", () => {
    for (const seam of PRIMARY_SEAMS) {
      const dx = seam.b[0] - seam.a[0];
      const dz = seam.b[1] - seam.a[1];
      // lengthM is the artifact's geodesic UTM length. The unit direction must be
      // recomputed from transformed local endpoints because the local registration is
      // a millimeter-scale affine fit, not a perfectly length-preserving rounded copy.
      const localVectorLength = Math.hypot(dx, dz);
      const ux = dx / localVectorLength;
      const uz = dz / localVectorLength;
      const lowerPlaneId = Math.min(seam.pair[0], seam.pair[1]);
      let reproducedLength = 0;
      let longestPiece = 0;
      for (const face of THORNTON_ROOF_FACES) {
        if (face.planeId !== lowerPlaneId) continue;
        for (const ring of [face.shell, ...face.holes]) {
          for (let index = 0; index < ring.length; index += 1) {
            const a = ring[index]!;
            const b = ring[(index + 1) % ring.length]!;
            const ex = b[0] - a[0];
            const ez = b[1] - a[1];
            const edgeLength = Math.hypot(ex, ez);
            if (edgeLength < 0.25) continue;
            const mx = (a[0] + b[0]) / 2;
            const mz = (a[1] + b[1]) / 2;
            const perpendicular = Math.abs((mx - seam.a[0]) * uz - (mz - seam.a[1]) * ux);
            const angleDegrees = (Math.acos(Math.min(1, Math.abs((ex * ux + ez * uz) / edgeLength))) * 180) / Math.PI;
            const along = (mx - seam.a[0]) * ux + (mz - seam.a[1]) * uz;
            if (perpendicular <= 0.5 && angleDegrees <= 2 && along >= -15 && along <= seam.lengthM + 15) {
              reproducedLength += edgeLength;
              longestPiece = Math.max(longestPiece, edgeLength);
            }
          }
        }
      }
      expect(reproducedLength, `seam ${seam.seamId} reproduced length`).toBeGreaterThanOrEqual(seam.lengthM * 0.8);
      expect(longestPiece, `seam ${seam.seamId} continuous piece`).toBeGreaterThanOrEqual(Math.min(10, seam.lengthM * 0.6));
    }
  });

  it("uses recomputed terrain/provenance registration and keeps high-family q10 within the wallplate tolerance", () => {
    const parentPadBase = thorntonOuterShellPadBaseY(terrain);
    const outerOrigin = thorntonOuterOriginElevationMeters(terrain);
    expect(outerOrigin).toBeCloseTo(THORNTON_PROVENANCE_FALLBACK_OUTER_ORIGIN_ELEVATION_METERS, 12);
    expect(parentPadBase).toBeCloseTo(-7.6255, 4);
    expect(outerOrigin + parentPadBase, "live terrain/provenance datum still matches the walltop contract snapshot").toBeCloseTo(THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y, 9);
    const wallplateAbsolute = outerOrigin + parentPadBase + THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    expect(wallplateAbsolute).toBeCloseTo(180.1746159667969, 9);

    const highPlaneIds = new Set([1, 7, 17, 23, 37, 39, 40, 41, 43]);
    const samples: number[] = [];
    const step = 0.5;
    for (const face of THORNTON_ROOF_FACES) {
      if (!highPlaneIds.has(face.planeId)) continue;
      const plane = THORNTON_ROOF_PLANES[face.planeId]!;
      const xs = face.shell.map((point) => point[0]);
      const zs = face.shell.map((point) => point[1]);
      for (let x = Math.floor(Math.min(...xs) / step) * step + step / 2; x < Math.max(...xs); x += step) {
        for (let z = Math.floor(Math.min(...zs) / step) * step + step / 2; z < Math.max(...zs); z += step) {
          if (faceContains([x, z], face)) samples.push(plane.a * x + plane.b * z + plane.c);
        }
      }
    }
    samples.sort((a, b) => a - b);
    expect(samples.length).toBeGreaterThan(4000);
    expect(Math.abs(quantile(samples, 0.1) - wallplateAbsolute), "high-family q10 versus nested wallplate").toBeLessThanOrEqual(0.35);
  });
  it("reproduces the measured piecewise termination contract deterministically without flattening gables", () => {
    const parent = building("r330904");
    const outerRing = simplifyRing(ensureCCW(parent.footprint), 0.5);
    const courtyardRing = ensureCCW(simplifyRing(parent.holes![0]!, 0.5));
    expect(THORNTON_WALLTOP_TERMINATION_KNOTS.length).toBe(127);
    expect(THORNTON_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.ringKind === "outerShell").length).toBe(119);
    expect(THORNTON_WALLTOP_TERMINATION_KNOTS.filter((knot) => knot.ringKind === "courtyardRing").length).toBe(8);
    expect(THORNTON_WALLTOP_TERMINATION_KNOTS.some((knot) => knot.segmentId === "outerShell:14"), "unsupported run remains disclosed rather than fabricated").toBe(false);

    for (const [ringKind, ring] of [["outerShell", outerRing], ["courtyardRing", courtyardRing]] as const) {
      const first = createThorntonTerminationProfile(ring, ringKind);
      const second = createThorntonTerminationProfile(ring, ringKind);
      for (const knot of THORNTON_WALLTOP_TERMINATION_KNOTS.filter((candidate) => candidate.ringKind === ringKind)) {
        const projection = first.projectPoint([knot.x, knot.z]);
        expect(first.heightAtEdge(projection.edgeIndex, projection.edgeT), `${knot.segmentId} measured height`).toBeCloseTo(knot.y, 4);
        expect(second.heightAtEdge(projection.edgeIndex, projection.edgeT), `${knot.segmentId} deterministic reproduction`).toBeCloseTo(knot.y, 4);
      }
    }

    const gableRanges = new Map<string, { minimum: number; maximum: number }>();
    for (const knot of THORNTON_WALLTOP_TERMINATION_KNOTS) {
      if (knot.classification !== "symmetric-gable-rake-profile") continue;
      const range = gableRanges.get(knot.segmentId) ?? { minimum: Infinity, maximum: -Infinity };
      range.minimum = Math.min(range.minimum, knot.y);
      range.maximum = Math.max(range.maximum, knot.y);
      gableRanges.set(knot.segmentId, range);
    }
    expect(gableRanges.size).toBeGreaterThanOrEqual(7);
    expect([...gableRanges.values()].filter((range) => range.maximum - range.minimum > 2).length, "symmetric gable/rake profiles remain sloped").toBeGreaterThanOrEqual(7);

    const horizontalRanges = new Map<string, { minimum: number; maximum: number }>();
    for (const knot of THORNTON_WALLTOP_TERMINATION_KNOTS) {
      if (knot.classification !== "flat-or-horizontal-eave") continue;
      const range = horizontalRanges.get(knot.segmentId) ?? { minimum: Infinity, maximum: -Infinity };
      range.minimum = Math.min(range.minimum, knot.y);
      range.maximum = Math.max(range.maximum, knot.y);
      horizontalRanges.set(knot.segmentId, range);
    }
    expect([...horizontalRanges.values()].every((range) => range.maximum - range.minimum <= 0.12), "horizontal-eave runs are not sloped by interpolation").toBe(true);

    const outerProfile = createThorntonTerminationProfile(outerRing, "outerShell");
    const notchProjection = outerProfile.projectPoint([-596.265, 371.75]);
    const notchHeight = outerProfile.heightAtEdge(notchProjection.edgeIndex, notchProjection.edgeT);
    expect(notchHeight, "outerShell:14 remains within the adjacent measured flat-eave endpoint range").toBeGreaterThanOrEqual(7.4);
    expect(notchHeight, "outerShell:14 does not invent a high or low independent walltop").toBeLessThanOrEqual(7.6);

    expect(THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y).toBeCloseTo(172.2653 - THORNTON_WALLTOP_CONTRACT_NAVD88_TO_PRE_PAD_LOCAL_Y, 12);
    const nestedProfile = createThorntonNestedUpperWallTopProfile(
      building("w341563346").footprint,
      THORNTON_PARENT_MEASURED_FOOTPRINT,
      THORNTON_PARENT_MEASURED_COURTYARD,
      THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
    );
    for (const edgeIndex of [0, 1, 3, 4]) expect(nestedProfile.heightAtEdge(edgeIndex, 0.5), `transition edge ${edgeIndex} retains measured nested upper plate`).toBeCloseTo(THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y, 9);
    expect(nestedProfile.heightAtEdge(2, 0.5), "courtyard-sharing nested boundary is not flattened to the nested plate").toBeCloseTo(12.45, 1);
  });

});

describe("Thornton emitted nested part union", () => {
  it("removes the false continuous parent hip and emits one measured sloped roofscape into the solid sink", () => {
    const emitted = emittedBuilding("r330904");
    const parentPadBase = thorntonOuterShellPadBaseY(terrain);
    const outerOrigin = thorntonOuterOriginElevationMeters(terrain);
    expect(emitted.solidTriangleCount).toBe(2241);
    expect(emitted.windowTriangleCount).toBe(90);
    expect(emitted.maximumY + outerOrigin).toBeCloseTo(184.8740214699333, 6);
    expect(emitted.maximumY).toBeLessThanOrEqual(parentPadBase + THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y + 4.7);

    let slopedUpwardTriangles = 0;
    let verticalTriangles = 0;
    for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
      const normalY = emitted.solid.normals[triangle * 9 + 1]!;
      if (normalY > 0.1 && Math.abs(normalY) < 0.999) slopedUpwardTriangles += 1;
      if (Math.abs(normalY) < 0.1) verticalTriangles += 1;
    }
    expect(slopedUpwardTriangles, "44-plane measured roofscape, not a flat pack").toBeGreaterThanOrEqual(600);
    expect(verticalTriangles, "existing facade ownership remains").toBeGreaterThan(300);
  });

  it("nested part emits only upper exterior walls with no duplicate lower shell, glazing, openings, pad, or second roof", () => {
    const emitted = emittedBuilding("w341563346");
    const parentPadBase = thorntonOuterShellPadBaseY(terrain);
    const ownerTop = parentPadBase + THORNTON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS;
    const upperWallTop = parentPadBase + THORNTON_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    expect(emitted.solidTriangleCount).toBe(12);
    expect(emitted.windowTriangleCount).toBe(0);
    expect(ownerTop).toBeCloseTo(parentPadBase + THORNTON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS, 9);
    expect(emitted.minimumY, "measured transition edges continue down behind the lower roof").toBeCloseTo(parentPadBase + THORNTON_NESTED_TRANSITION_MEASURED_LOWER_BOTTOM_LOCAL_Y, 6);
    expect(emitted.maximumY, "ends exactly at the nested upper wallplate").toBeCloseTo(upperWallTop, 6);
    for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
      expect(Math.abs(emitted.solid.normals[triangle * 9 + 1]!), "all nested triangles are exterior wall planes").toBeLessThan(0.1);
    }
  });

  it("keeps measured-roof positive isolated cost below the +1000 ceiling and preserves negative controls", () => {
    const parent = emittedBuilding("r330904");
    const part = emittedBuilding("w341563346");
    const clusterTotal = parent.totalTriangleCount + part.totalTriangleCount;
    expect(clusterTotal).toBe(2343);
    expect(clusterTotal - 1963, "delta versus exact pre-lane isolated baseline").toBe(380);
    expect(clusterTotal - 1963).toBeLessThanOrEqual(1000);
    for (const [controlId, expectedTriangles] of [
      ["w44528393", 350],
      ["w44528325", 1063],
      ["w339366931", 369],
      ["w341345585", 99],
    ] as const) {
      expect(emittedBuilding(controlId).totalTriangleCount, controlId).toBe(expectedTriangles);
    }
  });

  it("preserves lazy packed-world nested construction with no worker payload expansion", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((candidate) => candidate.id === "w341563346");
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBe(12);
    expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
