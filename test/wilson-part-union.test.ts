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
  WILSON_FLAT_DECK_INSET_RUN_METERS,
  WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
  WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS,
  WILSON_PARENT_MEASURED_FOOTPRINT,
  WILSON_PART_UNION_CLUSTER,
  WILSON_ROOFSCAPE_PITCH_RISE_PER_METER,
  WILSON_UPPER_DECK_LOCAL_Y,
  isWilsonLowerEnvelopeBuilding,
  isWilsonPartUnionNestedPart,
  wilsonOuterShellPadBaseY,
  wilsonParentProductionRing,
} from "../src/game/world/wilson-part-union";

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

describe("Wilson measured nested part union evidence", () => {
  it("is scoped to exactly the Wilson parent and one nested OSM part with explicit evidence labels", () => {
    expect(WILSON_PART_UNION_CLUSTER.parentId).toBe("w339366931");
    expect(WILSON_PART_UNION_CLUSTER.partIds).toEqual(["w341345585"]);
    expect(isWilsonLowerEnvelopeBuilding("w339366931")).toBe(true);
    expect(isWilsonPartUnionNestedPart("w341345585")).toBe(true);
    for (const negativeControl of [
      "w44528552",
      "w342870522",
      "w342870532",
      "w44528451",
      "w264230381",
      "w339366929",
      "w341343965",
      "r330904",
    ]) {
      expect(isWilsonLowerEnvelopeBuilding(negativeControl), negativeControl).toBe(false);
      expect(isWilsonPartUnionNestedPart(negativeControl), negativeControl).toBe(false);
    }
    expect(WILSON_PART_UNION_CLUSTER.evidence.measured.length).toBeGreaterThanOrEqual(4);
    expect(WILSON_PART_UNION_CLUSTER.evidence.derived.length).toBeGreaterThanOrEqual(7);
    expect(WILSON_PART_UNION_CLUSTER.evidence.inferred.length).toBeGreaterThanOrEqual(2);
    expect(WILSON_PART_UNION_CLUSTER.evidence.unknown.length).toBeGreaterThanOrEqual(4);
  });

  it("copies the measured parent footprint exactly and keeps every nested vertex inside it", () => {
    const parent = building(WILSON_PART_UNION_CLUSTER.parentId);
    expect(WILSON_PARENT_MEASURED_FOOTPRINT).toEqual(parent.footprint);
    expect(wilsonParentProductionRing()).toEqual(parent.footprint);
    for (const point of building("w341345585").footprint) {
      expect(pointInRing(point, parent.footprint) || distanceToRing(point, parent.footprint) < 1e-7, `nested vertex ${point.join(",")}`).toBe(true);
    }
  });

  it("uses terrain-corrected absolute-surface-derived datums rather than direct height-above-ground scaling", () => {
    expect(WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS).toBeCloseTo(11.7, 8);
    expect(WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y).toBeCloseTo(15.1, 8);
    expect(WILSON_UPPER_DECK_LOCAL_Y).toBeCloseTo(18.392, 8);
    expect(WILSON_UPPER_DECK_LOCAL_Y).toBeGreaterThan(WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y + 3.29);
    expect(WILSON_ROOFSCAPE_PITCH_RISE_PER_METER).toBeCloseTo(0.449158, 6);
    expect(WILSON_FLAT_DECK_INSET_RUN_METERS).toBeCloseTo(7.3293, 3);
  });
});

describe("Wilson emitted nested part union", () => {
  it("removes the false continuous parent hip without moving the lower wall-to-roof cap or facade craft", () => {
    const emitted = emittedBuilding("w339366931");
    const padBase = wilsonOuterShellPadBaseY(terrain);
    const capY = padBase + WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS;
    expect(emitted.solidTriangleCount).toBe(359);
    expect(emitted.windowTriangleCount).toBe(10);
    expect(emitted.maximumY, "complete chimney/vent masses authored for the removed hip do not float above the cap").toBeLessThanOrEqual(capY + 0.081);
    expect(emitted.maximumY, "cornice fragments at the preserved wallplate remain").toBeGreaterThan(capY);
    let capHorizontalTriangles = 0;
    for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
      const offset = triangle * 9;
      const normalY = emitted.solid.normals[offset + 1]!;
      const ys = [emitted.solid.positions[offset + 1]!, emitted.solid.positions[offset + 4]!, emitted.solid.positions[offset + 7]!];
      if (Math.abs(normalY) > 0.999 && ys.every((y) => Math.abs(y - capY) < 1e-5)) capHorizontalTriangles += 1;
    }
    expect(capHorizontalTriangles, "measured lower roof cap replaces the continuous hip").toBeGreaterThan(0);
  });

  it("emits no duplicate nested lower shell, foundation, opening, glazing, or independent ground pad", () => {
    const emitted = emittedBuilding("w341345585");
    const parentPadBase = wilsonOuterShellPadBaseY(terrain);
    const ownerTop = parentPadBase + WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS;
    const upperWallTop = parentPadBase + WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    const deckY = parentPadBase + WILSON_UPPER_DECK_LOCAL_Y;
    expect(emitted.solidTriangleCount).toBe(99);
    expect(emitted.windowTriangleCount).toBe(0);
    expect(emitted.minimumY, "starts exactly at the outer shell wall-to-roof intersection").toBeCloseTo(ownerTop, 6);
    expect(emitted.maximumY, "measured upper flat deck").toBeCloseTo(deckY, 6);
    expect(upperWallTop).toBeGreaterThan(ownerTop + 3.39);
  });

  it("emits sloped perimeter planes and a broad level deck rather than a converging stock gable/hip", () => {
    const emitted = emittedBuilding("w341345585");
    const parentPadBase = wilsonOuterShellPadBaseY(terrain);
    const upperWallTop = parentPadBase + WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y;
    const deckY = parentPadBase + WILSON_UPPER_DECK_LOCAL_Y;
    let slopedTriangles = 0;
    let horizontalTriangles = 0;
    let verticalTriangles = 0;
    let deckVertices = 0;
    let wallplateVertices = 0;
    for (let triangle = 0; triangle < emitted.solid.triangleCount; triangle += 1) {
      const normalY = emitted.solid.normals[triangle * 9 + 1]!;
      if (Math.abs(normalY) < 0.1) verticalTriangles += 1;
      else if (Math.abs(normalY) > 0.999) horizontalTriangles += 1;
      else if (normalY > 0.1) slopedTriangles += 1;
      for (let vertex = 0; vertex < 3; vertex += 1) {
        const y = emitted.solid.positions[triangle * 9 + vertex * 3 + 1]!;
        if (Math.abs(y - deckY) < 1e-5) deckVertices += 1;
        if (Math.abs(y - upperWallTop) < 1e-5) wallplateVertices += 1;
      }
    }
    expect(slopedTriangles, "exact measured ring produces multiple perimeter roof planes").toBeGreaterThanOrEqual(40);
    expect(horizontalTriangles, "broad flat deck plus restrained detail horizontal planes").toBeGreaterThanOrEqual(10);
    expect(verticalTriangles, "upper enclosure walls").toBeGreaterThanOrEqual(36);
    expect(deckVertices, "broad deck is a plane family, not a point/ridge apex").toBeGreaterThanOrEqual(45);
    expect(wallplateVertices, "slopes spring from the measured upper wallplate").toBeGreaterThan(0);
  });

  it("reduces duplicate isolated parent+part cost while preserving negative-control building emissions", () => {
    const parent = emittedBuilding("w339366931");
    const part = emittedBuilding("w341345585");
    const clusterTotal = parent.totalTriangleCount + part.totalTriangleCount;
    expect(clusterTotal).toBe(468);
    expect(647 - clusterTotal, "exact recovered duplicate lower-shell/false-roof cost versus the same-frontage baseline").toBe(179);
    expect(clusterTotal).toBeLessThanOrEqual(647 + 300);
    for (const [controlId, expectedTriangles] of [
      ["w44528552", 248],
      ["w342870532", 282],
      ["w44528451", 560],
      ["w264230381", 280],
      ["w339366929", 1295],
      ["w341343965", 1274],
    ] as const) {
      expect(emittedBuilding(controlId).totalTriangleCount, controlId).toBe(expectedTriangles);
    }
  });

  it("preserves lazy packed-world footprint access in the worker construction path", () => {
    const packedWorld = decodeWorldPack(new Uint8Array(readFileSync("public/data/world.bin")));
    const index = packedWorld.buildings.findIndex((candidate) => candidate.id === "w341345585");
    expect(index).toBeGreaterThanOrEqual(0);
    const chunks = new OrderedChunkBuilder(128, 1, 0);
    chunks.setInputOrder(index);
    pushBuilding(chunks, packedWorld.buildings[index]!);
    const result = serializeChunks(chunks, 1, 0, chunks.orderEvents);
    const fragments = result.fragments.filter((fragment) => fragment.triangleCount > 0);
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.reduce((sum, fragment) => sum + fragment.triangleCount, 0)).toBeLessThanOrEqual(140);
    expect([...fragments.flatMap((fragment) => [...fragment.positions])].every(Number.isFinite)).toBe(true);
  });
});
